// Share links for a listing page, from @profullstack/bulk-submit/share (the
// same links the guided submit flow ends on). Pure and dependency-free, so the
// server page, the client view and the MCP server share one copy.
import { shareLinks, type ShareLink } from '@profullstack/bulk-submit/share'
import type { ShareNetwork } from './karmaRules'

/** The name a shared post carries: "<listing>, found on saasrow.com". */
export const SHARE_SITE = 'saasrow.com'

/** Where listing links point when the page does not say (matches siteUrl()'s default). */
export const DEFAULT_SHARE_BASE = 'https://saasrow.pwa.pit.world'

/** The share networks that also pay karma (src/lib/karmaRules.ts), by the package's ids. */
export const KARMA_NETWORK: Record<string, Exclude<ShareNetwork, 'copy'>> = {
  x: 'x',
  bluesky: 'bluesky',
  linkedin: 'linkedin',
  reddit: 'reddit',
  hackernews: 'hn',
}

/**
 * One link per network for a listing. Each carries ?ref=<network> on the
 * listing URL, as the share buttons always have.
 */
export function listingShareLinks(listing: { id: string; title: string }, base: string = DEFAULT_SHARE_BASE): ShareLink[] {
  const page = `${base.replace(/\/+$/, '')}/software/${encodeURIComponent(listing.id)}`
  return shareLinks({ url: page, title: listing.title, site: SHARE_SITE }).map(
    (l) => shareLinks({ url: `${page}?ref=${l.id}`, title: listing.title, site: SHARE_SITE, networks: [l.id] })[0],
  )
}
