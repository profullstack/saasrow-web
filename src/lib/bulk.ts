import 'server-only'
import { randomUUID } from 'node:crypto'
import {
  createBulkSubmit,
  createDefaultAi,
  LimitError,
  memoryStore,
  parseList,
  pgStore,
  type BulkSubmit,
  type ListingRecord,
  type SiteAdapter,
  type Store,
  type Who,
} from '@profullstack/bulk-submit'
import { getSupabaseAdmin } from './supabaseAdmin'
import { validateListingInput, type ListingFields } from './listingInput'
import { ADULT_CATEGORY } from './adultShared'
import { siteUrl } from './structuredData'
import { assertPublic } from './safeFetch'
import { authenticate } from './apiAuth'
import { validateAdminToken } from './adminAuth'
import { MEMBER_HEADER, readMemberCookie } from './memberSession'
import { BULK_CATEGORIES, BULK_LIMITS, INDEXNOW_KEY } from './bulkShared'
import { siteBadgeHtml, siteHost } from './badgeShared'

// Bulk submit: paste many domains, each is validated, scanned, described,
// screenshotted and published with no human review (@profullstack/bulk-submit).
// The engine and its worker run in this process; the queue lives in Postgres
// (schema bulk_submit, migration 20261202120000) and listings are ordinary
// software_submissions rows written through the service-role client.
//
// The guided flow (one site: Website, Screenshot, Review, Badge, Live, on
// /submit) is the same engine with `review: true`: the listing waits for its
// submitter before publish, and the Badge step is the site's own badge
// (src/lib/badge.ts). Like any free listing, a guided one is public only
// while its site carries the badge.

export { BULK_CATEGORIES, BULK_LIMITS, INDEXNOW_KEY }

/**
 * c0mpute's budget per AI call before the paid fallback (Anthropic) is tried.
 * Measured 2026-12-02: the 4B c0mpute models answer the listing prompt in
 * about 60 s, so the package's 15 s default (meant for a person waiting on a
 * reply) sent every call to the fallback. Nobody waits on one domain of a
 * bulk queue, so c0mpute gets two minutes. BULK_SUBMIT_C0MPUTE_TIMEOUT_MS overrides.
 */
export const BULK_C0MPUTE_TIMEOUT_MS = 120_000

const LOGO_MAX_BYTES = 512 * 1024
const SCREENSHOT_BUCKET = 'submission-screenshots'
const IMAGE_BUCKET = 'software-images'
const LOGO_BUCKET = 'software-logos'
const env = (name: string) => process.env[name]

// ---------------------------------------------------------------------------
// Pure helpers

/** Every way an origin may already be stored in software_submissions.url. */
export function urlVariants(origin: string): string[] {
  let host: string
  try {
    host = new URL(origin).hostname.toLowerCase()
  } catch {
    return []
  }
  const bare = host.replace(/^www\./, '')
  const hosts = [bare, `www.${bare}`]
  const out: string[] = []
  for (const scheme of ['https', 'http']) {
    for (const h of hosts) out.push(`${scheme}://${h}`, `${scheme}://${h}/`)
  }
  return out
}

/** The URL a bulk listing is stored under: the final origin, no trailing slash. */
export function listingUrlFor(record: Pick<ListingRecord, 'url' | 'origin'>): string {
  try {
    return new URL(record.url || record.origin).origin
  } catch {
    return record.origin.replace(/\/+$/, '')
  }
}

/** The storage path inside `bucket` for one of its public URLs, or null. */
export function storagePathFromUrl(url: string | null | undefined, bucket: string): string | null {
  if (!url) return null
  const marker = `/storage/v1/object/public/${bucket}/`
  const at = url.indexOf(marker)
  return at === -1 ? null : decodeURIComponent(url.slice(at + marker.length))
}

const MIME_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/x-icon': 'ico',
  'image/vnd.microsoft.icon': 'ico',
}

/** What a logo's bytes really are (the Content-Type is often wrong). Only what the bucket accepts. */
export function sniffImage(bytes: Uint8Array): { ext: string; mime: string } | null {
  const b = bytes
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { ext: 'png', mime: 'image/png' }
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { ext: 'jpg', mime: 'image/jpeg' }
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) {
    return { ext: 'webp', mime: 'image/webp' }
  }
  if (b.length >= 4 && b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0) return { ext: 'ico', mime: 'image/x-icon' }
  return null
}

