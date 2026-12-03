import { TwitterViewer, type TwitterViewerOptions } from '../src/index.js'

export const KEY = `tv_live_${'a'.repeat(32)}`
export const BASE = 'http://localhost:3400'

export interface Call {
  url: URL
  method: string
  headers: Record<string, string>
  body: unknown
  signal: AbortSignal
}

export function mockClient(handler: (call: Call, index: number) => Response | Promise<Response>, options: TwitterViewerOptions = {}) {
  const calls: Call[] = []
  const fetch = (async (url: string, init: RequestInit) => {
    const call: Call = {
      url: new URL(url),
      method: init.method!,
      headers: init.headers as Record<string, string>,
      body: init.body ? JSON.parse(String(init.body)) : undefined,
      signal: init.signal!,
    }
    calls.push(call)
    return handler(call, calls.length - 1)
  }) as typeof globalThis.fetch
  return { client: new TwitterViewer({ apiKey: KEY, baseUrl: BASE, fetch, ...options }), calls }
}

export const json = (body: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(body), { ...init, headers: { 'content-type': 'application/json', ...(init.headers as Record<string, string>) } })

export const apiError = (status: number, code: string, message: string, extra: { retryAfterSec?: number; details?: Record<string, unknown> } = {}) => json({ error: { code, message, ...extra } }, { status })
