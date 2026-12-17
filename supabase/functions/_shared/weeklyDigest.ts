/**
 * The SaaSRow weekly digest, built on @profullstack/weekly-digest: top 10
 * listings of the week, the recipient's own listings with status, numbers and
 * an upgrade CTA, the network promo block, and one-click unsubscribe.
 *
 * Pure builders (vitest covers them); weekly-digest/index.ts decides who is
 * due and sends. Prices come from tierPrices.ts, the same table the checkout
 * charges from, so the email can never quote a price the site does not sell.
 */
import { rankListings, renderDigest, unsubscribeHeaders } from 'npm:@profullstack/weekly-digest@^0.1.0'
import { TIER_PRICES } from './tierPrices.ts'

export const SITE_NAME = 'SaaSRow'
export const FROM = 'SaaSRow <noreply@saasrow.com>'
export const REPLY_TO = 'support@saasrow.com'
export const OWNED_MAX = 10

export interface SignalRow {
  id: string
  title: string
  url: string
  description?: string | null
  category?: string | null
  logo?: string | null
  tier?: string | null
  views?: number | string | null
  clicks?: number | string | null
  votes?: number | string | null
  comments?: number | string | null
  is_new?: boolean | null
}

export interface TopEntry {
  rank: number
  id: string
  title: string
  tagline: string
  category: string | null
  logo: string | null
  isNew: boolean
  score: number
}

export interface OwnedRow {
  id: string
  title: string
  status: string
  tier?: string | null
  management_token?: string | null
  badge_verified_at?: string | null
  badge_exempt?: boolean | null
  badge_grace_until?: string | null
  views?: number | string | null
  clicks?: number | string | null
  votes?: number | string | null
}

/** Keep a frozen issue list, but let a previously empty issue pick up late signals. */
export function resolveIssueTop(existing: TopEntry[], refreshed: TopEntry[]): TopEntry[] {
  return existing.length ? existing : refreshed
}

const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0)
const base = (siteUrl: string) => siteUrl.replace(/\/+$/, '')
const dollars = (cents: number) => `$${cents % 100 === 0 ? cents / 100 : (cents / 100).toFixed(2)}`
const day = (iso: string) =>
  new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })

/**
 * Logos are object names in the public `software-logos` bucket (or, for older
 * rows, full URLs). Email clients render PNG/JPEG/GIF/WebP; favicons (.ico) and
 * SVG are dropped rather than shown broken.
 */
