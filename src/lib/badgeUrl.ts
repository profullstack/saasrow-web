// The optional "badge location" a listing owner can set: one page on their own
// site where the SaaSRow badge lives (a "Featured on" / "As seen on" page),
// checked instead of only the homepage.
//
// It has to be on the listing's own registrable domain (the apex or any
// subdomain of it, by the Public Suffix List, private suffixes included), so
// nobody can point their listing at a page on someone else's site that happens
// to carry a badge. Pure, so the API, the checker and the tests share it.

import { parse } from 'tldts'

export const BADGE_URL_MAX = 2048

/**
 * Domains whose subdomains belong to different people but are not on the
 * Public Suffix List (Moshpit names). Under these the badge page must be on
 * the listing's own host or below it, not merely the same registrable domain.
 */
export const SHARED_PARENT_DOMAINS = ['pit.world']

export type BadgeUrlResult = { ok: true; url: string | null } | { ok: false; error: string }

/** The registrable domain ("example.co.uk") of a host, or null for IPs, bare suffixes and junk. */
export function registrableDomain(host: string | null | undefined): string | null {
  if (!host) return null
  const p = parse(host, { allowPrivateDomains: true })
  if (p.isIp || !p.domain || (!p.isIcann && !p.isPrivate)) return null
  return p.domain.toLowerCase()
}

/**
 * Check and normalise a badge location against the listing's website.
 *
 *   null / ""              -> { ok, url: null }   (clears the override)
 *   https://x.example/page -> { ok, url }         (normalised: lower-case host, no fragment, no default port)
 *   anything else          -> { ok: false, error }
 */
export function normalizeBadgeUrl(value: unknown, listingUrl: string | null | undefined): BadgeUrlResult {
  if (value === null || value === undefined) return { ok: true, url: null }
  if (typeof value !== 'string') return { ok: false, error: 'badge_url must be a URL string or null' }
  const raw = value.trim()
  if (!raw) return { ok: true, url: null }
  if (raw.length > BADGE_URL_MAX) return { ok: false, error: 'badge_url is too long' }
  // Control characters and whitespace inside a URL are only ever a trick.
  if (/[\s\u0000-\u001f\u007f\\]/.test(raw)) return { ok: false, error: 'badge_url must be a plain URL' }

  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`
  let u: URL
  try {
    u = new URL(withScheme)
  } catch {
    return { ok: false, error: 'badge_url must be a valid URL' }
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return { ok: false, error: 'badge_url must use http or https' }
  if (u.username || u.password) return { ok: false, error: 'badge_url must not contain a username or password' }
  if (u.port) return { ok: false, error: 'badge_url must use the standard port' }

  const host = u.hostname.toLowerCase().replace(/\.$/, '')
  if (!host || host.startsWith('[') || /^[\d.]+$/.test(host)) return { ok: false, error: 'badge_url must use a domain name, not an IP address' }
  const badgeDomain = registrableDomain(host)
  if (!badgeDomain) return { ok: false, error: 'badge_url must be on a public domain' }

  let listingHost: string | null = null
  try {
    listingHost = listingUrl ? new URL(listingUrl).hostname.toLowerCase().replace(/\.$/, '') : null
  } catch {
    listingHost = null
  }
  const listingDomain = registrableDomain(listingHost)
  if (!listingDomain) return { ok: false, error: 'the listing needs a valid website before a badge_url can be set' }
  if (badgeDomain !== listingDomain) {
    return { ok: false, error: `badge_url must be a page on ${listingDomain} (the listing's own site)` }
  }
  if (SHARED_PARENT_DOMAINS.includes(listingDomain)) {
    const own = (listingHost as string).replace(/^www\./, '')
    if (host !== own && !host.endsWith(`.${own}`) && host !== `www.${own}`) {
      return { ok: false, error: `badge_url must be a page on ${own} (the listing's own site)` }
    }
  }

  u.hostname = host
  u.hash = ''
  return { ok: true, url: u.href }
}

/** The stored badge_url if it is still valid for this listing URL, else null (the checker ignores it). */
export function usableBadgeUrl(badgeUrl: string | null | undefined, listingUrl: string | null | undefined): string | null {
  if (!badgeUrl) return null
  const r = normalizeBadgeUrl(badgeUrl, listingUrl)
  return r.ok ? r.url : null
}
