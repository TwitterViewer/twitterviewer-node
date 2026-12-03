import { mkdtempSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { run, type Deps } from '../src/cli/cli.js'
import { credentialsPath, deleteCredentials, readCredentials, writeCredentials } from '../src/cli/credentials.js'

const KEY = `tv_live_${'a'.repeat(32)}`
const BASE = 'http://localhost:3400'

interface Call {
  url: string
  method: string
  headers: Record<string, string>
  body: unknown
}

function setup(handler: (call: Call) => Response | Promise<Response>, env: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'tv-cli-'))
  const out: string[] = []
  const err: string[] = []
  const calls: Call[] = []
  const opened: string[] = []
  let stdin = ''
  const deps: Deps = {
    env: { TWITTERVIEWER_CONFIG_DIR: dir, TWITTERVIEWER_BASE_URL: BASE, ...env },
    version: '9.9.9',
    fetch: (async (url: string, init: RequestInit) => {
      const call: Call = { url: String(url), method: init.method ?? 'GET', headers: init.headers as Record<string, string>, body: init.body ? JSON.parse(String(init.body)) : undefined }
      calls.push(call)
      return handler(call)
    }) as typeof fetch,
    stdout: { write: (c) => out.push(typeof c === 'string' ? c : Buffer.from(c).toString('latin1')) },
    stderr: { write: (c) => err.push(c) },
    readStdin: async () => stdin,
    sleep: async () => {},
    openBrowser: (url) => opened.push(url),
    hostname: () => 'test-host',
  }
  return { dir, deps, out, err, calls, opened, setStdin: (s: string) => (stdin = s) }
}

const json = (body: unknown, init?: ResponseInit) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' }, ...init })
const apiError = (status: number, code: string, message: string, details?: object) => json({ error: { code, message, details } }, { status })
const md = (text: string, headers: Record<string, string> = {}) => new Response(text, { headers: { 'content-type': 'text/markdown', ...headers } })

describe('argument parsing', () => {
  it('no link exits with 2', async () => {
    const t = setup(() => md(''))
    expect(await run([], t.deps)).toBe(2)
    expect(t.calls).toHaveLength(0)
  })

  it.each([
    [['https://x.com/a/status/1', '--format', 'docx']],
    [['https://x.com/a/status/1', '--scope', 'all']],
    [['https://x.com/a/status/1', '--stats', 'some']],
    [['https://x.com/a/status/1', '--max', '0']],
    [['https://x.com/a/status/1', '--max', '201']],
    [['https://x.com/a/status/1', '--max', 'abc']],
    [['https://x.com/a/status/1', '--nope']],
    [['@bad handle']],
    [['https://x.com/a/status/1', 'extra']],
    [['profile']],
  ])('bad arguments %j exit with 2 and send nothing', async (argv) => {
    const t = setup(() => md(''), { TWITTERVIEWER_API_KEY: KEY })
    expect(await run(argv, t.deps)).toBe(2)
    expect(t.calls).toHaveLength(0)
  })

  it('pdf without -o exits with 2', async () => {
    const t = setup(() => md(''), { TWITTERVIEWER_API_KEY: KEY })
    expect(await run(['https://x.com/a/status/1', '--format', 'pdf'], t.deps)).toBe(2)
    expect(t.err.join('')).toContain('-o')
  })

  it('--help and --version exit with 0', async () => {
    const t = setup(() => md(''))
    expect(await run(['--help'], t.deps)).toBe(0)
    expect(t.out.join('')).toContain('twitterviewer login')
    const t2 = setup(() => md(''))
    expect(await run(['-v'], t2.deps)).toBe(0)
    expect(t2.out.join('')).toBe('9.9.9\n')
  })
})

