/** Error codes defined by the API (the ErrorCode schema of openapi.json). */
export const API_ERROR_CODES = [
  'INVALID_INPUT',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_FOUND',
  'PROTECTED',
  'SUSPENDED',
  'CONFLICT',
  'LIMIT_REACHED',
  'RATE_LIMITED',
  'UPSTREAM',
  'UNSUPPORTED',
  'INTERNAL',
  'TURNSTILE_FAILED',
  'HUMAN_CHECK_REQUIRED',
  'INVALID_OR_EXPIRED_TOKEN',
  'EMAIL_SEND_FAILED',
  'EMAIL_NOT_CONFIGURED',
  'EMAIL_BLOCKED',
  'SERVICE_UNAVAILABLE',
] as const

export type ApiErrorCode = (typeof API_ERROR_CODES)[number]

/**
 * Codes produced by this library:
 * `NETWORK` the request or response failed in transit, `TIMEOUT` no complete response in time,
 * `HTTP_ERROR` an error status without an API error body (for example from a gateway),
 * `INVALID_RESPONSE` a successful status with a body that could not be read.
 */
export type ClientErrorCode = 'NETWORK' | 'TIMEOUT' | 'HTTP_ERROR' | 'INVALID_RESPONSE'

export type ErrorCode = ApiErrorCode | ClientErrorCode

export interface TwitterViewerErrorOptions {
  status?: number
  retryAfterSec?: number
  details?: Record<string, unknown>
  cause?: unknown
}

export class TwitterViewerError extends Error {
  readonly code: ErrorCode
  /** HTTP status; undefined when no response was received */
  readonly status: number | undefined
  /** Seconds the server asks to wait */
  readonly retryAfterSec: number | undefined
  /** Extra data, for example `details.reason` on `LIMIT_REACHED` */
  readonly details: Record<string, unknown> | undefined

  constructor(code: ErrorCode, message: string, options: TwitterViewerErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause })
    this.name = 'TwitterViewerError'
    this.code = code
    this.status = options.status
    this.retryAfterSec = options.retryAfterSec
    this.details = options.details
  }
}
