import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { API_ERROR_CODES, TwitterViewer } from '../src/index.js'
import type * as T from '../src/types.js'
import { json, mockClient } from './helpers.js'

/**
 * Drift checks against openapi.json. The tables below are tied to the TypeScript types by the compiler
 * (`bun run typecheck`) and to the specification by these tests.
 */

interface Schema {
  properties?: Record<string, { enum?: string[] }>
  required?: string[]
  enum?: string[]
}
interface Operation {
  operationId: string
  tags: string[]
  parameters?: { name: string; in: 'query' | 'path' }[]
}

const local = new URL('../openapi.json', import.meta.url)
/** Present only in a workspace that holds the shared specification next to this repository. */
const shared = new URL('../../openapi.json', import.meta.url)
const spec = JSON.parse(readFileSync(local, 'utf8')) as {
  paths: Record<string, Record<string, Operation>>
  components: { schemas: Record<string, Schema> }
}

const operations = Object.entries(spec.paths)
  .flatMap(([path, methods]) => Object.entries(methods).map(([method, op]) => ({ ...op, path, method: method.toUpperCase() })))
  .filter((op) => !op.tags.includes('CLI login'))

const link = 'https://x.com/jack/status/20'
const sdk: Record<string, { method: keyof TwitterViewer; call: (client: TwitterViewer) => Promise<unknown> }> = {
  convert: { method: 'convert', call: (c) => c.convert({ url: link }) },
  convertByQuery: { method: 'convertByQuery', call: (c) => c.convertByQuery({ url: link }) },
  listReplies: { method: 'replies', call: (c) => c.replies({ url: link }) },
  getCredits: { method: 'credits', call: (c) => c.credits() },
  swapProfile: { method: 'swapProfile', call: (c) => c.swapProfile('jack') },
  swapPost: { method: 'swapPost', call: (c) => c.swapPost('jack', '20') },
}

type Presence<V> = { [K in keyof Required<V>]: Record<never, never> extends Pick<V, K & keyof V> ? 'optional' : 'required' }
const keys = <K extends string>(table: Record<K, true>) => Object.keys(table).sort()

const userLite = { id: 'required', handle: 'required', name: 'required', avatarUrl: 'required', verified: 'required', verifiedType: 'required', protected: 'required' } as const

const schemas = {
  UserLite: userLite satisfies Presence<T.UserLite>,
  User: {
    ...userLite, bannerUrl: 'required', bio: 'required', location: 'required', website: 'required', followers: 'required', following: 'required',
    postsCount: 'required', likesCount: 'required', mediaCount: 'required', createdAt: 'required', pinnedTweetIds: 'required',
  } satisfies Presence<T.User>,
  VideoVariant: { url: 'required', contentType: 'required', bitrate: 'required', width: 'required', height: 'required' } satisfies Presence<T.VideoVariant>,
  Media: { id: 'required', kind: 'required', url: 'required', width: 'required', height: 'required', altText: 'required', durationMs: 'required', variants: 'required' } satisfies Presence<T.Media>,
  Article: { id: 'required', title: 'required', markdown: 'required', coverUrl: 'required', url: 'required' } satisfies Presence<T.Article>,
  Poll: { options: 'required', totalVotes: 'required', endsAt: 'required', ended: 'required' } satisfies Presence<T.Poll>,
  Card: { url: 'required', title: 'required', description: 'required', domain: 'required', imageUrl: 'required' } satisfies Presence<T.Card>,
  Tweet: {
    id: 'required', url: 'required', author: 'required', text: 'required', lang: 'required', createdAt: 'required', replyCount: 'required',
    repostCount: 'required', likeCount: 'required', quoteCount: 'required', bookmarkCount: 'required', viewCount: 'required', media: 'required',
    quoted: 'required', repostedBy: 'required', inReplyTo: 'required', conversationId: 'required', pinned: 'required',
    article: 'optional', poll: 'optional', card: 'optional', communityNote: 'optional', sensitive: 'optional',
  } satisfies Presence<T.Tweet>,
  Billing: { charged: 'required', remaining: 'required' } satisfies Presence<T.Billing>,
  ConvertResult: {
    kind: 'required', title: 'required', sourceUrl: 'required', author: 'required', markdown: 'required', text: 'required', posts: 'required',
    replies: 'required', postsReturned: 'required', wordCount: 'required', credits: 'required',
  } satisfies Presence<T.ConvertResult>,
  RepliesResult: { sourceUrl: 'required', replies: 'required', postsReturned: 'required', credits: 'required' } satisfies Presence<T.RepliesResult>,
  CreditBalance: { total: 'required', unlimited: 'required', plan: 'required', purchased: 'required' } satisfies Presence<T.CreditBalance>,
}

