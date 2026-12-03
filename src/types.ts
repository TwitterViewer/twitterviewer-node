/**
 * Types of the TwitterViewer API, following openapi.json.
 * The API may add response fields at any time.
 */

export interface UserLite {
  id: string
  /** Username without @ */
  handle: string
  name: string
  avatarUrl: string | null
  verified: boolean
  verifiedType: 'blue' | 'business' | 'government' | null
  protected: boolean
}

export interface User extends UserLite {
  bannerUrl: string | null
  bio: string
  location: string | null
  website: string | null
  followers: number | null
  following: number | null
  postsCount: number | null
  likesCount: number | null
  mediaCount: number | null
  /** ISO 8601 */
  createdAt: string | null
  pinnedTweetIds: string[]
}

export interface VideoVariant {
  url: string
  contentType: 'video/mp4' | 'application/x-mpegURL'
  bitrate: number | null
  width: number | null
  height: number | null
}

export interface Media {
  id: string
  kind: 'photo' | 'video' | 'gif'
  /** Photo address; cover image for video and GIF */
  url: string
  width: number | null
  height: number | null
  altText: string | null
  durationMs: number | null
  variants: VideoVariant[]
}

export interface Article {
  id: string
  title: string
  /** Article body as Markdown; preview text when the body is not available */
  markdown: string
  coverUrl: string | null
  url: string
}

export interface PollOption {
  label: string
  votes: number | null
}

export interface Poll {
  options: PollOption[]
  totalVotes: number | null
  /** ISO 8601 */
  endsAt: string | null
  ended: boolean
}

export interface Card {
  url: string
  title: string | null
  description: string | null
  domain: string | null
  imageUrl: string | null
}

export interface ReplyTarget {
  tweetId: string
  handle: string
}

export interface Tweet {
  id: string
  url: string
  author: UserLite
  text: string
  lang: string | null
  /** ISO 8601 */
  createdAt: string
  replyCount: number | null
  repostCount: number | null
  likeCount: number | null
  quoteCount: number | null
  bookmarkCount: number | null
  viewCount: number | null
  media: Media[]
  quoted: Tweet | null
  repostedBy: UserLite | null
  inReplyTo: ReplyTarget | null
  conversationId: string | null
  pinned: boolean
  article?: Article | null
  poll?: Poll | null
  card?: Card | null
  communityNote?: string | null
  sensitive?: boolean
}

/** Credits charged by a call and credits left after it. */
export interface Billing {
  charged: number
  remaining: number
}

export interface ConvertResult {
  kind: 'post' | 'thread' | 'conversation' | 'profile'
  title: string
  sourceUrl: string
  /** Full profile when available, otherwise the short form */
  author: User | UserLite
  /** The document as Markdown, or Obsidian Markdown when `format` is `obsidian` */
  markdown: string
  /** The same content as plain text */
  text: string
  posts: Tweet[]
  /** Filled only for `scope: 'conversation'` */
  replies: Tweet[]
  /** Posts, replies and quoted posts in this result; the credit cost of a first request */
  postsReturned: number
  wordCount: number
  credits: Billing
}

export interface RepliesResult {
  sourceUrl: string
  replies: Tweet[]
  /** Length of `replies`. Quoted posts are not counted here but are charged */
  postsReturned: number
  credits: Billing
}

export interface CreditBalance {
  total: number
  unlimited: boolean
  plan: {
    remaining: number
    granted: number
    /** ISO 8601 */
    expiresAt: string | null
  }
  /** Credits that never expire, including the sign-up credits */
  purchased: { remaining: number }
}

export type Scope = 'thread' | 'post' | 'conversation'
export type TextFormat = 'markdown' | 'obsidian' | 'text'
export type Format = TextFormat | 'json' | 'pdf'
export type Stats = 'all' | 'root' | 'off'
export type Paper = 'a4' | 'letter'

/** Parameters shared by every conversion. */
export interface ConvertOptions {
  /** Post links only. Default `thread`. */
  scope?: Scope
  /** Engagement numbers in the rendered document. Default `all`. */
  stats?: Stats
  /** Profile links only: how many recent posts, 1 to 200. Default 20. */
  max?: number
  /** Profile links only: include the account's replies. Default false. */
  replies?: boolean
  /** Profile links only: include reposts. Default false. */
  reposts?: boolean
  /** Page size of a PDF. Default `a4`. */
  paper?: Paper
}

export interface ConvertTarget extends ConvertOptions {
  /** A link to an X post or profile (x.com or twitter.com), or an @handle. */
  url: string
}

/** Parameters of a conversion returned as JSON. */
export interface ConvertParams extends ConvertTarget {
  /** Which flavor the `markdown` field is rendered in. */
  format?: 'json' | 'markdown' | 'obsidian'
}

/** Parameters of a conversion returned as a plain document. */
export interface ConvertTextParams extends ConvertTarget {
  /** Default `markdown`. */
  format?: TextFormat
}

/** Parameters of a conversion returned as a PDF. */
export type ConvertPdfParams = ConvertTarget

export interface SwapParams extends ConvertOptions {
  /** Default `markdown`. */
  format?: Format
  /** `off` is the same as `scope: 'post'` (ignored when `scope` is given). */
  thread?: 'off'
}

export interface RepliesParams {
  /** A link to an X post. */
  url: string
  /** 1 to 100. Default 20. */
  max?: number
}

/** Values of the response headers. `null` when the header is absent. */
export interface ResponseMeta {
  creditsCharged: number | null
  creditsRemaining: number | null
  /** Requests left in the current minute; absent for accounts without a limit */
  rateLimitRemaining: number | null
}

export interface TextDocument extends ResponseMeta {
  content: string
  /** Posts in the document, quoted posts included */
  postsReturned: number | null
}

export interface PdfDocument extends ResponseMeta {
  data: Uint8Array
  /** File name suggested by the server, in the title's own script when it sends one */
  filename: string | null
}