describe('convert', () => {
  it('Markdown goes to stdout, status to stderr, with the client header and Bearer key', async () => {
    const t = setup(() => md('# Hello\n', { 'x-posts-returned': '12', 'x-credits-charged': '12', 'x-credits-remaining': '4988' }), { TWITTERVIEWER_API_KEY: KEY })
    expect(await run(['https://x.com/jack/status/20', '--scope', 'post', '--stats', 'off'], t.deps)).toBe(0)
    expect(t.out.join('')).toBe('# Hello\n')
    expect(t.err.join('')).toBe('12 posts · 12 credits · 4,988 left\n')
    expect(t.calls[0]).toMatchObject({
      url: `${BASE}/api/v1/convert`,
      method: 'POST',
      body: { url: 'https://x.com/jack/status/20', format: 'markdown', scope: 'post', stats: 'off' },
    })
    expect(t.calls[0]!.headers.authorization).toBe(`Bearer ${KEY}`)
    expect(t.calls[0]!.headers['x-twitterviewer-client']).toBe('cli/9.9.9')
    expect(t.calls[0]!.headers.accept).toBe('text/markdown')
  })

  it('@handle and the profile command become a profile link and pass max / replies / reposts', async () => {
    const t = setup(() => md('x'), { TWITTERVIEWER_API_KEY: KEY })
    await run(['@jack', '--max', '50', '--replies'], t.deps)
    await run(['profile', '@jack', '--reposts', '-q'], t.deps)
    expect(t.calls[0]!.body).toMatchObject({ url: 'https://x.com/jack', max: 50, replies: true })
    expect(t.calls[1]!.body).toMatchObject({ url: 'https://x.com/jack', reposts: true })
    expect(t.err.join('')).not.toContain('left')
  })

  it('--format md|obsidian|json|text maps to the API format', async () => {
    const t = setup(() => md('x'), { TWITTERVIEWER_API_KEY: KEY })
    for (const f of ['md', 'obsidian', 'json', 'text']) await run(['https://x.com/a/status/1', '--format', f], t.deps)
    expect(t.calls.map((c) => (c.body as { format: string }).format)).toEqual(['markdown', 'obsidian', 'json', 'text'])
  })

  it('-o writes a file and nothing to stdout; a PDF is written as bytes', async () => {
    const t = setup(() => new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0xff, 0x00]), { headers: { 'x-credits-charged': '3' } }), { TWITTERVIEWER_API_KEY: KEY })
    const file = join(t.dir, 'nested', 'out.pdf')
    expect(await run(['https://x.com/a/status/1', '--format', 'pdf', '-o', file], t.deps)).toBe(0)
    expect([...readFileSync(file)]).toEqual([0x25, 0x50, 0x44, 0x46, 0xff, 0x00])
    expect(t.out).toHaveLength(0)
    expect(t.err.join('')).toContain('3 credits')
    expect(t.err.join('')).toContain('saved to')
  })

  it('json takes the status line from the body', async () => {
    const body = { postsReturned: 1, credits: { charged: 1, remaining: 49 } }
    const t = setup(() => json(body), { TWITTERVIEWER_API_KEY: KEY })
    await run(['https://x.com/a/status/1', '--format', 'json'], t.deps)
    expect(t.out.join('')).toBe(JSON.stringify(body))
    expect(t.err.join('')).toBe('1 post · 1 credit · 49 left\n')
    expect(t.calls[0]!.headers.accept).toBe('application/json')
  })

  it('a free conversion shows "free"', async () => {
    const t = setup(() => md('x', { 'x-credits-charged': '0' }), { TWITTERVIEWER_API_KEY: KEY })
    await run(['https://x.com/a/status/1'], t.deps)
    expect(t.err.join('')).toBe('free\n')
  })
})

