import type { TwitterViewerError } from '../errors.js'

export const EXIT = { ok: 0, error: 1, usage: 2, auth: 3 } as const

export class CliError extends Error {
  constructor(
    message: string,
    readonly exitCode: number = EXIT.error,
    readonly info: { hint?: string } = {},
  ) {
    super(message)
    this.name = 'CliError'
  }
}

export function normalizeBaseUrl(raw: string): string {
  const url = raw.trim().replace(/\/+$/, '')
  if (!URL.canParse(url) || !/^https?:$/.test(new URL(url).protocol)) throw new CliError(`Invalid base URL: ${raw}`, EXIT.usage)
  return url
}

export const pricingUrl = (baseUrl: string) => `${baseUrl}/pricing`
export const keysUrl = (baseUrl: string) => `${baseUrl}/account/api`

/** SDK error to exit code and hint: 401 and 402 exit with 3 (sign-in, Plus or credits needed), everything else with 1. */
export function fromApiError(err: TwitterViewerError, baseUrl: string): CliError {
  const { message, status, retryAfterSec } = err
  if (status === 401) {
    return new CliError(message, EXIT.auth, { hint: `Run "twitterviewer login", or set TWITTERVIEWER_API_KEY. Keys: ${keysUrl(baseUrl)}` })
  }
  if (status === 402) {
    const reason = err.details?.reason
    const hint =
      reason === 'PLUS_REQUIRED'
        ? `The CLI needs Plus. Subscribe: ${pricingUrl(baseUrl)}`
        : reason === 'API_KEY_LIMIT'
          ? `Manage keys: ${keysUrl(baseUrl)}`
          : `Get more credits: ${pricingUrl(baseUrl)}`
    return new CliError(message, EXIT.auth, { hint })
  }
  if (status === 429 && retryAfterSec) return new CliError(`${message}. Try again in ${retryAfterSec}s.`, EXIT.error)
  return new CliError(message, EXIT.error)
}
