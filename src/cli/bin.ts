#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { hostname } from 'node:os'
import { VERSION } from '../version.js'
import { run } from './cli.js'

function openBrowser(url: string): void {
  const [cmd, args] = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', url]] : ['xdg-open', [url]]
  const child = spawn(cmd!, args as string[], { stdio: 'ignore', detached: true })
  child.on('error', () => {})
  child.unref()
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks).toString('utf8')
}

// A pipe closed early (| head) is not an error
process.stdout.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code !== 'EPIPE') throw err
})

process.exitCode = await run(process.argv.slice(2), {
  env: process.env,
  version: VERSION,
  fetch,
  stdout: process.stdout,
  stderr: process.stderr,
  readStdin,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  openBrowser,
  hostname,
})
