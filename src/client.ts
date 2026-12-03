import { TwitterViewerError } from './errors.js'
import { send, type CallOptions, type TransportConfig, type TransportRequest } from './transport.js'
import type {
  ConvertParams,
  ConvertPdfParams,
  ConvertResult,
  ConvertTextParams,
  CreditBalance,
  PdfDocument,
  RepliesParams,
  RepliesResult,
  ResponseMeta,
  SwapParams,
  TextDocument,
} from './types.js'
import { VERSION } from './version.js'

export const DEFAULT_BASE_URL = 'https://twitterviewer.ai'
export const DEFAULT_MAX_RETRIES = 2
/**
 * Longer than the 60 seconds the server waits for an identical request that is still running (so its 503 `IN_PROGRESS` arrives),
 * shorter than the 100 seconds after which the edge answers 524.
 */
export const DEFAULT_TIMEOUT_MS = 90_000

export interface TwitterViewerOptions {
  /** Default: the `TWITTERVIEWER_API_KEY` environment variable */
  apiKey?: string
  /** Default: `TWITTERVIEWER_BASE_URL`, then https://twitterviewer.ai */
  baseUrl?: string
  /** Milliseconds per attempt. Default 90000 */
  timeout?: number
  /** Retries after the first attempt. Default 2; 0 turns retries off */
  maxRetries?: number
  /** Extra request headers */
  headers?: Record<string, string>
  /** Custom fetch implementation */
  fetch?: typeof fetch
}

const env = (name: string): string | undefined => (typeof process === 'undefined' ? undefined : process.env[name]?.trim() || undefined)

export class TwitterViewer {
  readonly baseUrl: string
  readonly #config: TransportConfig

  constructor(options: TwitterViewerOptions = {}) {
    this.baseUrl = (options.baseUrl ?? env('TWITTERVIEWER_BASE_URL') ?? DEFAULT_BASE_URL).replace(/\/+$/, '')
    this.#config = {
      baseUrl: this.baseUrl,
      apiKey: options.apiKey ?? env('TWITTERVIEWER_API_KEY'),
      timeout: options.timeout ?? DEFAULT_TIMEOUT_MS,
      maxRetries: options.maxRetries ?? DEFAULT_MAX_RETRIES,
      headers: { 'user-agent': `twitterviewer-node/${VERSION}`, 'x-twitterviewer-client': `node/${VERSION}`, ...options.headers },
      fetch: options.fetch ?? ((input, init) => fetch(input, init)),
    }
  }

  /** Convert a post, thread, Article or profile and get structured JSON (`POST /api/v1/convert`). */
  convert(params: ConvertParams, options?: CallOptions): Promise<ConvertResult> {
    return this.#send({ method: 'POST', path: '/api/v1/convert', json: params, accept: 'application/json' }, readJson<ConvertResult>, options)
  }

  /** Same as {@link convert}, sent as query parameters (`GET /api/v1/convert`). */
  convertByQuery(params: ConvertParams, options?: CallOptions): Promise<ConvertResult> {
    return this.#send({ method: 'GET', path: '/api/v1/convert', query: params, accept: 'application/json' }, readJson<ConvertResult>, options)
  }

  /** Convert and get the Markdown, Obsidian or plain text document itself. */
  convertText(params: ConvertTextParams, options?: CallOptions): Promise<TextDocument> {
    const json = { ...params, format: params.format ?? 'markdown' }
    return this.#send({ method: 'POST', path: '/api/v1/convert', json, accept: 'text/markdown' }, readText, options)
  }

  /** Convert to a PDF rendered on the server. */
  convertPdf(params: ConvertPdfParams, options?: CallOptions): Promise<PdfDocument> {
    const json = { ...params, format: 'pdf' }
    return this.#send({ method: 'POST', path: '/api/v1/convert', json, accept: 'application/pdf' }, readPdf, options)
  }

  /** Read the replies under a post (`GET /api/v1/replies`). */
  replies(params: RepliesParams, options?: CallOptions): Promise<RepliesResult> {
    return this.#send({ method: 'GET', path: '/api/v1/replies', query: params, accept: 'application/json' }, readJson<RepliesResult>, options)
  }

  /** Credit balance; costs no credits (`GET /api/v1/credits`). */
  credits(options?: CallOptions): Promise<CreditBalance> {
    return this.#send({ method: 'GET', path: '/api/v1/credits', accept: 'application/json' }, readJson<CreditBalance>, options)
  }

  /** A post or thread by handle and id (`GET /api/v1/swap/{handle}/status/{id}`). Markdown unless `format` says otherwise. */
  swapPost(handle: string, id: string, params: SwapParams & { format: 'json' }, options?: CallOptions): Promise<ConvertResult>
  swapPost(handle: string, id: string, params: SwapParams & { format: 'pdf' }, options?: CallOptions): Promise<PdfDocument>
  swapPost(handle: string, id: string, params?: SwapParams & { format?: 'markdown' | 'obsidian' | 'text' }, options?: CallOptions): Promise<TextDocument>
  swapPost(handle: string, id: string, params?: SwapParams, options?: CallOptions): Promise<ConvertResult | PdfDocument | TextDocument>
  async swapPost(handle: string, id: string, params: SwapParams = {}, options?: CallOptions): Promise<ConvertResult | PdfDocument | TextDocument> {
    if (!/^\d{1,25}$/.test(id)) throw new TwitterViewerError('INVALID_INPUT', `Invalid post id "${id}"`)
    return this.#swap(`${handlePath(handle)}/status/${id}`, params, options)
  }

  /** Recent posts of a profile by handle (`GET /api/v1/swap/{handle}`). Markdown unless `format` says otherwise. */
  swapProfile(handle: string, params: SwapParams & { format: 'json' }, options?: CallOptions): Promise<ConvertResult>
  swapProfile(handle: string, params: SwapParams & { format: 'pdf' }, options?: CallOptions): Promise<PdfDocument>
  swapProfile(handle: string, params?: SwapParams & { format?: 'markdown' | 'obsidian' | 'text' }, options?: CallOptions): Promise<TextDocument>
  swapProfile(handle: string, params?: SwapParams, options?: CallOptions): Promise<ConvertResult | PdfDocument | TextDocument>
  async swapProfile(handle: string, params: SwapParams = {}, options?: CallOptions): Promise<ConvertResult | PdfDocument | TextDocument> {
    return this.#swap(handlePath(handle), params, options)
  }

  #swap(path: string, params: SwapParams, options: CallOptions | undefined): Promise<ConvertResult | PdfDocument | TextDocument> {
    const format = params.format ?? 'markdown'
    const accept = format === 'pdf' ? 'application/pdf' : format === 'json' ? 'application/json' : 'text/markdown'
    const read: (res: Response) => Promise<ConvertResult | PdfDocument | TextDocument> = format === 'pdf' ? readPdf : format === 'json' ? readJson<ConvertResult> : readText
    return this.#send({ method: 'GET', path: `/api/v1/swap/${path}`, query: params, accept }, read, options)
  }

  #send<T>(request: Omit<TransportRequest, 'auth'>, read: (res: Response) => Promise<T>, options: CallOptions | undefined): Promise<T> {
    return send(this.#config, { ...request, auth: true }, read, options)
  }
}

