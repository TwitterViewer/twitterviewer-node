import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import pkg from '../package.json' with { type: 'json' }
import { TwitterViewer, TwitterViewerError, VERSION } from '../src/index.js'
import { apiError, BASE, json, KEY, mockClient } from './helpers.js'

const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0xff, 0x00])
const billing = { 'x-credits-charged': '2', 'x-credits-remaining': '48', 'x-ratelimit-remaining': '9' }
const markdown = () => new Response('# Hi\n', { headers: { 'content-type': 'text/markdown', 'x-posts-returned': '2', ...billing } })
const pdf = () => new Response(PDF, { headers: { 'content-type': 'application/pdf', 'content-disposition': 'inline; filename="Hello.pdf"', ...billing } })
const URL_ = 'https://x.com/jack/status/20'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

describe('configuration', () => {
  it('reads the key and base URL from the environment', async () => {
    vi.stubEnv('TWITTERVIEWER_API_KEY', KEY)
    vi.stubEnv('TWITTERVIEWER_BASE_URL', `${BASE}/`)
    const fetch = vi.fn(async (..._args: unknown[]) => json({ total: 1 }))
    await new TwitterViewer({ fetch: fetch as unknown as typeof globalThis.fetch }).credits()
    expect(fetch.mock.calls[0]![0]).toBe(`${BASE}/api/v1/credits`)
    expect((fetch.mock.calls[0]![1] as RequestInit).headers).toMatchObject({ authorization: `Bearer ${KEY}` })
  })

  it('defaults to https://twitterviewer.ai', () => {
    vi.stubEnv('TWITTERVIEWER_BASE_URL', '')
    expect(new TwitterViewer().baseUrl).toBe('https://twitterviewer.ai')
  })

  it('fails without a key and sends nothing', async () => {
    vi.stubEnv('TWITTERVIEWER_API_KEY', '')
    const { client, calls } = mockClient(() => json({}), { apiKey: undefined })
    await expect(client.credits()).rejects.toMatchObject({ code: 'UNAUTHORIZED', status: undefined })
    expect(calls).toHaveLength(0)
  })

  it('sends identification headers and allows extra ones', async () => {
    const { client, calls } = mockClient(() => json({}), { headers: { 'x-extra': '1' } })
    await client.credits()
    expect(calls[0]!.headers).toMatchObject({ 'user-agent': `twitterviewer-node/${VERSION}`, 'x-twitterviewer-client': `node/${VERSION}`, 'x-extra': '1', accept: 'application/json' })
  })

  it('has the same version as package.json', () => {
    expect(VERSION).toBe(pkg.version)
  })
})

