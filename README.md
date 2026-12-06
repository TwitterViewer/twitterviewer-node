# twitterviewer

TypeScript SDK and command line client for the [TwitterViewer](https://twitterviewer.ai) API: read public X (Twitter) posts, threads, Articles, profiles and replies as JSON, Markdown, text or PDF. All access is read-only. Independent service, not the official X API and not affiliated with X.

**Just want to read X in a browser?** [TwitterViewer.app](https://twitterviewer.app) is the TwitterViewer web app: paste a post link or @username to read public X posts, threads, replies and profiles, no X account needed. [twitterviewer.ai](https://twitterviewer.ai) is the developer API that this package calls.

One package, two uses: `import { TwitterViewer } from 'twitterviewer'` is the SDK, `npx twitterviewer` is the CLI. Requires Node.js 20 or newer. No runtime dependencies.

## Install

```bash
npm install twitterviewer
```

## Quickstart

The API and the CLI need a [Plus](https://twitterviewer.ai/pricing) subscription. Create an API key at <https://twitterviewer.ai/account/api> and set `TWITTERVIEWER_API_KEY`.

```ts
import { TwitterViewer } from 'twitterviewer'

const client = new TwitterViewer()
const result = await client.convert({ url: 'https://x.com/jack/status/20' })

console.log(result.markdown)
console.log(result.postsReturned, result.credits.remaining)
```

## Configuration

```ts
const client = new TwitterViewer({
  apiKey: 'tv_live_...', // default: TWITTERVIEWER_API_KEY
  baseUrl: 'https://twitterviewer.ai', // default: TWITTERVIEWER_BASE_URL, then this
  timeout: 30_000, // milliseconds per attempt; default 90000
  maxRetries: 2, // default 2; 0 turns retries off
})
```

`headers` adds request headers and `fetch` replaces the global `fetch`. Every method takes a last argument `{ signal, timeout }` for that call only.

## Methods

| Method | Operation | Returns |
| --- | --- | --- |
| `convert(params)` | `POST /api/v1/convert` | `ConvertResult` |
| `convertByQuery(params)` | `GET /api/v1/convert` | `ConvertResult` |
| `convertText(params)` | `POST /api/v1/convert` | `TextDocument` |
| `convertPdf(params)` | `POST /api/v1/convert` | `PdfDocument` |
| `replies(params)` | `GET /api/v1/replies` | `RepliesResult` |
| `credits()` | `GET /api/v1/credits` | `CreditBalance` |
| `swapPost(handle, id, params?)` | `GET /api/v1/swap/{handle}/status/{id}` | `TextDocument`, or by `format` |
| `swapProfile(handle, params?)` | `GET /api/v1/swap/{handle}` | `TextDocument`, or by `format` |

### convert

Structured posts plus the rendered document. `url` is a post or profile link on x.com or twitter.com, or an @handle.

```ts
const thread = await client.convert({ url: 'https://x.com/jack/status/20' }) // scope: 'thread' (default)
const one = await client.convert({ url: 'https://x.com/jack/status/20', scope: 'post', stats: 'off' })
const talk = await client.convert({ url: 'https://x.com/jack/status/20', scope: 'conversation' })
console.log(talk.replies.length)

const profile = await client.convert({ url: '@NASA', max: 50, replies: false, reposts: false })
for (const post of profile.posts) console.log(post.createdAt, post.likeCount, post.text)
```

`format: 'obsidian'` renders the `markdown` field with YAML frontmatter.

### convertByQuery

The same conversion sent as a GET request.

```ts
const result = await client.convertByQuery({ url: '@NASA', max: 10 })
```

### convertText

The document itself: `markdown` (default), `obsidian` or `text`.

```ts
const doc = await client.convertText({ url: 'https://x.com/jack/status/20', format: 'obsidian' })
console.log(doc.content, doc.postsReturned, doc.creditsCharged, doc.creditsRemaining)
```

### convertPdf

A PDF rendered on the server.

```ts
import { writeFile } from 'node:fs/promises'

const pdf = await client.convertPdf({ url: 'https://x.com/jack/status/20', paper: 'letter' })
await writeFile(pdf.filename ?? 'post.pdf', pdf.data)
```

### replies

```ts
const result = await client.replies({ url: 'https://x.com/jack/status/20', max: 50 })
for (const reply of result.replies) console.log(reply.author.handle, reply.text)
```

### credits

Costs no credits.

```ts
const balance = await client.credits()
console.log(balance.total, balance.plan.remaining, balance.purchased.remaining, balance.unlimited)
```

### swapPost and swapProfile

The address-style endpoints: the same conversion as `convert`, addressed by handle and post id. Markdown by default; `format: 'json'` returns a `ConvertResult` and `format: 'pdf'` a `PdfDocument`.

```ts
const markdown = await client.swapPost('jack', '20', { scope: 'post' })
const json = await client.swapPost('jack', '20', { format: 'json' })
const recent = await client.swapProfile('NASA', { max: 10 })
```

## Errors

Every failure is a `TwitterViewerError`. Branch on `code` and `details.reason`, not on `message`. An aborted call rejects with the abort reason instead.

```ts
import { TwitterViewer, TwitterViewerError } from 'twitterviewer'

try {
  await new TwitterViewer().convert({ url: 'https://x.com/jack/status/20' })
} catch (error) {
  if (!(error instanceof TwitterViewerError)) throw error
  console.error(error.status, error.code, error.message, error.retryAfterSec, error.details)
}
```

| Status | `code` | Meaning |
| --- | --- | --- |
| 400 | `INVALID_INPUT` | A parameter is missing or invalid, or the link is not an X post or profile |
| 401 | `UNAUTHORIZED` | No API key, or the key is malformed, unknown or deleted |
| 402 | `LIMIT_REACHED` | `details.reason` is `PLUS_REQUIRED` (the account has no Plus plan) or `INSUFFICIENT_CREDITS` (with `details.required`, `details.balance`) |
| 403 | `PROTECTED` | The X account is protected |
| 404 | `NOT_FOUND` | The post, account or address does not exist |
| 410 | `SUSPENDED` | The X account is suspended |
| 429 | `RATE_LIMITED` | Wait `retryAfterSec` seconds |
| 500 | `INTERNAL` | Unexpected server error |
| 501 | `UNSUPPORTED` | No data source can serve this kind of request right now |
| 502 | `UPSTREAM` | The X data source or PDF rendering failed |
| 503 | `SERVICE_UNAVAILABLE` | A part of the service is unavailable |

Codes produced by the library: `NETWORK`, `TIMEOUT`, `HTTP_ERROR` (an error status without an API error body) and `INVALID_RESPONSE`. The full list of API codes is exported as `API_ERROR_CODES`.

## Retries

Up to `maxRetries` (default 2) extra attempts, with the same rules for every method:

- **Retried**: a failed connection, a timeout, a connection dropped after the request was sent, a gateway error page, 429 and 5xx (including 503 with `details.reason` = `IN_PROGRESS`, which means the same request is still running).
- **Wait**: `retryAfterSec` when present, otherwise exponential backoff with jitter (about 0.5 s, 1 s, 2 s, at most 8 s). A `retryAfterSec` above 120 is not slept through; the error is thrown.
- **Not retried**: 402, other 4xx and 501 (`UNSUPPORTED`).

Retrying is safe: within 10 minutes the server answers a repeated request with the first result and does not charge again. Every authenticated request counts towards the rate limit, including failed ones.

## Credits and rate limits

- 1 credit = 1 post returned. A quoted post counts as one more post. Author profile data is free.
- A repeated request by the same account within 10 minutes returns the first result and is not charged again. Same request means: a conversion (the swap methods included), the same link (case-insensitive) with the same `scope`, `max`, `replies` and `reposts`, where changing `format` or `stats` does not matter and PDF is tracked separately; `replies`, the same post and `max`.
- If that result was partial (limited by the balance, or a free website preview of a conversion) and the account now has credits, the request is treated as new and charged.
- An identical request sent while the first is still running waits for it and gets its result without a second charge. If it is still running after a minute, the answer is 503 with `retryAfterSec` and `details.reason` = `IN_PROGRESS`.
- Errors and empty results are free.
- With a zero balance, billable calls fail with 402 before anything is fetched (a repeat within the 10 minutes still returns the earlier result).
- `replies` returns only as many posts as the balance covers. A post or thread conversion that costs more than the balance fails with 402 and nothing is charged. A profile conversion requests at most as many posts as the balance, and still fails with 402 if quoted posts push the cost above it.
- Plus adds 3,000 credits a month.
- Rate limits are counted per account over all keys and MCP: 30 requests a minute.

## CLI

```bash
npx twitterviewer login
npx twitterviewer https://x.com/jack/status/20
```

Install it globally with `npm install -g twitterviewer` to type `twitterviewer` directly.

### Sign in

Signing in needs a Plus account, in the browser as well as with an existing key.

```bash
twitterviewer login            # opens your browser, confirm the code shown in the terminal
twitterviewer login --no-open  # only print the link
twitterviewer login --key tv_live_...        # save an existing API key
echo "$KEY" | twitterviewer login --key-stdin
```

The key is saved to `~/.config/twitterviewer/credentials.json` (mode 600). `XDG_CONFIG_HOME` and `TWITTERVIEWER_CONFIG_DIR` change the location. Set `TWITTERVIEWER_API_KEY` to use a key without saving it; it takes priority over the saved one. Create and delete keys at <https://twitterviewer.ai/account/api>.

```bash
twitterviewer credits          # remaining credits
twitterviewer logout           # remove the saved key
```

### Convert

```bash
twitterviewer https://x.com/jack/status/20               # thread (default), Markdown on stdout
twitterviewer https://x.com/jack/status/20 --scope post  # only that post
twitterviewer https://x.com/jack/status/20 --scope conversation
twitterviewer https://x.com/user/status/123 -o post.md     # an Article post, saved to a file
twitterviewer @jack --max 50 --replies --reposts         # a profile's recent posts
twitterviewer profile jack --format obsidian -o jack.md
twitterviewer <link> --format pdf -o thread.pdf          # server-side PDF
```

Markdown goes to stdout and the status line goes to stderr, so pipes stay clean:

```
$ twitterviewer https://x.com/jack/status/20 > post.md
1 post · 1 credit · 49 left
```

| Option | Values | Default |
| --- | --- | --- |
| `--scope` | `thread`, `post`, `conversation` | `thread` |
| `--format` | `md`, `obsidian`, `json`, `text`, `pdf` | `md` |
| `--stats` | `all`, `root`, `off` | `all` |
| `-o`, `--output` | file path (required for `pdf`) | stdout |
| `--max` | 1 to 200, profiles only | 20 |
| `--replies`, `--reposts` | profiles only | off |
| `--paper` | `a4`, `letter` (PDF) | `a4` |
| `-q`, `--quiet` | no status line | |
| `--base-url` | API host, or `TWITTERVIEWER_BASE_URL` | `https://twitterviewer.ai` |

Requests are retried the same way as in the SDK (up to 2 extra attempts), so a rate limited command may wait before it finishes.

### Exit codes

| Code | Meaning |
| --- | --- |
| 0 | success |
| 1 | error (network, not found, rate limit, upstream) |
| 2 | bad arguments |
| 3 | not signed in, invalid key, no Plus plan, or not enough credits |

## Development

```bash
bun install
bun run typecheck
bun run test
bun run build
```

`openapi.json` is a copy of the API specification; the tests check the SDK against it. Integration tests are skipped unless both `TWITTERVIEWER_BASE_URL` and `TWITTERVIEWER_API_KEY` are set, and they spend credits.

## License

[MIT](LICENSE)