/**
 * The software_submissions fields for a record, through the same validation
 * the API and the website use. Adult sites (the scan flagged them; the site
 * allows the category) go in Adult, which the database turns into status
 * 'adult': members only.
 */
export function listingFieldsFromRecord(record: ListingRecord): ListingFields {
  const adult = record.adult || (record.flags ?? []).includes('adult')
  const category = adult
    ? ADULT_CATEGORY
    : (BULK_CATEGORIES as readonly string[]).includes(record.category)
      ? record.category
      : 'Software'
  const name = (record.name || record.title || record.host || listingUrlFor(record)).trim().slice(0, 120)
  const description = (record.longDescription || record.shortDescription || '').trim().slice(0, 2000)
  const result = validateListingInput({
    name,
    website: listingUrlFor(record),
    description: description || `${name}.`,
    category,
    tags: (record.tags ?? []).slice(0, 10),
  })
  if (!result.ok) throw new Error(`bulk listing for ${record.origin} is invalid: ${result.errors.join('; ')}`)
  return result.value as ListingFields
}

// ---------------------------------------------------------------------------
// The adapter

/** The slice of supabase-js the adapter uses; loose so tests can pass a fake. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any

export interface AdapterDeps {
  db: Db
  site?: string
  /** GET an image; null when it is not a usable logo. */
  fetchImage?: (url: string) => Promise<Uint8Array | null>
  now?: () => number
  log?: (message: string) => void
  /**
   * Record a badge the guided flow found, the way every other badge is
   * recorded. Default: checkBadge() in src/lib/badge.ts, which reads the site
   * with the site's own rule (a link to the listing's page or the by-domain
   * badge) and sets badge_verified_at.
   */
  verifyBadge?: (row: { id: string; url: string }) => Promise<unknown>
  /**
   * Whether a batch came from the guided flow (submitted with `review: true`).
   * Those are ordinary free listings and follow the free tier's badge rule;
   * pasted lists are published exempt, like a staff import. Default: never.
   */
  isGuided?: (batchId: string) => Promise<boolean>
}

/** isGuided() over the engine's queue: the batch's meta says whether it was submitted for review. */
export function guidedBatches(store: Pick<Store, 'getBatch'>): (batchId: string) => Promise<boolean> {
  return async (batchId) => {
    const batch = (await store.getBatch(batchId)) as { meta?: { review?: boolean } } | null
    return Boolean(batch?.meta?.review)
  }
}

/**
 * The snippet the guided flow's Badge step hands out: the by-domain badge
 * (/for?site=<domain>), which exists before the listing does and is the same
 * line the manage page gives. Without a record, a plain link to the site.
 */
export function guidedBadgeHtml(record: Pick<ListingRecord, 'url' | 'origin'> | null, site: string): string {
  const base = site.replace(/\/+$/, '')
  const host = record ? siteHost(listingUrlFor(record)) : null
  return host ? siteBadgeHtml(host, base) : `<a href="${base}/">Listed on SaaSRow</a>`
}

async function findListing(db: Db, origin: string): Promise<{ id: string; status: string; url?: string } | null> {
  const variants = urlVariants(origin)
  if (!variants.length) return null
  const { data, error } = await db.from('software_submissions').select('id, status, url').in('url', variants).limit(1)
  if (error) throw new Error(`listing lookup failed: ${error.message}`)
  if (data?.length) return data[0]
  // Listed with a path (https://host/app): the site is listed all the same.
  const host = new URL(variants[0]).hostname
  for (const h of [host, `www.${host}`]) {
    const { data: deeper, error: e2 } = await db
      .from('software_submissions')
      .select('id, status, url')
      .ilike('url', `https://${h}/%`)
      .limit(1)
    if (e2) throw new Error(`listing lookup failed: ${e2.message}`)
    if (deeper?.length) return deeper[0]
  }
  return null
}

