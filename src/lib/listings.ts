import 'server-only'
import { randomUUID } from 'node:crypto'
import { getSupabaseAdmin } from './supabaseAdmin'
import { ApiError } from './publicApi'
import { PUBLIC_COLUMNS, serializeProduct } from './distribution'
import { validateListingInput, type ListingFields } from './listingInput'
import { siteUrl } from './structuredData'
import type { Submission } from './submissions'
import type { ApiPrincipal } from './apiAuth'
import { badgeAdvice, badgeSnippets, badgeState } from './badgeShared'
import { ENHANCED_PITCH, hasEnhancedTier, type EnhancedListing } from './enhanced'
import { LISTING_IMAGE_RULES, checkListingImage, type ListingImageKind } from './listingImageRules'
import { normalizeBadgeUrl, usableBadgeUrl } from './badgeUrl'

// Owned-listing operations behind the authenticated API, the MCP write tools
// and the CLI. Everything here is scoped to the caller's user id; a listing
// someone else owns is indistinguishable from one that does not exist.

/** How many not-yet-approved listings one account may hold. Spam brake. */
export const MAX_PENDING_LISTINGS = 25

const OWNED_COLUMNS = `${PUBLIC_COLUMNS}, status, tier, expires_at, management_token, submitted_at, badge_verified_at, badge_checked_at, badge_grace_until, badge_exempt, enhanced, badge_url`

type OwnedRow = Submission & {
  status: string
  tier?: string | null
  expires_at?: string | null
  management_token?: string | null
  submitted_at?: string | null
  badge_verified_at?: string | null
  badge_checked_at?: string | null
  badge_grace_until?: string | null
  badge_exempt?: boolean | null
  enhanced?: EnhancedListing | null
  badge_url?: string | null
}

/** The public product shape plus the owner-only fields. */
export function serializeOwnedListing(row: OwnedRow) {
  const base = siteUrl()
  return {
    ...serializeProduct(row),
    status: row.status,
    tier: row.tier ?? 'free',
    expires_at: row.expires_at ?? null,
    submitted_at: row.submitted_at ?? row.created_at ?? null,
    manage_url: row.management_token ? `${base}/manage/${encodeURIComponent(row.management_token)}` : null,
    // Featured and Premium: the long-form sections on the listing page.
    enhanced: hasEnhancedTier(row.tier) ? (row.enhanced ?? null) : null,
    // Free listings are live only while their site carries the badge
    // (status 'unverified' = not accepted until it does; 'badge_required' =
    // approved, hidden until it does).
    // Where the badge is looked for besides the homepage (null: homepage only).
    badge_url: row.badge_url ?? null,
    badge: {
      ...badgeState(row),
      html: badgeSnippets(row, base).dark.html,
      how: badgeAdvice(row, base),
    },
  }
}

/**
 * Website submissions predating the API were inserted without `user_id` and
 * only carry the submitter's email in `submission_contacts`. Adopt those the
 * first time their owner shows up, so the CLI lists everything they made.
 */
/**
 * Premium (monthly, yearly or lifetime) lifts the review-queue cap: it is what
 * a bulk lister buys instead of being throttled. The tier lives on
 * `user_tokens`, keyed by the same email as the API account.
 */
export async function isPremium(email: string | null | undefined): Promise<boolean> {
  if (!email) return false
  const { data } = await getSupabaseAdmin()
    .from('user_tokens')
    .select('tier')
    .in('email', [...new Set([email, email.toLowerCase()])])
  return (data ?? []).some((row) => row.tier === 'premium')
}

export async function claimLegacyListings(principal: ApiPrincipal): Promise<void> {
  const supabase = getSupabaseAdmin()
  const { data: contacts } = await supabase
    .from('submission_contacts')
    .select('submission_id')
    .eq('email', principal.email)
  const ids = ((contacts ?? []) as Array<{ submission_id: string }>).map((c) => c.submission_id)
  if (ids.length === 0) return
  await supabase
    .from('software_submissions')
    .update({ user_id: principal.userId })
    .in('id', ids)
    .is('user_id', null)
}

