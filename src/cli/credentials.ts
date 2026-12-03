import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_BASE_URL } from '../client.js'

export { DEFAULT_BASE_URL }
export const KEY_PATTERN = /^tv_live_[A-Za-z0-9]{32}$/

export interface StoredCredentials {
  apiKey: string
  /** The site the key was saved for; used when no base URL is given */
  baseUrl: string
}

/** Credentials directory: TWITTERVIEWER_CONFIG_DIR > $XDG_CONFIG_HOME/twitterviewer > ~/.config/twitterviewer. */
export function configDir(env: Record<string, string | undefined>): string {
  if (env.TWITTERVIEWER_CONFIG_DIR) return env.TWITTERVIEWER_CONFIG_DIR
  return join(env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'twitterviewer')
}

export const credentialsPath = (dir: string) => join(dir, 'credentials.json')

export function readCredentials(dir: string): StoredCredentials | null {
  const file = credentialsPath(dir)
  if (!existsSync(file)) return null
  try {
    const data = JSON.parse(readFileSync(file, 'utf8')) as Partial<StoredCredentials>
    if (typeof data.apiKey !== 'string' || !KEY_PATTERN.test(data.apiKey)) return null
    return { apiKey: data.apiKey, baseUrl: typeof data.baseUrl === 'string' ? data.baseUrl : DEFAULT_BASE_URL }
  } catch {
    return null
  }
}

/** Directory 700, file 600; written to a temporary file and renamed, so a failure leaves no partial file. */
export function writeCredentials(dir: string, creds: StoredCredentials): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const file = credentialsPath(dir)
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, `${JSON.stringify(creds, null, 2)}\n`, { mode: 0o600 })
  chmodSync(tmp, 0o600)
  renameSync(tmp, file)
}

/** Deletes the credentials; returns whether they existed. */
export function deleteCredentials(dir: string): boolean {
  const file = credentialsPath(dir)
  if (!existsSync(file)) return false
  rmSync(file, { force: true })
  return true
}
