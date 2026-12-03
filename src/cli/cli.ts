import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { parseArgs } from 'node:util'
import { TwitterViewer } from '../client.js'
import { TwitterViewerError } from '../errors.js'
import type { ConvertTarget } from '../types.js'
import { configDir, DEFAULT_BASE_URL, deleteCredentials, readCredentials } from './credentials.js'
import { CliError, EXIT, fromApiError, keysUrl, normalizeBaseUrl, pricingUrl } from './errors.js'
import { cliHeaders, login, type LoginDeps } from './login.js'

export const USAGE = `twitterviewer - turn X (Twitter) posts, threads and profiles into Markdown

Usage:
  twitterviewer <link>                 Convert a post, thread or Article link
  twitterviewer @handle                Export a profile's recent posts
  twitterviewer profile <handle>       Same as @handle
  twitterviewer login                  Sign in (device code in your browser)
  twitterviewer logout                 Remove the saved API key
  twitterviewer credits                Show your credit balance

Options:
  --scope <thread|post|conversation>   What to export for a post link (default: thread)
  --format <md|obsidian|json|text|pdf> Output format (default: md; pdf needs -o)
  --stats <all|root|off>               Engagement numbers (default: all)
  -o, --output <file>                  Write to a file instead of stdout
  --max <n>                            Posts to export for a profile (default 20, max 200)
  --replies                            Profile: include replies
  --reposts                            Profile: include reposts
  --paper <a4|letter>                  PDF paper size (default: a4)
  -q, --quiet                          No status line on stderr
  --base-url <url>                     API host (env TWITTERVIEWER_BASE_URL)
  -h, --help                           Show this help
  -v, --version                        Show the version

Login options:
  --no-open                            Print the link, do not open the browser
  --key <key>                          Save an existing API key instead of the device flow
  --key-stdin                          Read an existing API key from stdin

Environment:
  TWITTERVIEWER_API_KEY                API key (takes priority over the saved one)
  TWITTERVIEWER_BASE_URL               API host (default ${DEFAULT_BASE_URL})

Exit codes: 0 ok, 1 error, 2 bad arguments, 3 sign-in, Plus or credits needed.
The CLI needs Plus: ${DEFAULT_BASE_URL}/pricing   Keys: ${DEFAULT_BASE_URL}/account/api
`

export interface Deps extends LoginDeps {
  env: Record<string, string | undefined>
  version: string
  stdout: { write(chunk: string | Uint8Array): unknown }
  readStdin: () => Promise<string>
}

const FORMATS = { md: 'markdown', markdown: 'markdown', obsidian: 'obsidian', json: 'json', text: 'text', pdf: 'pdf' } as const
const SCOPES = ['thread', 'post', 'conversation'] as const
const STATS = ['all', 'root', 'off'] as const
const PAPERS = ['a4', 'letter'] as const

const usageError = (message: string) => new CliError(message, EXIT.usage)

function choice<T extends string>(name: string, value: string | undefined, allowed: readonly T[]): T | undefined {
  if (value === undefined) return undefined
  if (!(allowed as readonly string[]).includes(value)) throw usageError(`Invalid --${name} "${value}". Use one of: ${allowed.join(', ')}.`)
  return value as T
}

const num = (n: number) => n.toLocaleString('en-US')

/** Entry point; returns the exit code. Network, terminal and file locations come from deps so tests can replace them. */
export async function run(argv: string[], deps: Deps): Promise<number> {
  try {
    await dispatch(argv, deps)
    return EXIT.ok
  } catch (err) {
    if (err instanceof CliError) {
      deps.stderr.write(`error: ${err.message}\n`)
      if (err.info.hint) deps.stderr.write(`${err.info.hint}\n`)
      if (err.exitCode === EXIT.usage) deps.stderr.write('Run "twitterviewer --help" for usage.\n')
      return err.exitCode
    }
    deps.stderr.write(`error: ${err instanceof Error ? err.message : String(err)}\n`)
    return EXIT.error
  }
}