export async function listOwnedListings(principal: ApiPrincipal) {
  await claimLegacyListings(principal)
  const supabase = getSupabaseAdmin()
  const { data, error } = await supabase
    .from('software_submissions')
    .select(OWNED_COLUMNS)
    .eq('user_id', principal.userId)
    .order('created_at', { ascending: false })
  if (error) throw new Error(`listOwnedListings failed: ${error.message}`)
  return ((data ?? []) as unknown as OwnedRow[]).map(serializeOwnedListing)
}

export async function fetchOwned(principal: ApiPrincipal, id: string): Promise<OwnedRow> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ApiError(404, 'No such listing')
  const supabase = getSupabaseAdmin()
  const { data, error } = await supabase
    .from('software_submissions')
    .select(OWNED_COLUMNS)
    .eq('id', id)
    .eq('user_id', principal.userId)
    .maybeSingle()
  if (error) throw new Error(`getOwnedListing failed: ${error.message}`)
  if (!data) throw new ApiError(404, 'No such listing')
  return data as unknown as OwnedRow
}

export async function getOwnedListing(principal: ApiPrincipal, id: string) {
  await claimLegacyListings(principal)
  return serializeOwnedListing(await fetchOwned(principal, id))
}

async function assertUrlFree(url: string, exceptId?: string): Promise<void> {
  const supabase = getSupabaseAdmin()
  let query = supabase.from('software_submissions').select('id, title, status').eq('url', url)
  if (exceptId) query = query.neq('id', exceptId)
  const { data } = await query.maybeSingle()
  if (data) {
    const existing = data as { title: string; status: string }
    throw new ApiError(409, `This website is already listed: "${existing.title}" (${existing.status})`)
  }
}

/**
 * Same outcome as the website's submit form: a free listing held as
 * 'unverified' until its site carries the badge (then 'pending' review), and a
 * contact row so the admin tools can reach the maker. The management token is minted here too, so the listing is
 * reachable from the web UI as well as the API.
 */
export async function createListing(principal: ApiPrincipal, input: unknown) {
  const validation = validateListingInput(input)
  if (!validation.ok) throw new ApiError(400, validation.errors.join('; '))
  const fields = validation.value as ListingFields
  delete fields.enhanced // a new listing is free; the sections come with Featured and Premium

  const supabase = getSupabaseAdmin()
  const { count } = await supabase
    .from('software_submissions')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', principal.userId)
    .in('status', ['unverified', 'pending'])
  if ((count ?? 0) >= MAX_PENDING_LISTINGS && !(await isPremium(principal.email))) {
    throw new ApiError(429, `You already have ${MAX_PENDING_LISTINGS} listings waiting for a badge or a review. Premium ($5/month, $20/year or $199 lifetime, saasrow.com/featured) lifts this limit.`)
  }

  await assertUrlFree(fields.url)
  if (fields.badge_url !== undefined) {
    const b = normalizeBadgeUrl(fields.badge_url, fields.url)
    if (!b.ok) throw new ApiError(400, b.error)
    fields.badge_url = b.url
  }

  const { data, error } = await supabase
    .from('software_submissions')
    .insert({
      ...fields,
      status: 'pending',
      tier: 'free',
      user_id: principal.userId,
      management_token: randomUUID(),
    })
    .select(OWNED_COLUMNS)
    .single()
  if (error) {
    if (error.code === '23505') await assertUrlFree(fields.url)
    throw new Error(`createListing failed: ${error.message}`)
  }
  const row = data as unknown as OwnedRow

  const { error: contactError } = await supabase
    .from('submission_contacts')
    .insert({ submission_id: row.id, email: principal.email })
  if (contactError) console.error('[listings] contact insert failed', contactError.message)

  // No admin email yet: the listing is 'unverified' until the badge is found on
  // the site. badge-emails announces it when it reaches the review queue. A
  // Featured or Premium account skips the badge, which the contact row above
  // settles, so read back where the listing ended up.
  return serializeOwnedListing(await fetchOwned(principal, row.id))
}