describe('methods', () => {
  it('convert posts the parameters and returns JSON', async () => {
    const result = { kind: 'thread', postsReturned: 2, credits: { charged: 2, remaining: 48 } }
    const { client, calls } = mockClient(() => json(result))
    await expect(client.convert({ url: URL_, scope: 'post', replies: false })).resolves.toEqual(result)
    expect(calls[0]).toMatchObject({ method: 'POST', body: { url: URL_, scope: 'post', replies: false } })
    expect(calls[0]!.url.pathname).toBe('/api/v1/convert')
    expect(calls[0]!.headers['content-type']).toBe('application/json')
  })

  it('convertByQuery sends query parameters, keeping false booleans and skipping undefined', async () => {
    const { client, calls } = mockClient(() => json({}))
    await client.convertByQuery({ url: '@jack', max: 50, replies: false, reposts: true, scope: undefined })
    expect(calls[0]!.method).toBe('GET')
    expect(Object.fromEntries(calls[0]!.url.searchParams)).toEqual({ url: '@jack', max: '50', replies: 'false', reposts: 'true' })
    expect(calls[0]!.body).toBeUndefined()
  })

  it('convertText asks for the document itself', async () => {
    const { client, calls } = mockClient(markdown)
    await expect(client.convertText({ url: URL_ })).resolves.toEqual({ content: '# Hi\n', postsReturned: 2, creditsCharged: 2, creditsRemaining: 48, rateLimitRemaining: 9 })
    await client.convertText({ url: URL_, format: 'obsidian' })
    expect(calls.map((c) => [c.headers.accept, (c.body as { format: string }).format])).toEqual([
      ['text/markdown', 'markdown'],
      ['text/markdown', 'obsidian'],
    ])
  })

  it('convertPdf returns the bytes and the file name', async () => {
    const { client, calls } = mockClient(pdf)
    const doc = await client.convertPdf({ url: URL_, paper: 'letter' })
    expect([...doc.data]).toEqual([...PDF])
    expect(doc).toMatchObject({ filename: 'Hello.pdf', creditsCharged: 2 })
    expect(calls[0]).toMatchObject({ method: 'POST', body: { url: URL_, paper: 'letter', format: 'pdf' } })
    expect(calls[0]!.headers.accept).toBe('application/pdf')
  })

  it.each([
    [`inline; filename="thread.pdf"; filename*=UTF-8''${encodeURIComponent('火星照片.pdf')}`, '火星照片.pdf'],
    [`inline; filename="Cafe.pdf"; filename*=UTF-8''Caf%C3%A9.pdf`, 'Café.pdf'],
    [`inline; filename="thread.pdf"; filename*=UTF-8''%E7%81`, 'thread.pdf'],
    ['inline', null],
  ])('reads the PDF file name from %s', async (disposition, filename) => {
    const { client } = mockClient(() => new Response(PDF, { headers: { 'content-disposition': disposition } }))
    await expect(client.convertPdf({ url: URL_ })).resolves.toMatchObject({ filename })
  })

  it('reports missing headers as null', async () => {
    const { client } = mockClient(() => new Response('x'))
    await expect(client.convertText({ url: URL_ })).resolves.toEqual({ content: 'x', postsReturned: null, creditsCharged: null, creditsRemaining: null, rateLimitRemaining: null })
  })

  it('replies and credits are GET requests', async () => {
    const { client, calls } = mockClient(() => json({ ok: true }))
    await client.replies({ url: URL_, max: 5 })
    await client.credits()
    expect(calls.map((c) => `${c.method} ${c.url.pathname}`)).toEqual(['GET /api/v1/replies', 'GET /api/v1/credits'])
    expect(Object.fromEntries(calls[0]!.url.searchParams)).toEqual({ url: URL_, max: '5' })
  })

  it('swapPost and swapProfile return Markdown by default', async () => {
    const { client, calls } = mockClient(markdown)
    await expect(client.swapPost('@jack', '20', { thread: 'off' })).resolves.toMatchObject({ content: '# Hi\n' })
    await client.swapProfile('jack', { max: 3 })
    expect(calls.map((c) => c.url.pathname + c.url.search)).toEqual(['/api/v1/swap/jack/status/20?thread=off', '/api/v1/swap/jack?max=3'])
    expect(calls[0]!.headers.accept).toBe('text/markdown')
  })

  it('swap with format json or pdf changes the result', async () => {
    const asJson = mockClient(() => json({ kind: 'post' }))
    await expect(asJson.client.swapPost('jack', '20', { format: 'json' })).resolves.toEqual({ kind: 'post' })
    expect(asJson.calls[0]!.headers.accept).toBe('application/json')
    const asPdf = mockClient(pdf)
    const doc = await asPdf.client.swapProfile('jack', { format: 'pdf' })
    expect([...doc.data]).toEqual([...PDF])
    expect(asPdf.calls[0]!.url.search).toBe('?format=pdf')
  })

  it.each([
    ['..', '20'],
    ['a/b', '20'],
    ['jack', '../credits'],
    ['jack', 'abc'],
  ])('rejects the unsafe address %s / %s before sending', async (handle, id) => {
    const { client, calls } = mockClient(markdown)
    await expect(client.swapPost(handle, id)).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    expect(calls).toHaveLength(0)
  })
})