describe('errors and exit codes', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  /** Runs the CLI and skips over the waits between retries. */
  const runThrough = async (argv: string[], deps: Deps) => {
    vi.useFakeTimers()
    const code = run(argv, deps)
    await vi.runAllTimersAsync()
    return code
  }

  it('retries a failed conversion', async () => {
    let attempts = 0
    const t = setup(() => (attempts++ === 0 ? apiError(502, 'UPSTREAM', 'busy') : md('# Hi\n')), { TWITTERVIEWER_API_KEY: KEY })
    expect(await runThrough(['https://x.com/a/status/1'], t.deps)).toBe(0)
    expect(t.out.join('')).toBe('# Hi\n')
    expect(t.calls).toHaveLength(2)
  })

  it('no key exits with 3, suggests login and sends nothing', async () => {
    const t = setup(() => md(''))
    expect(await run(['https://x.com/a/status/1'], t.deps)).toBe(3)
    expect(t.err.join('')).toContain('twitterviewer login')
    expect(t.calls).toHaveLength(0)
  })

  it('401 exits with 3 and points to /account/api', async () => {
    const t = setup(() => apiError(401, 'UNAUTHORIZED', 'Invalid API key.'), { TWITTERVIEWER_API_KEY: KEY })
    expect(await run(['https://x.com/a/status/1'], t.deps)).toBe(3)
    expect(t.err.join('')).toContain(`${BASE}/account/api`)
  })

  it('402 for credits exits with 3 and points to /pricing', async () => {
    const t = setup(() => apiError(402, 'LIMIT_REACHED', 'Not enough credits', { reason: 'INSUFFICIENT_CREDITS' }), { TWITTERVIEWER_API_KEY: KEY })
    expect(await run(['https://x.com/a/status/1'], t.deps)).toBe(3)
    expect(t.err.join('')).toContain('Not enough credits')
    expect(t.err.join('')).toContain(`${BASE}/pricing`)
  })

  it.each([
    ['converting', ['https://x.com/a/status/1']],
    ['credits', ['credits']],
    ['login --key', ['login', '--key', KEY]],
  ])('402 PLUS_REQUIRED on %s exits with 3 and asks for Plus, not for credits', async (_, argv) => {
    const t = setup(() => apiError(402, 'LIMIT_REACHED', 'API keys, the MCP server and the CLI are part of Plus.', { reason: 'PLUS_REQUIRED' }), { TWITTERVIEWER_API_KEY: KEY })
    expect(await run(argv, t.deps)).toBe(3)
    expect(t.err.join('')).toContain(`The CLI needs Plus. Subscribe: ${BASE}/pricing`)
    expect(t.err.join('')).not.toContain('Get more credits')
    expect(readCredentials(t.dir)).toBeNull()
    expect(t.calls).toHaveLength(1)
  })

  it('404 / 429 / 500 / a non-JSON error body exit with 1', async () => {
    for (const res of [apiError(404, 'NOT_FOUND', 'Post not found'), apiError(429, 'RATE_LIMITED', 'Too many requests'), new Response('boom', { status: 500 })]) {
      const t = setup(() => res.clone(), { TWITTERVIEWER_API_KEY: KEY })
      expect(await runThrough(['https://x.com/a/status/1'], t.deps)).toBe(1)
      expect(t.err.join('')).toMatch(/^error: /)
    }
  })

  it('a network error exits with 1', async () => {
    const t = setup(() => {
      throw new TypeError('fetch failed', { cause: new Error('ECONNREFUSED') })
    }, { TWITTERVIEWER_API_KEY: KEY })
    expect(await runThrough(['https://x.com/a/status/1'], t.deps)).toBe(1)
    expect(t.err.join('')).toContain('ECONNREFUSED')
  })

  it('an invalid base URL exits with 2', async () => {
    const t = setup(() => md(''), { TWITTERVIEWER_API_KEY: KEY })
    expect(await run(['https://x.com/a/status/1', '--base-url', 'ftp://x'], t.deps)).toBe(2)
  })
})

describe('credentials', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'tv-cred-'))
  })

  it('file 600 and directory 700; reads back; gone after deletion', () => {
    const nested = join(dir, 'a', 'twitterviewer')
    writeCredentials(nested, { apiKey: KEY, baseUrl: BASE })
    expect(statSync(credentialsPath(nested)).mode & 0o777).toBe(0o600)
    expect(statSync(nested).mode & 0o777).toBe(0o700)
    expect(readCredentials(nested)).toEqual({ apiKey: KEY, baseUrl: BASE })
    expect(deleteCredentials(nested)).toBe(true)
    expect(readCredentials(nested)).toBeNull()
    expect(deleteCredentials(nested)).toBe(false)
  })

  it('stays 600 after overwriting', () => {
    writeCredentials(dir, { apiKey: KEY, baseUrl: BASE })
    writeCredentials(dir, { apiKey: `tv_live_${'b'.repeat(32)}`, baseUrl: BASE })
    expect(statSync(credentialsPath(dir)).mode & 0o777).toBe(0o600)
  })

  it('a damaged file or malformed key counts as signed out', () => {
    writeCredentials(dir, { apiKey: 'nope', baseUrl: BASE })
    expect(readCredentials(dir)).toBeNull()
  })

  it('the environment key wins over the saved one; the saved site is used when no base URL is given', async () => {
    const t = setup(() => md('x'), { TWITTERVIEWER_BASE_URL: '' })
    writeCredentials(t.dir, { apiKey: KEY, baseUrl: 'http://localhost:9999' })
    await run(['https://x.com/a/status/1'], t.deps)
    expect(t.calls[0]!.url).toBe('http://localhost:9999/api/v1/convert')
    expect(t.calls[0]!.headers.authorization).toBe(`Bearer ${KEY}`)
    const other = `tv_live_${'z'.repeat(32)}`
    t.deps.env.TWITTERVIEWER_API_KEY = other
    await run(['https://x.com/a/status/1'], t.deps)
    expect(t.calls[1]!.headers.authorization).toBe(`Bearer ${other}`)
  })
})