const convertTarget = { url: true, scope: true, stats: true, max: true, replies: true, reposts: true, paper: true } as const
const swapKeys = keys<keyof T.SwapParams>({ format: true, scope: true, stats: true, max: true, replies: true, reposts: true, paper: true, thread: true })
const parameters: Record<string, string[]> = {
  convertByQuery: keys<keyof T.ConvertParams>({ ...convertTarget, format: true }),
  listReplies: keys<keyof T.RepliesParams>({ url: true, max: true }),
  getCredits: [],
  swapProfile: swapKeys,
  swapPost: swapKeys,
}

describe('openapi.json', () => {
  it.skipIf(!existsSync(shared))('matches the shared specification', () => {
    expect(spec).toEqual(JSON.parse(readFileSync(shared, 'utf8')))
  })

  it('has an SDK method for every operation that is not part of CLI login', () => {
    expect(Object.keys(sdk).sort()).toEqual(operations.map((op) => op.operationId).sort())
  })

  it.each(operations)('$operationId sends $method $path', async (op) => {
    const entry = sdk[op.operationId]!
    const { client, calls } = mockClient(() => json({}))
    expect(typeof client[entry.method]).toBe('function')
    await entry.call(client)
    expect(calls[0]!.method).toBe(op.method)
    expect(calls[0]!.url.pathname).toMatch(new RegExp(`^${op.path.replace(/\{\w+\}/g, '[^/]+')}$`))
  })

  it.each(operations.filter((op) => op.operationId !== 'convert'))('$operationId accepts every query parameter', (op) => {
    const query = (op.parameters ?? []).filter((p) => p.in === 'query').map((p) => p.name)
    expect(parameters[op.operationId]).toEqual(query.sort())
  })

  it('convert accepts every body field', () => {
    expect(parameters.convertByQuery).toEqual(Object.keys(spec.components.schemas.ConvertRequest!.properties!).sort())
  })

  it.each(Object.entries(schemas))('%s has the same fields', (name, fields) => {
    const schema = spec.components.schemas[name]!
    const expected = Object.fromEntries(Object.keys(schema.properties!).map((key) => [key, schema.required?.includes(key) ? 'required' : 'optional']))
    expect(fields).toEqual(expected)
  })

  it('covers every response schema', () => {
    const other = ['DeviceStartResponse', 'DeviceTokenResponse', 'DeviceStartRequest', 'DeviceTokenRequest', 'ConvertRequest', 'ErrorBody', 'ErrorCode']
    expect([...Object.keys(schemas), ...other].sort()).toEqual(Object.keys(spec.components.schemas).sort())
  })

  it('lists the same enum values', () => {
    const values = (field: string) => [...spec.components.schemas.ConvertRequest!.properties![field]!.enum!].sort()
    expect(values('scope')).toEqual(keys<T.Scope>({ thread: true, post: true, conversation: true }))
    expect(values('format')).toEqual(keys<T.Format>({ markdown: true, obsidian: true, text: true, json: true, pdf: true }))
    expect(values('stats')).toEqual(keys<T.Stats>({ all: true, root: true, off: true }))
    expect(values('paper')).toEqual(keys<T.Paper>({ a4: true, letter: true }))
    expect([...API_ERROR_CODES].sort()).toEqual([...spec.components.schemas.ErrorCode!.enum!].sort())
  })
})
