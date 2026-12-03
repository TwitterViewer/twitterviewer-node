import { describe, expect, it } from 'vitest'
import { TwitterViewer } from '../src/index.js'

/**
 * Runs against a real server. Skipped unless both variables are set. It spends credits.
 * TWITTERVIEWER_BASE_URL=http://localhost:3400 TWITTERVIEWER_API_KEY=tv_live_... bun run test
 */
const { TWITTERVIEWER_BASE_URL: baseUrl, TWITTERVIEWER_API_KEY: apiKey } = process.env
const POST = 'https://x.com/jack/status/20'

describe.skipIf(!baseUrl || !apiKey)('integration', { timeout: 60_000 }, () => {
  const client = new TwitterViewer({ baseUrl, apiKey })

  it('reads the balance', async () => {
    const balance = await client.credits()
    expect(balance.total).toBeGreaterThan(0)
  })

  it('converts a post as JSON, by POST and by query', async () => {
    const result = await client.convert({ url: POST, scope: 'post' })
    expect(result.posts[0]?.id).toBe('20')
    const again = await client.convertByQuery({ url: POST, scope: 'post' })
    expect(again.credits.charged).toBe(0)
  })

  it('converts to text and through the swapped address', async () => {
    const doc = await client.convertText({ url: POST, scope: 'post' })
    expect(doc.content.length).toBeGreaterThan(0)
    expect(doc.postsReturned).toBeGreaterThan(0)
    const swapped = await client.swapPost('jack', '20', { scope: 'post' })
    expect(swapped.content.length).toBeGreaterThan(0)
  })

  it('reads replies', async () => {
    const replies = await client.replies({ url: POST, max: 1 })
    expect(replies.postsReturned).toBe(replies.replies.length)
  })

  it('reports a bad key', async () => {
    const bad = new TwitterViewer({ baseUrl, apiKey: `tv_live_${'x'.repeat(32)}` })
    await expect(bad.credits()).rejects.toMatchObject({ status: 401, code: 'UNAUTHORIZED' })
  })
})