describe('errors', () => {
  it('parses the API error body', async () => {
    const details = { reason: 'INSUFFICIENT_CREDITS', required: 3, balance: 1 }
    const { client } = mockClient(() => apiError(402, 'LIMIT_REACHED', 'Not enough credits', { details }))
    const error = await client.convert({ url: URL_ }).catch((e) => e)
    expect(error).toBeInstanceOf(TwitterViewerError)
    expect(error).toMatchObject({ status: 402, code: 'LIMIT_REACHED', message: 'Not enough credits', details })
  })

  it('reads retryAfterSec from the Retry-After header', async () => {
    const { client } = mockClient(() => new Response('slow down', { status: 429, headers: { 'retry-after': '7' } }), { maxRetries: 0 })
    await expect(client.credits()).rejects.toMatchObject({ status: 429, code: 'HTTP_ERROR', retryAfterSec: 7 })
  })

  it('reports an error status without an API body', async () => {
    const { client } = mockClient(() => new Response('<html>bad gateway</html>', { status: 502 }), { maxRetries: 0 })
    await expect(client.credits()).rejects.toMatchObject({ status: 502, code: 'HTTP_ERROR', message: 'HTTP 502' })
  })

  it('reports an unreadable success body', async () => {
    const { client, calls } = mockClient(() => new Response('not json'))
    await expect(client.replies({ url: URL_ })).rejects.toMatchObject({ code: 'INVALID_RESPONSE', status: 200 })
    expect(calls).toHaveLength(1)
  })

  it('names the cause of a network failure', async () => {
    const { client } = mockClient(
      () => {
        throw new TypeError('fetch failed', { cause: Object.assign(new AggregateError([], ''), { code: 'ECONNREFUSED' }) })
      },
      { maxRetries: 0 },
    )
    await expect(client.credits()).rejects.toMatchObject({ code: 'NETWORK', status: undefined, message: `Could not reach ${BASE}: ECONNREFUSED` })
  })
})