describe('login / logout / credits', () => {
  const balance = { total: 4988, plan: { remaining: 988, granted: 1000, expiresAt: '2026-11-01T00:00:00.000Z' }, purchased: { remaining: 4000 } }

  it('--key is checked and saved', async () => {
    const t = setup(() => json(balance))
    expect(await run(['login', '--key', KEY], t.deps)).toBe(0)
    expect(readCredentials(t.dir)).toEqual({ apiKey: KEY, baseUrl: BASE })
    expect(t.err.join('')).toContain('4,988 credits')
  })

  it('an invalid --key (401) exits with 3 and is not saved', async () => {
    const t = setup(() => apiError(401, 'UNAUTHORIZED', 'Invalid API key'))
    expect(await run(['login', '--key', KEY], t.deps)).toBe(3)
    expect(readCredentials(t.dir)).toBeNull()
  })

  it('a malformed --key exits with 2', async () => {
    const t = setup(() => json(balance))
    expect(await run(['login', '--key', 'abc'], t.deps)).toBe(2)
    expect(t.calls).toHaveLength(0)
  })

  it('--key-stdin reads standard input', async () => {
    const t = setup(() => json(balance))
    t.setStdin(`${KEY}\n`)
    expect(await run(['login', '--key-stdin'], t.deps)).toBe(0)
    expect(readCredentials(t.dir)?.apiKey).toBe(KEY)
  })

  it('device flow: prints the link and code, opens the browser, polls until approved, saves the key', async () => {
    let polls = 0
    const t = setup((call) => {
      if (call.url.endsWith('/api/v1/cli/device')) {
        return json({ deviceCode: 'dc'.repeat(20), userCode: 'ABCD-2345', verificationUri: `${BASE}/cli/approve`, verificationUriComplete: `${BASE}/cli/approve?code=ABCD-2345`, expiresIn: 900, interval: 5 })
      }
      if (call.url.endsWith('/device/token')) return ++polls < 3 ? apiError(409, 'CONFLICT', 'Waiting', { reason: 'PENDING' }) : json({ apiKey: KEY })
      return json(balance)
    })
    expect(await run(['login'], t.deps)).toBe(0)
    expect(polls).toBe(3)
    expect(t.opened).toEqual([`${BASE}/cli/approve?code=ABCD-2345`])
    expect(t.err.join('')).toContain('ABCD-2345')
    expect(t.calls[0]!.body).toEqual({ client: 'test-host', version: '9.9.9' })
    expect(readCredentials(t.dir)?.apiKey).toBe(KEY)
  })

  it('device flow with --no-open: denied or expired exits with 1 and saves nothing', async () => {
    for (const [status, code, reason] of [[403, 'FORBIDDEN', 'DENIED'], [404, 'NOT_FOUND', 'EXPIRED']] as const) {
      const t = setup((call) => {
        if (call.url.endsWith('/api/v1/cli/device')) return json({ deviceCode: 'dc'.repeat(20), userCode: 'ABCD-2345', verificationUri: '', verificationUriComplete: `${BASE}/cli/approve?code=ABCD-2345`, expiresIn: 900, interval: 5 })
        return apiError(status, code, 'nope', { reason })
      })
      expect(await run(['login', '--no-open'], t.deps)).toBe(1)
      expect(t.opened).toHaveLength(0)
      expect(readCredentials(t.dir)).toBeNull()
    }
  })

  it('credits shows the balance; logout removes the credentials', async () => {
    const t = setup(() => json(balance), { TWITTERVIEWER_API_KEY: KEY })
    expect(await run(['credits'], t.deps)).toBe(0)
    expect(t.out.join('')).toContain('Credits: 4,988')
    expect(t.out.join('')).toContain('Purchased: 4,000')
    writeCredentials(t.dir, { apiKey: KEY, baseUrl: BASE })
    expect(await run(['logout'], t.deps)).toBe(0)
    expect(readCredentials(t.dir)).toBeNull()
  })

  it('credits without a key exits with 3', async () => {
    const t = setup(() => json(balance))
    expect(await run(['credits'], t.deps)).toBe(3)
  })
})
