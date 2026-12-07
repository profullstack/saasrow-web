import { describe, it, expect } from 'vitest'
import { DEFAULT_NETWORKS } from '@profullstack/bulk-submit/share'
import { KARMA_NETWORK, SHARE_SITE, listingShareLinks } from '@/lib/shareShared'
import { isShareNetwork } from '@/lib/karmaRules'

const BASE = 'https://saasrow.pwa.pit.world'
const listing = { id: '3e814ee9-0000-4000-8000-000000000001', title: 'Acme & Co' }
const page = `${BASE}/software/${listing.id}`

describe('listingShareLinks', () => {
  const links = listingShareLinks(listing, `${BASE}/`)
  const by = Object.fromEntries(links.map((l) => [l.id, l]))

  it('has every default network of the package, in its order', () => {
    expect(links.map((l) => l.id)).toEqual(DEFAULT_NETWORKS)
    expect(links.map((l) => l.id)).toEqual(expect.arrayContaining(['x', 'bluesky', 'w3bs', 'mastodon', 'linkedin', 'reddit', 'hackernews']))
    for (const l of links) expect(l.href).toMatch(/^(https:\/\/|mailto:)/)
  })

  it('says "<name>, found on saasrow.com" and links the listing with ?ref=<network>', () => {
    const text = `Acme & Co, found on ${SHARE_SITE}`
    expect(SHARE_SITE).toBe('saasrow.com')
    expect(by.w3bs.href).toBe(`https://social.w3bs.org/intent/compose?text=${encodeURIComponent(`${text} ${page}?ref=w3bs`)}`)
    expect(by.x.href).toBe(`https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(`${page}?ref=x`)}`)
    expect(by.bluesky.href).toContain(encodeURIComponent(`${text} ${page}?ref=bluesky`))
    expect(by.hackernews.href).toContain(`u=${encodeURIComponent(`${page}?ref=hackernews`)}`)
  })

  it('defaults to the live site', () => {
    expect(listingShareLinks(listing)[0].href).toContain(encodeURIComponent(`${page}?ref=x`))
  })

  it('maps the karma-paying networks to names the share API accepts', () => {
    for (const [id, network] of Object.entries(KARMA_NETWORK)) {
      expect(DEFAULT_NETWORKS).toContain(id)
      expect(isShareNetwork(network)).toBe(true)
    }
  })
})