async function dispatch(argv: string[], deps: Deps): Promise<void> {
  let parsed: ReturnType<typeof parse>
  try {
    parsed = parse(argv)
  } catch (err) {
    throw usageError(err instanceof Error ? err.message : String(err))
  }
  const { values: v, positionals } = parsed
  if (v.help) return void deps.stdout.write(USAGE)
  if (v.version) return void deps.stdout.write(`${deps.version}\n`)

  const [first, ...rest] = positionals
  if (!first) {
    deps.stdout.write(USAGE)
    throw usageError('Missing link. Example: twitterviewer https://x.com/jack/status/20')
  }

  const dir = configDir(deps.env)
  const stored = readCredentials(dir)
  const baseUrl = normalizeBaseUrl(v['base-url'] || deps.env.TWITTERVIEWER_BASE_URL || stored?.baseUrl || DEFAULT_BASE_URL)
  const envKey = deps.env.TWITTERVIEWER_API_KEY?.trim()
  const apiKey = envKey || stored?.apiKey
  const client = () => {
    if (!apiKey) throw new CliError('Not signed in.', EXIT.auth, { hint: `Run "twitterviewer login", or set TWITTERVIEWER_API_KEY. Keys: ${keysUrl(baseUrl)}` })
    return new TwitterViewer({ apiKey, baseUrl, fetch: deps.fetch, headers: cliHeaders(deps.version) })
  }

  try {
    await command(first, rest, v, { dir, baseUrl, envKey, client }, deps)
  } catch (err) {
    throw err instanceof TwitterViewerError ? fromApiError(err, baseUrl) : err
  }
}

interface Context {
  dir: string
  baseUrl: string
  envKey: string | undefined
  /** Throws "Not signed in" when there is no key */
  client: () => TwitterViewer
}

async function command(first: string, rest: string[], v: Values, { dir, baseUrl, envKey, client }: Context, deps: Deps): Promise<void> {
  switch (first) {
    case 'login':
      if (rest.length) throw usageError(`Unexpected argument "${rest[0]}".`)
      return login({ baseUrl, version: deps.version, noOpen: Boolean(v['no-open']), key: v.key, keyStdin: Boolean(v['key-stdin']), dir }, deps)
    case 'logout': {
      const removed = deleteCredentials(dir)
      deps.stderr.write(removed ? 'Logged out. The saved API key was removed (the key itself still works until you delete it on the API page).\n' : 'No saved API key.\n')
      if (envKey) deps.stderr.write('TWITTERVIEWER_API_KEY is still set in your environment.\n')
      return
    }
    case 'credits':
      return credits(client(), baseUrl, deps)
    case 'profile': {
      const handle = rest[0]
      if (!handle || rest.length > 1) throw usageError('Usage: twitterviewer profile <handle>')
      return convert(profileUrl(handle), v, client, deps)
    }
    default:
      if (rest.length) throw usageError(`Unexpected argument "${rest[0]}".`)
      return convert(first.startsWith('@') ? profileUrl(first) : first, v, client, deps)
  }
}

function parse(argv: string[]) {
  return parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      scope: { type: 'string' },
      format: { type: 'string' },
      stats: { type: 'string' },
      output: { type: 'string', short: 'o' },
      max: { type: 'string' },
      replies: { type: 'boolean' },
      reposts: { type: 'boolean' },
      paper: { type: 'string' },
      quiet: { type: 'boolean', short: 'q' },
      'base-url': { type: 'string' },
      'no-open': { type: 'boolean' },
      key: { type: 'string' },
      'key-stdin': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
  })
}
type Values = ReturnType<typeof parse>['values']

function profileUrl(raw: string): string {
  const handle = raw.replace(/^@/, '')
  if (!/^[A-Za-z0-9_]{1,15}$/.test(handle)) throw usageError(`Invalid X handle "${raw}".`)
  return `https://x.com/${handle}`
}

