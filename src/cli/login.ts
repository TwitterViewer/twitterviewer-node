import { DEFAULT_TIMEOUT_MS, TwitterViewer } from '../client.js'
import { TwitterViewerError } from '../errors.js'
import { send, type TransportConfig } from '../transport.js'
import { KEY_PATTERN, writeCredentials } from './credentials.js'
import { CliError, EXIT } from './errors.js'

export const cliHeaders = (version: string): Record<string, string> => ({
  'x-twitterviewer-client': `cli/${version}`,
  'user-agent': `twitterviewer-cli/${version}`,
})

export interface LoginDeps {
  fetch: typeof fetch
  stderr: { write(chunk: string): unknown }
  stdout: { write(chunk: string | Uint8Array): unknown }
  readStdin: () => Promise<string>
  sleep: (ms: number) => Promise<void>
  openBrowser: (url: string) => void
  hostname: () => string
}

interface DeviceStart {
  deviceCode: string
  userCode: string
  verificationUri: string
  verificationUriComplete: string
  expiresIn: number
  interval: number
}

export interface LoginOptions {
  baseUrl: string
  version: string
  noOpen: boolean
  key?: string
  keyStdin: boolean
  dir: string
}

/** Sign in: --key / --key-stdin save an existing key; otherwise the device flow (approve in the browser, receive a key). The key is checked, then saved. */
export async function login(opts: LoginOptions, deps: LoginDeps): Promise<void> {
  let apiKey: string
  if (opts.key !== undefined || opts.keyStdin) {
    apiKey = (opts.key ?? (await deps.readStdin())).trim()
    if (!KEY_PATTERN.test(apiKey)) throw new CliError('That does not look like a TwitterViewer API key (tv_live_ followed by 32 letters or digits).', EXIT.usage)
  } else {
    apiKey = await deviceFlow(opts, deps)
  }
  // Check before saving: an invalid key never reaches the disk
  const client = new TwitterViewer({ apiKey, baseUrl: opts.baseUrl, fetch: deps.fetch, headers: cliHeaders(opts.version) })
  const { total } = await client.credits()
  writeCredentials(opts.dir, { apiKey, baseUrl: opts.baseUrl })
  deps.stderr.write(`Logged in${total === undefined ? '' : `. ${total.toLocaleString('en-US')} credits available`}.\n`)
}

/** The device operations need no key and are not public SDK methods, so they use the transport directly. */
function devicePost<T>(opts: LoginOptions, deps: LoginDeps, path: string, json: unknown): Promise<T> {
  const config: TransportConfig = { baseUrl: opts.baseUrl, apiKey: undefined, timeout: DEFAULT_TIMEOUT_MS, maxRetries: 0, headers: cliHeaders(opts.version), fetch: deps.fetch }
  const request = { method: 'POST', path, json, accept: 'application/json', auth: false } as const
  return send(config, request, async (res) => (await res.json()) as T)
}

async function deviceFlow(opts: LoginOptions, deps: LoginDeps): Promise<string> {
  const start = await devicePost<DeviceStart>(opts, deps, '/api/v1/cli/device', { client: deps.hostname(), version: opts.version })
  deps.stderr.write(`\nOpen this link and confirm the code:\n\n  ${start.verificationUriComplete}\n\n  Code: ${start.userCode}\n\n`)
  if (!opts.noOpen) {
    try {
      deps.openBrowser(start.verificationUriComplete)
    } catch {
      // If the browser cannot be opened, the user opens the link by hand
    }
  }
  deps.stderr.write('Waiting for approval...\n')

  let waitMs = start.interval * 1000
  const deadline = Date.now() + start.expiresIn * 1000
  let networkFailures = 0
  while (Date.now() < deadline) {
    await deps.sleep(waitMs)
    try {
      return (await devicePost<{ apiKey: string }>(opts, deps, '/api/v1/cli/device/token', { deviceCode: start.deviceCode })).apiKey
    } catch (err) {
      if (!(err instanceof TwitterViewerError)) throw err
      const { status, code, retryAfterSec } = err
      const reason = err.details?.reason
      if (reason === 'PENDING') {
        waitMs = start.interval * 1000
        networkFailures = 0
        continue
      }
      if (reason === 'DENIED') throw new CliError('The login request was denied in the browser.', EXIT.error)
      if (reason === 'EXPIRED') throw new CliError('The code expired before it was approved. Run "twitterviewer login" again.', EXIT.error)
      if (status === 429) {
        waitMs = Math.max(waitMs, (retryAfterSec ?? start.interval) * 1000)
        continue
      }
      // Network trouble or 5xx: give up after 5 failures in a row
      if ((code === 'NETWORK' || code === 'TIMEOUT' || (status ?? 0) >= 500) && ++networkFailures < 5) continue
      throw err
    }
  }
  throw new CliError('Timed out waiting for approval. Run "twitterviewer login" again.', EXIT.error)
}