export async function updateOwnedListing(principal: ApiPrincipal, id: string, input: unknown) {
  const validation = validateListingInput(input, { partial: true })
  if (!validation.ok) throw new ApiError(400, validation.errors.join('; '))
  const patch = validation.value

  const current = await fetchOwned(principal, id)
  if (patch.url) await assertUrlFree(patch.url, id)
  if (patch.enhanced && !hasEnhancedTier(current.tier)) {
    throw new ApiError(403, `${ENHANCED_PITCH} comes with Featured ($2 lifetime) and Premium: ${siteUrl()}/featured`)
  }
  Object.assign(patch, badgeUrlPatch(current, patch))

  const supabase = getSupabaseAdmin()
  const { data, error } = await supabase
    .from('software_submissions')
    .update(patch)
    .eq('id', id)
    .eq('user_id', principal.userId)
    .select(OWNED_COLUMNS)
    .single()
  if (error) throw new Error(`updateOwnedListing failed: ${error.message}`)
  return serializeOwnedListing(data as unknown as OwnedRow)
}

/**
 * The badge_url part of an update: a new value must be on the listing's own
 * domain (the website as it will be after this update), and a website moved
 * to another domain drops an override that no longer fits. Whenever the
 * override changes, the listing is re-checked within a minute.
 */
export function badgeUrlPatch(
  current: { url: string; badge_url?: string | null },
  patch: { url?: string; badge_url?: string | null },
): { badge_url?: string | null; badge_checked_at?: null } {
  const url = patch.url ?? current.url
  let next: string | null | undefined
  if (patch.badge_url !== undefined) {
    const b = normalizeBadgeUrl(patch.badge_url, url)
    if (!b.ok) throw new ApiError(400, b.error)
    next = b.url
  } else if (patch.url && current.badge_url && !usableBadgeUrl(current.badge_url, url)) {
    next = null
  }
  if (next === undefined) return {}
  return next === (current.badge_url ?? null) ? { badge_url: next } : { badge_url: next, badge_checked_at: null }
}

export async function deleteOwnedListing(principal: ApiPrincipal, id: string): Promise<void> {
  await fetchOwned(principal, id)
  const supabase = getSupabaseAdmin()
  const { error } = await supabase
    .from('software_submissions')
    .delete()
    .eq('id', id)
    .eq('user_id', principal.userId)
  if (error) throw new Error(`deleteOwnedListing failed: ${error.message}`)
}

/**
 * Replace a listing's logo and/or cover image with files the owner sent.
 * Each file is checked by its bytes (size and real image type), stored under
 * a name made here, and only then written to the listing, so a row can never
 * point at an object that was not stored. The previous object is left in
 * storage: nothing is deleted.
 */
export async function setOwnedListingImages(
  principal: ApiPrincipal,
  id: string,
  files: Partial<Record<ListingImageKind, Uint8Array>>,
) {
  const kinds = (['logo', 'image'] as const).filter((kind) => files[kind])
  if (kinds.length === 0) {
    throw new ApiError(400, 'Send a "logo" file, an "image" (cover) file, or both')
  }
  const checked = kinds.map((kind) => {
    const bytes = files[kind] as Uint8Array
    const check = checkListingImage(kind, bytes)
    if (!check.ok) throw new ApiError(check.status, check.error)
    return { kind, bytes, ...check }
  })

  await claimLegacyListings(principal)
  await fetchOwned(principal, id)

  const supabase = getSupabaseAdmin()
  const patch: Partial<Record<ListingImageKind, string>> = {}
  for (const file of checked) {
    const rule = LISTING_IMAGE_RULES[file.kind]
    const name = `${Date.now()}-${randomUUID()}.${file.ext}`
    const { error } = await supabase.storage
      .from(rule.bucket)
      .upload(name, file.bytes, { contentType: file.contentType, upsert: false })
    if (error) throw new Error(`setOwnedListingImages upload failed: ${error.message}`)
    patch[file.kind] = name
  }

  const { data, error } = await supabase
    .from('software_submissions')
    .update(patch)
    .eq('id', id)
    .eq('user_id', principal.userId)
    .select(OWNED_COLUMNS)
    .single()
  if (error) throw new Error(`setOwnedListingImages update failed: ${error.message}`)
  return serializeOwnedListing(data as unknown as OwnedRow)
}