async function convert(url: string, v: Values, client: Context['client'], deps: Deps): Promise<void> {
  const format = v.format === undefined ? 'markdown' : Object.hasOwn(FORMATS, v.format) ? FORMATS[v.format as keyof typeof FORMATS] : undefined
  if (!format) throw usageError(`Invalid --format "${v.format}". Use one of: md, obsidian, json, text, pdf.`)
  const params: ConvertTarget = { url }
  const scope = choice('scope', v.scope, SCOPES)
  const stats = choice('stats', v.stats, STATS)
  const paper = choice('paper', v.paper, PAPERS)
  if (scope) params.scope = scope
  if (stats) params.stats = stats
  if (paper) params.paper = paper
  if (v.max !== undefined) {
    const max = Number(v.max)
    if (!Number.isInteger(max) || max < 1 || max > 200) throw usageError('--max must be a whole number from 1 to 200.')
    params.max = max
  }
  if (v.replies) params.replies = true
  if (v.reposts) params.reposts = true
  if (format === 'pdf' && !v.output) throw usageError('--format pdf needs -o <file>: a PDF cannot be printed to the terminal.')

  const { payload, ...status } = await fetchDocument(client(), format, params)
  if (v.output) {
    mkdirSync(dirname(v.output), { recursive: true })
    writeFileSync(v.output, payload)
  } else {
    deps.stdout.write(payload)
  }
  if (v.quiet) return
  deps.stderr.write(`${statusLine(status, v.output)}\n`)
}

export interface Status {
  posts?: number | null
  charged?: number | null
  remaining?: number | null
}

async function fetchDocument(api: TwitterViewer, format: (typeof FORMATS)[keyof typeof FORMATS], params: ConvertTarget): Promise<Status & { payload: string | Uint8Array }> {
  if (format === 'json') {
    const result = await api.convert({ ...params, format })
    return { payload: JSON.stringify(result), posts: result.postsReturned, charged: result.credits?.charged, remaining: result.credits?.remaining }
  }
  const doc = format === 'pdf' ? await api.convertPdf(params) : await api.convertText({ ...params, format })
  return {
    payload: 'data' in doc ? doc.data : doc.content,
    posts: 'data' in doc ? null : doc.postsReturned,
    charged: doc.creditsCharged,
    remaining: doc.creditsRemaining,
  }
}

/** Status line on stderr, such as "12 posts · 12 credits · 4,988 left", plus the path when writing a file. */
export function statusLine({ posts, charged, remaining }: Status, output?: string): string {
  const parts: string[] = []
  if (posts != null) parts.push(`${num(posts)} ${posts === 1 ? 'post' : 'posts'}`)
  if (charged != null) parts.push(charged === 0 ? 'free' : `${num(charged)} ${charged === 1 ? 'credit' : 'credits'}`)
  if (remaining != null) parts.push(`${num(remaining)} left`)
  if (output) parts.push(`saved to ${output}`)
  return parts.join(' · ') || 'done'
}

export async function credits(api: TwitterViewer, baseUrl: string, deps: Pick<Deps, 'stdout' | 'stderr'>): Promise<void> {
  const data = await api.credits()
  const lines = [`Credits: ${num(data.total)}`]
  if (data.plan?.remaining !== undefined) lines.push(`  Plan:      ${num(data.plan.remaining)}${data.plan.expiresAt ? ` (resets ${data.plan.expiresAt.slice(0, 10)})` : ''}`)
  if (data.purchased?.remaining !== undefined) lines.push(`  Purchased: ${num(data.purchased.remaining)}`)
  deps.stdout.write(`${lines.join('\n')}\n`)
  if (data.total === 0) deps.stderr.write(`Get more credits: ${pricingUrl(baseUrl)}\n`)
}