export function logoUrl(logo: string | null | undefined, storageBase?: string): string | null {
  const v = String(logo ?? '').trim()
  if (!v) return null
  if (!/\.(png|jpe?g|gif|webp)(\?.*)?$/i.test(v)) return null
  if (/^https:\/\//i.test(v)) return v
  if (/^[\w.-]+$/.test(v) && storageBase) return `${storageBase.replace(/\/+$/, '')}/storage/v1/object/public/software-logos/${v}`
  return null
}

/** The week's top 10, frozen into the issue row so every recipient gets the same list. */
export function rankTop(rows: SignalRow[], limit = 10, storageBase?: string): TopEntry[] {
  return rankListings(
    rows.map((r) => ({
      id: r.id,
      title: r.title,
      views: n(r.views),
      clicks: n(r.clicks),
      votes: n(r.votes),
      comments: n(r.comments),
      isNew: Boolean(r.is_new),
      description: r.description,
      category: r.category,
      logo: r.logo,
    })),
    { limit },
  ).map((r) => ({
    rank: r.rank,
    id: String(r.id),
    title: String(r.title ?? ''),
    tagline: String(r.description ?? '').replace(/\s+/g, ' ').trim().slice(0, 160),
    category: (r.category as string) ?? null,
    logo: logoUrl(r.logo as string | null, storageBase),
    isNew: Boolean(r.isNew),
    score: r.score,
  }))
}

/** "Featured is $2 once · Premium from $5/month", read from the checkout's price table. */
export function upgradeNote(): string {
  const f = TIER_PRICES.featured?.once
  const p = TIER_PRICES.premium?.month
  const parts: string[] = []
  if (f) parts.push(`Featured is ${dollars(f)} once`)
  if (p) parts.push(`Premium from ${dollars(p)}/month`)
  return parts.join(', ')
}

/** Status line, tone, note and CTA for one owned listing. */
export function ownedEntry(row: OwnedRow, siteUrl: string, now = new Date()) {
  const b = base(siteUrl)
  const manage = row.management_token ? `${b}/manage/${encodeURIComponent(row.management_token)}` : `${b}/software/${row.id}`
  const featured = `${b}/featured`
  const paid = row.tier === 'featured' || row.tier === 'premium'
  const needsBadge =
    !paid && !row.badge_exempt && !row.badge_verified_at && row.badge_grace_until && new Date(row.badge_grace_until) > now
  let statusLabel = 'Live'
  let statusTone: 'live' | 'hidden' | 'review' | 'off' = 'live'
  let note: string | undefined
  let cta: { label: string; url: string } | undefined

  switch (row.status) {
    case 'pending':
      statusLabel = 'In review'
      statusTone = 'review'
      break
    case 'unverified':
      statusLabel = 'Not accepted yet: no SaaSRow badge on your site'
      statusTone = 'hidden'
      note = `Add the badge to get reviewed, or skip it: ${upgradeNote()}.`
      cta = { label: 'Add the badge', url: manage }
      break
    case 'badge_required':
      statusLabel = 'Hidden until the SaaSRow badge is on your site'
      statusTone = 'hidden'
      note = `Add the badge to go live, or skip it: ${upgradeNote()}.`
      cta = { label: 'Add the badge', url: manage }
      break
    case 'adult':
      statusLabel = 'Live (18+)'
      break
    default:
      statusLabel = row.tier === 'premium' ? 'Live, Premium' : row.tier === 'featured' ? 'Live, Featured' : 'Live'
  }
  if (row.status === 'approved' || row.status === 'adult') {
    if (needsBadge) {
      note = `Add the SaaSRow badge by ${day(row.badge_grace_until as string)} to stay listed.`
      cta = { label: 'Add the badge', url: manage }
    } else if (!paid) {
      cta = { label: 'Get Featured', url: featured }
    }
  }
  return {
    title: row.title,
    url: manage,
    statusLabel,
    statusTone,
    views: n(row.views),
    clicks: n(row.clicks),
    votes: n(row.votes),
    note,
    cta,
  }
}

export interface DigestMessageInput {
  siteUrl: string
  to: string
  token: string
  top: TopEntry[]
  owned: OwnedRow[]
  promo?: { text?: string; html?: string } | null
  dateLabel: string
  now?: Date
}

/** One Resend message (from, to, subject, text, html, headers). */
export function buildDigestMessage(input: DigestMessageInput) {
  const b = base(input.siteUrl)
  const t = encodeURIComponent(input.token)
  const unsubscribe = `${b}/api/digest/unsubscribe?t=${t}`
  const preferences = `${b}/digest?t=${t}`
  const sorted = [...input.owned].sort((x, y) => n(y.views) - n(x.views))
  const shown = sorted.slice(0, OWNED_MAX)
  const owned = shown.map((r) => ownedEntry(r, b, input.now))
  const anyUnpaid = shown.some((r) => r.tier !== 'premium')
  const intro =
    sorted.length > OWNED_MAX
      ? `You have ${sorted.length} listings on SaaSRow; your ${OWNED_MAX} busiest are below.`
      : undefined

  const { subject, text, html } = renderDigest({
    site: { name: SITE_NAME, url: b, accent: '#0f766e' },
    issue: { dateLabel: input.dateLabel },
    top: input.top.map((l) => ({ ...l, url: `${b}/software/${l.id}`, logo: l.logo ?? undefined, category: l.category ?? undefined })),
    owned,
    upgrade: owned.length && anyUnpaid ? { label: 'Listing plans', url: `${b}/featured`, note: upgradeNote() } : undefined,
    promo: input.promo ?? undefined,
    links: { unsubscribe, preferences, browse: `${b}/explore` },
    intro,
    reason: 'You get the SaaSRow weekly digest because you have an account or a listing on SaaSRow.',
  })

  return {
    from: FROM,
    reply_to: REPLY_TO,
    to: input.to,
    subject,
    text,
    html,
    headers: unsubscribeHeaders({ url: unsubscribe }),
  }
}
