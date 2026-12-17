import { describe, it, expect } from 'vitest'
import { buildDigestMessage, logoUrl, ownedEntry, rankTop, resolveIssueTop, upgradeNote } from '../../supabase/functions/_shared/weeklyDigest'
import { maskEmail, isDigestToken } from '../../src/lib/digestPrefs'

const SITE = 'https://saasrow.example'
const TOKEN = 'a'.repeat(48)

describe('weekly digest', () => {
  it('keeps frozen rankings and refreshes an empty issue when signals arrive later', () => {
    const first = rankTop([{ id: '1', title: 'First', url: 'https://a.io', views: 10 }])
    const later = rankTop([{ id: '2', title: 'Later', url: 'https://b.io', views: 20 }])
    expect(resolveIssueTop(first, later)).toEqual(first)
    expect(resolveIssueTop([], later)).toEqual(later)
    expect(resolveIssueTop([], [])).toEqual([])
  })

  it('ranks the week by real signals and drops quiet listings', () => {
    const top = rankTop([
      { id: '1', title: 'Busy', url: 'https://a.io', views: '300', clicks: 2 },
      { id: '2', title: 'Voted', url: 'https://b.io', views: 20, votes: 3 },
      { id: '3', title: 'Quiet', url: 'https://c.io' },
      { id: '4', title: 'New', url: 'https://d.io', is_new: true, logo: 'http://insecure/logo.png' },
    ])
    expect(top.map((t) => t.title)).toEqual(['Busy', 'Voted', 'New'])
    expect(top[2].logo).toBeNull()
    expect(top[0].rank).toBe(1)
  })

  it('turns storage logo names into public URLs, drops favicons', () => {
    expect(logoUrl('123-ab.png', 'https://sb.example/')).toBe('https://sb.example/storage/v1/object/public/software-logos/123-ab.png')
    expect(logoUrl('123-ab.x-icon', 'https://sb.example')).toBeNull()
    expect(logoUrl('https://cdn.example/l.webp')).toBe('https://cdn.example/l.webp')
    expect(logoUrl('../etc/passwd.png', 'https://sb.example')).toBeNull()
    expect(logoUrl(null)).toBeNull()
  })

  it('quotes only the prices the checkout charges', () => {
    expect(upgradeNote()).toBe('Featured is $2 once, Premium from $5/month')
  })

  it('describes listing status with the right CTA', () => {
    const now = new Date('2026-12-04T00:00:00Z')
    const hidden = ownedEntry({ id: 'x', title: 'H', status: 'badge_required', management_token: 'tok/+' }, SITE, now)
    expect(hidden.statusTone).toBe('hidden')
    expect(hidden.cta).toEqual({ label: 'Add the badge', url: `${SITE}/manage/tok%2F%2B` })
    const free = ownedEntry({ id: 'y', title: 'F', status: 'approved', tier: 'free', badge_verified_at: '2026-12-01' }, SITE, now)
    expect(free.statusLabel).toBe('Live')
    expect(free.cta?.label).toBe('Get Featured')
    const grace = ownedEntry({ id: 'z', title: 'G', status: 'approved', badge_grace_until: '2026-12-09T00:00:00Z' }, SITE, now)
    expect(grace.note).toContain('Dec 9, 2026')
    const premium = ownedEntry({ id: 'p', title: 'P', status: 'approved', tier: 'premium' }, SITE, now)
    expect(premium.statusLabel).toBe('Live, Premium')
    expect(premium.cta).toBeUndefined()
    expect(ownedEntry({ id: 'u', title: 'U', status: 'unverified' }, SITE, now)).toMatchObject({ statusTone: 'hidden', cta: { label: 'Add the badge' } })
    expect(ownedEntry({ id: 'q', title: 'Q', status: 'pending' }, SITE, now).statusLabel).toBe('In review')
  })

  it('builds a message with one-click unsubscribe headers and footer links', () => {
    const msg = buildDigestMessage({
      siteUrl: SITE + '/',
      to: 'owner@example.org',
      token: TOKEN,
      top: rankTop([{ id: '1', title: 'Busy', url: 'https://a.io', views: 10 }]),
      owned: [{ id: 'o', title: 'Mine', status: 'approved', tier: 'free', views: 42 }],
      promo: { text: 'Keep going', html: '<p>Keep going</p>' },
      dateLabel: 'December 8, 2026',
    })
    const unsub = `${SITE}/api/digest/unsubscribe?t=${TOKEN}`
    expect(msg.headers['List-Unsubscribe']).toBe(`<${unsub}>`)
    expect(msg.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click')
    expect(msg.text).toContain(unsub)
    expect(msg.text).toContain(`${SITE}/digest?t=${TOKEN}`)
    expect(msg.text).toContain(`${SITE}/software/1`)
    expect(msg.text).toContain('YOUR LISTING')
    expect(msg.text).toContain('42 views')
    expect(msg.html).toContain('Keep going')
    expect(msg.subject).toBe('Top 1 on SaaSRow this week: Busy')
    expect(msg.from).toBe('SaaSRow <noreply@saasrow.com>')
  })

  it('caps the owner section at 10, busiest first', () => {
    const owned = Array.from({ length: 14 }, (_, i) => ({ id: String(i), title: `L${i}`, status: 'approved', tier: 'free', views: i }))
    const msg = buildDigestMessage({ siteUrl: SITE, to: 'a@b.io', token: TOKEN, top: [], owned, dateLabel: 'x' })
    expect(msg.text).toContain('You have 14 listings on SaaSRow; your 10 busiest are below.')
    expect(msg.text.indexOf('L13')).toBeLessThan(msg.text.indexOf('L12'))
    expect(msg.text).not.toContain('- L3:')
  })

  it('preference tokens and masking', () => {
    expect(isDigestToken(TOKEN)).toBe(true)
    expect(isDigestToken('x')).toBe(false)
    expect(maskEmail('someone@example.org')).toBe('s***@example.org')
  })
})