/** GET an image a stranger's page pointed at, with the same address checks as every other fetch. */
export async function fetchLogoBytes(url: string): Promise<Uint8Array | null> {
  let current = url
  for (let hop = 0; hop < 4; hop++) {
    await assertPublic(current)
    const res = await fetch(current, {
      redirect: 'manual',
      headers: { 'user-agent': 'saasrow-bulk-submit/1.0 (+https://saasrow.pwa.pit.world/submit/bulk)', accept: 'image/*' },
      signal: AbortSignal.timeout(10_000),
    })
    const location = res.headers.get('location')
    if (res.status >= 300 && res.status < 400 && location) {
      await res.body?.cancel().catch(() => {})
      current = new URL(location, current).href
      continue
    }
    if (!res.ok || !res.body) return null
    const reader = res.body.getReader()
    const chunks: Uint8Array[] = []
    let size = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.length
      if (size > LOGO_MAX_BYTES) {
        await reader.cancel().catch(() => {})
        return null
      }
      chunks.push(value)
    }
    return new Uint8Array(Buffer.concat(chunks))
  }
  return null
}

export function createSaasrowAdapter(deps: AdapterDeps): SiteAdapter {
  const { db } = deps
  const site = (deps.site ?? siteUrl()).replace(/\/+$/, '')
  const now = deps.now ?? Date.now
  const log = deps.log ?? ((m: string) => console.log(`[bulk] ${m}`))
  const fetchImage = deps.fetchImage ?? fetchLogoBytes
  const isGuided = deps.isGuided ?? (async () => false)
  const verifyBadge =
    deps.verifyBadge ??
    (async (row: { id: string; url: string }) => {
      const { checkBadge } = await import('./badge')
      return checkBadge(row, { site })
    })

  /** Never throws: a listing is not lost because its badge could not be recorded. */
  async function recordBadge(id: string, url: string): Promise<void> {
    try {
      await verifyBadge({ id, url })
    } catch (err) {
      log(`badge for ${url}: ${(err as Error).message}`)
    }
  }

  async function upload(bucket: string, path: string, bytes: Uint8Array, mime: string): Promise<boolean> {
    const { error } = await db.storage.from(bucket).upload(path, bytes, { contentType: mime, cacheControl: '86400', upsert: true })
    if (error) log(`upload to ${bucket}/${path} failed: ${error.message}`)
    return !error
  }

  async function storeLogo(favicon: string | null, host: string): Promise<string | null> {
    if (!favicon || !/^https?:\/\//i.test(favicon)) return null
    try {
      const bytes = await fetchImage(favicon)
      const kind = bytes && bytes.length > 64 ? sniffImage(bytes) : null
      if (!bytes || !kind) return null
      const path = `bulk-${host}-${now()}.${kind.ext}`
      return (await upload(LOGO_BUCKET, path, bytes, kind.mime)) ? path : null
    } catch (err) {
      log(`logo for ${host}: ${(err as Error).message}`)
      return null
    }
  }

  return {
    name: 'SaaSRow (saasrow.pwa.pit.world)',
    categories: () => [...BULK_CATEGORIES],
    // The site has a members-only Adult category, so an adult site is listed
    // there instead of being turned away.
    policy: { adult: 'flag', minQuality: 35, noindex: 'reject' },

    async exists(origin) {
      return Boolean(await findListing(db, origin))
    },

    /**
     * Desktop screenshots go to the screenshot gallery's bucket and, under the
     * same path, to the listing-image bucket, so the listing gets its picture
     * without a second download.
     */
    async saveImage(img) {
      const host = new URL(img.origin).hostname
      const ext = MIME_EXT[img.mime] ?? 'png'
      const path = `bulk/${host}/${now()}-${img.kind}.${ext}`
      if (!(await upload(SCREENSHOT_BUCKET, path, img.bytes, img.mime))) return null
      if (img.kind === 'screenshot' && !(await upload(IMAGE_BUCKET, path, img.bytes, img.mime))) return null
      const { data } = db.storage.from(SCREENSHOT_BUCKET).getPublicUrl(path)
      return data?.publicUrl ?? null
    },

    async upsert(record) {
      const url = listingUrlFor(record)
      const listed = await findListing(db, url)
      if (listed) return { url: `${site}/software/${listed.id}` }

      const fields = listingFieldsFromRecord(record)
      const host = new URL(url).hostname
      const shotUrl = record.screenshots?.desktop?.url ?? null
      const shotPath = storagePathFromUrl(shotUrl, SCREENSHOT_BUCKET)
      const logo = await storeLogo(record.favicon, host)
      // A pasted list is somebody else's sites, which cannot carry our badge:
      // published like a staff import. A guided submission is the site's own
      // free listing and follows the free tier's rule: the enforce_free_badge
      // trigger holds it as 'badge_required' (hidden) until the badge is found.
      const guided = await isGuided(record.batchId).catch(() => false)
      const badgeNow = guided && record.badgeVerified === true

      const { data, error } = await db
        .from('software_submissions')
        .insert({
          ...fields,
          url,
          status: 'approved',
          tier: 'free',
          badge_exempt: !guided,
          // Found by the Badge step a moment ago: public at once. The site's
          // checker confirms it below, and keeps checking daily.
          ...(badgeNow ? { badge_verified_at: new Date(now()).toISOString() } : {}),
          source: 'bulk',
          bulk_batch_id: record.batchId,
          management_token: randomUUID(),
          logo,
          image: shotPath,
          // Complete: the complete-listing sweep has nothing to add. Otherwise
          // it fills the logo, image or screenshot this run could not get.
          assets_checked_at: logo && shotPath ? new Date(now()).toISOString() : null,
        })
        .select('id')
        .single()
      if (error) {
        if (error.code === '23505') {
          const raced = await findListing(db, url)
          if (raced) return { url: `${site}/software/${raced.id}` }
        }
        throw new Error(`listing insert failed: ${error.message}`)
      }
      const id = (data as { id: string }).id

      if (shotPath && shotUrl) {
        const { error: shotError } = await db.from('submission_screenshots').insert({
          submission_id: id,
          screenshot_url: shotUrl,
          page_url: url,
          page_title: 'Home',
          storage_path: shotPath,
        })
        if (shotError) log(`screenshot row for ${host}: ${shotError.message}`)
      }
      // The guided flow found the badge before publish: have the site's own
      // checker confirm and record it (badge_verified_at), now the id exists.
      if (record.badgeVerified) await recordBadge(id, url)
      const badgeNote = guided ? (badgeNow ? ', guided, badge' : ', guided, waiting for the badge') : ''
      log(`published ${url} as ${id} (${fields.category}${logo ? '' : ', no logo'}${shotPath ? '' : ', no screenshot'}${badgeNote})`)
      return { url: `${site}/software/${id}` }
    },

    /** The badge was found after the listing went live (guided flow, verify_badge). */
    async badgeVerified({ origin, record }) {
      const listed = await findListing(db, record ? listingUrlFor(record) : origin)
      if (listed) await recordBadge(listed.id, listed.url ?? (record ? listingUrlFor(record) : origin))
    },
  }
}

// ---------------------------------------------------------------------------
// Who is submitting, and how much they may

/** The caller's address as the edge proxy saw it. X-Real-IP is set by Caddy; anything else is the client's say-so. */
export function bulkClientIp(req: Request): string {
  const real = req.headers.get('x-real-ip')?.trim()
  if (real) return real
  const xff = req.headers.get('x-forwarded-for')
  const last = xff?.split(',').map((s) => s.trim()).filter(Boolean).pop()
  // Never null: an anonymous caller with no address would have no cap at all.
  return last || 'unknown'
}

/**
 * Admins (X-Admin-Token) submit without a cap; anyone signed in (an sr_ key,
 * a management token or the website's member cookie) as their account; the
 * rest anonymously by address. A credential that does not check out is
 * refused (null, 401) rather than quietly downgraded.
 */
export async function identifyBulk(req: Request): Promise<Who | null> {
  const ip = bulkClientIp(req)
  const adminToken = req.headers.get('x-admin-token')
  if (adminToken) {
    const admin = await validateAdminToken(adminToken)
    return admin.ok ? { account: `admin:${admin.email}`, ip } : null
  }
  const presented = req.headers.get('authorization') || req.headers.get('x-management-token')
  let principal = await authenticate(req).catch(() => null)
  if (!principal && !presented && readMemberCookie(req)) {
    // The paste page is same-origin and the cookie is SameSite=Strict, so a
    // cross-site page cannot reach this; the header is what apiAuth asks for.
    const headers = new Headers(req.headers)
    headers.set(MEMBER_HEADER, '1')
    principal = await authenticate(new Request(req.url, { headers })).catch(() => null)
  }
  if (principal) return { account: `user:${principal.userId}`, ip }
  if (presented) return null
  return { account: null, ip }
}

/**
 * The engine counts anonymous callers per IP and has one per-account cap; the
 * site wants two (members 1,000 a day, admins none). The engine's account cap
 * is off and members are counted here before the engine sees the paste.
 */
export function withMemberCap(bulk: BulkSubmit, perDay: number = BULK_LIMITS.memberPerDay): BulkSubmit {
  const capped = Object.create(bulk) as BulkSubmit
  Object.defineProperty(capped, 'submit', {
    value: async (blob: unknown, who: Who & { meta?: object } = {}) => {
      if (!who.account?.startsWith('user:')) return bulk.submit(blob, who)
      const used = await bulk.store.countItems({ account: who.account, since: Date.now() - 86_400_000 })
      const room = Math.max(0, perDay - used)
      if (room === 0) {
        const err = new LimitError(`daily limit of ${perDay} domains reached`)
        err.status = 429
        err.retryAfter = 3600
        throw err
      }
      const parsed = parseList(blob, { max: bulk.limits.maxPerSubmit })
      if (parsed.origins.length <= room) return bulk.submit(blob, who)
      const r = await bulk.submit(
        parsed.origins.slice(0, room).map((o) => o.origin),
        who,
      )
      return {
        ...r,
        rejected: parsed.rejected,
        duplicates: parsed.duplicates,
        truncated: parsed.truncated + (parsed.origins.length - room),
      }
    },
  })
  return capped
}

// ---------------------------------------------------------------------------
// The engine (one per process)

let engine: BulkSubmit | null = null
let sql: { unsafe: (q: string, p?: unknown[]) => Promise<unknown>; end: () => Promise<void> } | null = null

function makeStore(): Store {
  const url = env('BULK_DATABASE_URL')
  if (!url) {
    console.warn('[bulk] BULK_DATABASE_URL is not set: the queue is in memory and lost on restart')
    return memoryStore()
  }
  return pgStore(async (text, params) => {
    if (!sql) {
      const { default: postgres } = await import('postgres')
      sql = postgres(url, { max: 4, idle_timeout: 60, connect_timeout: 15, onnotice: () => {} }) as unknown as typeof sql
    }
    return sql!.unsafe(text, (params ?? []) as never[])
  })
}

export function bulkConfigured(): boolean {
  return Boolean(env('BULK_DATABASE_URL'))
}

/** The engine with the member cap applied; the worker is started by startBulkWorker() or the first request. */
export function getBulk(): BulkSubmit {
  if (engine) return engine
  const site = siteUrl()
  const store = makeStore()
  const raw = createBulkSubmit({
    adapter: createSaasrowAdapter({ db: getSupabaseAdmin(), site, isGuided: guidedBatches(store) }),
    store,
    // House rule: c0mpute first, then OpenAI/Anthropic (whichever key is set).
    ai: createDefaultAi({
      c0mpute: (() => {
        const timeoutMs = Number(env('BULK_SUBMIT_C0MPUTE_TIMEOUT_MS')) || BULK_C0MPUTE_TIMEOUT_MS
        return { timeoutMs, stallMs: Math.min(timeoutMs, 90_000) }
      })(),
    }),
    // The site's own badge, by domain. Not `required` here: that would turn
    // away every pasted list. A guided listing still needs it to be public:
    // the adapter publishes it under the free tier's rule (see upsert).
    badge: { url: `${site}/`, label: 'Listed on SaaSRow', html: (record) => guidedBadgeHtml(record, site), required: false },
    indexNow: { key: env('INDEXNOW_KEY') || INDEXNOW_KEY, keyLocation: `${site}/${env('INDEXNOW_KEY') || INDEXNOW_KEY}.txt` },
    limits: {
      maxPerSubmit: BULK_LIMITS.maxPerSubmit,
      perIpPerDay: BULK_LIMITS.anonymousPerIpPerDay,
      // Members are capped by withMemberCap, admins not at all.
      perAccountPerDay: Infinity,
      anonymous: true,
    },
    concurrency: Number(env('BULK_SUBMIT_CONCURRENCY')) || 3,
    onEvent: (e) => {
      if (e.type === 'error') console.error('[bulk] worker error', e.error)
    },
  })
  engine = withMemberCap(raw)
  return engine
}

/** From instrumentation.ts: resume whatever was queued before a restart. */
export function startBulkWorker(): void {
  if (env('BULK_SUBMIT') === 'off' || !bulkConfigured()) return
  getBulk().start()
}