/** The handle is part of the path, so it is validated before it is used. */
function handlePath(handle: string): string {
  const name = handle.replace(/^@/, '')
  if (!/^[A-Za-z0-9_]{1,15}$/.test(name)) throw new TwitterViewerError('INVALID_INPUT', `Invalid X handle "${handle}"`)
  return name
}

async function readJson<T>(res: Response): Promise<T> {
  return (await res.json()) as T
}

function headerNumber(res: Response, name: string): number | null {
  const value = res.headers.get(name)
  return value === null || Number.isNaN(Number(value)) ? null : Number(value)
}

function meta(res: Response): ResponseMeta {
  return {
    creditsCharged: headerNumber(res, 'x-credits-charged'),
    creditsRemaining: headerNumber(res, 'x-credits-remaining'),
    rateLimitRemaining: headerNumber(res, 'x-ratelimit-remaining'),
  }
}

async function readText(res: Response): Promise<TextDocument> {
  return { ...meta(res), content: await res.text(), postsReturned: headerNumber(res, 'x-posts-returned') }
}

async function readPdf(res: Response): Promise<PdfDocument> {
  return { ...meta(res), data: new Uint8Array(await res.arrayBuffer()), filename: dispositionFilename(res.headers.get('content-disposition')) }
}

/** `filename*=UTF-8''…` (RFC 5987) carries the title in its own script; `filename="…"` is the ASCII fallback. */
function dispositionFilename(header: string | null): string | null {
  const encoded = /filename\*\s*=\s*UTF-8''([^;\s]+)/i.exec(header ?? '')?.[1]
  if (encoded) {
    try {
      return decodeURIComponent(encoded)
    } catch {
      // Malformed percent-encoding: use the fallback name
    }
  }
  return /filename\s*=\s*"([^"]+)"/i.exec(header ?? '')?.[1] ?? null
}