describe('retries', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  const settle = async <T>(promise: Promise<T>) => {
    const outcome = promise.then(
      (value) => ({ value, error: undefined }),
      (error: unknown) => ({ value: undefined, error: error as TwitterViewerError }),
    )
    await vi.runAllTimersAsync()
    return outcome
  }
  const failThen = (first: () => Response) => (_: unknown, index: number) => (index === 0 ? first() : json({ ok: true }))
  const networkError = (code: string) => (_: unknown, index: number) => {
    if (index === 0) throw new TypeError('fetch failed', { cause: Object.assign(new Error(code), { code }) })
    return json({ ok: true })
  }

  it('waits retryAfterSec after a 429', async () => {
    const { client, calls } = mockClient(failThen(() => apiError(429, 'RATE_LIMITED', 'Too many', { retryAfterSec: 30 })))
    const promise = client.replies({ url: URL_ })
    await vi.advanceTimersByTimeAsync(29_999)
    expect(calls).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    await expect(promise).resolves.toEqual({ ok: true })
    expect(calls).toHaveLength(2)
  })

  it('waits up to 120 seconds', async () => {
    const { client, calls } = mockClient(failThen(() => apiError(429, 'RATE_LIMITED', 'Too many', { retryAfterSec: 120 })))
    expect((await settle(client.credits())).value).toEqual({ ok: true })
    expect(calls).toHaveLength(2)
  })

  it('does not wait longer than 120 seconds', async () => {
    const { client, calls } = mockClient(() => apiError(429, 'RATE_LIMITED', 'Too many', { retryAfterSec: 121 }))
    expect((await settle(client.credits())).error).toMatchObject({ code: 'RATE_LIMITED', retryAfterSec: 121 })
    expect(calls).toHaveLength(1)
  })

  it('backs off exponentially on 5xx and gives up after maxRetries', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(1)
    const { client, calls } = mockClient(() => apiError(500, 'INTERNAL', 'boom'), { maxRetries: 3 })
    const promise = client.replies({ url: URL_ }).catch((e: unknown) => e)
    for (const [wait, count] of [[500, 2], [1000, 3], [2000, 4]] as const) {
      await vi.advanceTimersByTimeAsync(wait - 1)
      expect(calls).toHaveLength(count - 1)
      await vi.advanceTimersByTimeAsync(1)
      expect(calls).toHaveLength(count)
    }
    await expect(promise).resolves.toMatchObject({ status: 500, code: 'INTERNAL' })
    vi.mocked(Math.random).mockRestore()
  })

  it('retries twice by default', async () => {
    const { client, calls } = mockClient(() => apiError(502, 'UPSTREAM', 'busy'))
    expect((await settle(client.credits())).error?.code).toBe('UPSTREAM')
    expect(calls).toHaveLength(3)
  })

  it.each([
    [400, 'INVALID_INPUT'],
    [401, 'UNAUTHORIZED'],
    [402, 'LIMIT_REACHED'],
    [403, 'PROTECTED'],
    [404, 'NOT_FOUND'],
    [409, 'CONFLICT'],
    [410, 'SUSPENDED'],
    [501, 'UNSUPPORTED'],
  ])('does not retry %i', async (status, code) => {
    const { client, calls } = mockClient(() => apiError(status, code, 'no'))
    expect((await settle(client.convert({ url: URL_ }))).error).toMatchObject({ status, code })
    expect(calls).toHaveLength(1)
  })

  const billable = [
    ['convert', (c: TwitterViewer) => c.convert({ url: URL_ })],
    ['replies', (c: TwitterViewer) => c.replies({ url: URL_ })],
    ['credits', (c: TwitterViewer) => c.credits()],
  ] as const

  describe.each(billable)('%s', (_, run) => {
    it.each(['ECONNRESET', 'ECONNREFUSED'])('is retried after %s', async (code) => {
      const { client, calls } = mockClient(networkError(code))
      expect((await settle<unknown>(run(client))).value).toEqual({ ok: true })
      expect(calls).toHaveLength(2)
    })

    it.each([500, 502, 503, 504, 524])('is retried after a %i gateway page', async (status) => {
      const { client, calls } = mockClient(failThen(() => new Response('<html></html>', { status })))
      expect((await settle<unknown>(run(client))).value).toEqual({ ok: true })
      expect(calls).toHaveLength(2)
    })

    it('is retried after a timeout', async () => {
      const { client, calls } = mockClient((call, index) => (index === 0 ? hang(call) : json({ ok: true })), { timeout: 100 })
      expect((await settle<unknown>(run(client))).value).toEqual({ ok: true })
      expect(calls).toHaveLength(2)
    })
  })

  it('is retried when the connection drops while the body is read', async () => {
    const broken = () => new Response(new ReadableStream({ start: (stream) => stream.error(new TypeError('terminated')) }))
    const { client, calls } = mockClient(failThen(broken))
    expect((await settle(client.replies({ url: URL_ }))).value).toEqual({ ok: true })
    expect(calls).toHaveLength(2)
  })

  it('waits for a request that is still in progress', async () => {
    const { client, calls } = mockClient(failThen(() => apiError(503, 'SERVICE_UNAVAILABLE', 'Still running', { retryAfterSec: 5, details: { reason: 'IN_PROGRESS' } })))
    const promise = client.replies({ url: URL_ })
    await vi.advanceTimersByTimeAsync(4_999)
    expect(calls).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    await expect(promise).resolves.toEqual({ ok: true })
  })

  const hang = (call: { signal: AbortSignal }) => new Promise<Response>((_, reject) => call.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))))

  it('reports a timeout after the last attempt', async () => {
    const { client, calls } = mockClient(hang, { timeout: 100, maxRetries: 1 })
    expect((await settle(client.credits())).error).toMatchObject({ code: 'TIMEOUT', message: `Request to ${BASE} timed out` })
    expect(calls).toHaveLength(2)
  })

  it.each([
    ['convert', (c: TwitterViewer) => c.convert({ url: URL_ })],
    ['swap', (c: TwitterViewer) => c.swapPost('jack', '20')],
    ['credits', (c: TwitterViewer) => c.credits()],
  ] as const)('allows %s 90 seconds by default', async (_, run) => {
    const { client, calls } = mockClient(hang, { maxRetries: 0 })
    const promise = run(client).catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(89_999)
    expect(calls[0]!.signal.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await expect(promise).resolves.toMatchObject({ code: 'TIMEOUT' })
  })

  it('stops with the abort reason when the caller aborts, in flight or while waiting', async () => {
    for (const handler of [hang, () => apiError(429, 'RATE_LIMITED', 'Too many', { retryAfterSec: 30 })]) {
      const { client, calls } = mockClient(handler)
      const controller = new AbortController()
      const reason = new Error('stop')
      const promise = client.credits({ signal: controller.signal }).catch((e: unknown) => e)
      await vi.advanceTimersByTimeAsync(10)
      controller.abort(reason)
      await expect(promise).resolves.toBe(reason)
      expect(calls).toHaveLength(1)
    }
  })
})
