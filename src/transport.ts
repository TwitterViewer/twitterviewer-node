import { TwitterViewerError } from './errors.js'

/** HTTP layer shared by the SDK and the CLI: headers, timeout, retries and error parsing. */

/** A longer wait than this is reported to the caller instead of slept through. */
export const MAX_RETRY_AFTER_SEC = 120
const BACKOFF_BASE_MS = 500
const BACKOFF_MAX_MS = 8_000

export interface TransportConfig {
  baseUrl: string
  apiKey: string | undefined
  /** Milliseconds per attempt */
  timeout: number
  maxRetries: number
  headers: Record<string, string>
  fetch: typeof fetch
}

export interface TransportRequest {
  method: 'GET' | 'POST'
  path: string
  query?: object
  json?: unknown
  accept: string
  auth: boolean
}

export interface CallOptions {
  signal?: AbortSignal
  /** Milliseconds, for this call only */
  timeout?: number
}

export async function send<T>(config: TransportConfig, request: TransportRequest, read: (res: Response) => Promise<T>, options: CallOptions = {}): Promise<T> {
  if (request.auth && !config.apiKey) {
    throw new TwitterViewerError('UNAUTHORIZED', 'No API key. Pass apiKey or set TWITTERVIEWER_API_KEY.')
  }
  for (let attempt = 0; ; attempt++) {
    options.signal?.throwIfAborted()
    try {
      return await once(config, request, read, options)
    } catch (err) {
      if (!(err instanceof TwitterViewerError) || attempt >= config.maxRetries) throw err
      const delay = retryDelay(err, attempt)
      if (delay === null) throw err
      await sleep(delay, options.signal)
    }
  }
}

async function once<T>(config: TransportConfig, request: TransportRequest, read: (res: Response) => Promise<T>, options: CallOptions): Promise<T> {
  const headers: Record<string, string> = { ...config.headers, accept: request.accept }
  if (request.auth) headers.authorization = `Bearer ${config.apiKey}`
  if (request.json !== undefined) headers['content-type'] = 'application/json'

  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, options.timeout ?? config.timeout)
  const onAbort = () => controller.abort(options.signal?.reason)
  options.signal?.addEventListener('abort', onAbort, { once: true })

  let status: number | undefined
  try {
    const res = await config.fetch(`${config.baseUrl}${request.path}${queryString(request.query)}`, {
      method: request.method,
      headers,
      body: request.json === undefined ? undefined : JSON.stringify(request.json),
      signal: controller.signal,
    })
    status = res.status
    if (!res.ok) throw await errorFrom(res)
    return await read(res)
  } catch (err) {
    if (options.signal?.aborted) throw options.signal.reason
    if (timedOut) throw new TwitterViewerError('TIMEOUT', `Request to ${config.baseUrl} timed out`, { status, cause: err })
    if (err instanceof TwitterViewerError) throw err
    if (err instanceof SyntaxError) throw new TwitterViewerError('INVALID_RESPONSE', `Invalid response from ${config.baseUrl}`, { status, cause: err })
    throw new TwitterViewerError('NETWORK', `Could not reach ${config.baseUrl}: ${describe(err)}`, { status, cause: err })
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', onAbort)
  }
}

function queryString(query: object | undefined): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined) params.set(key, String(value))
  }
  const text = params.toString()
  return text ? `?${text}` : ''
}

async function errorFrom(res: Response): Promise<TwitterViewerError> {
  const body = (await res.json().catch(() => null)) as { error?: { code?: unknown; message?: unknown; retryAfterSec?: unknown; details?: Record<string, unknown> } } | null
  const error = body?.error
  const retryAfterSec = typeof error?.retryAfterSec === 'number' ? error.retryAfterSec : Number(res.headers.get('retry-after')) || undefined
  const code = typeof error?.code === 'string' ? (error.code as TwitterViewerError['code']) : 'HTTP_ERROR'
  const message = typeof error?.message === 'string' ? error.message : `HTTP ${res.status}`
  return new TwitterViewerError(code, message, { status: res.status, retryAfterSec, details: error?.details })
}

function causeOf(err: unknown): { message?: string; code?: string } | undefined {
  return err instanceof Error ? (err.cause as { message?: string; code?: string } | undefined) : undefined
}

function describe(err: unknown): string {
  const cause = causeOf(err)
  return cause?.message || cause?.code || (err instanceof Error ? err.message : String(err))
}

/**
 * Milliseconds to wait before the next attempt, or null when the request is not repeated.
 * Repeating is safe: within 10 minutes the server answers an identical request with the first result and does not charge again.
 */
function retryDelay({ code, status = 0, retryAfterSec }: TwitterViewerError, attempt: number): number | null {
  // 501 UNSUPPORTED: the server caches that answer for 300 seconds
  if (status === 501 || (status >= 400 && status < 500 && status !== 429)) return null
  if (code !== 'NETWORK' && code !== 'TIMEOUT' && status !== 429 && status < 500) return null
  if (retryAfterSec !== undefined) return retryAfterSec <= MAX_RETRY_AFTER_SEC ? retryAfterSec * 1000 : null
  const ceiling = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** attempt)
  return ceiling / 2 + Math.random() * (ceiling / 2)
}

function sleep(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason)
    const onAbort = () => {
      clearTimeout(timer)
      reject(signal?.reason)
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}
