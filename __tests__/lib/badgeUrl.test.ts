import { describe, it, expect } from 'vitest'
import { normalizeBadgeUrl, registrableDomain, usableBadgeUrl } from '@/lib/badgeUrl'

const SITE = 'https://sureconnect.ai'

describe('normalizeBadgeUrl', () => {
  it('accepts a page on the listing domain, its www and its subdomains', () => {
    expect(normalizeBadgeUrl('https://sureconnect.ai/featured-on', SITE)).toEqual({ ok: true, url: 'https://sureconnect.ai/featured-on' })
    expect(normalizeBadgeUrl('https://www.sureconnect.ai/featured-on', SITE)).toEqual({ ok: true, url: 'https://www.sureconnect.ai/featured-on' })
    expect(normalizeBadgeUrl('http://blog.sureconnect.ai/as-seen-on?x=1', SITE)).toEqual({ ok: true, url: 'http://blog.sureconnect.ai/as-seen-on?x=1' })
  })

  it('accepts the apex when the listing is on a subdomain', () => {
    expect(normalizeBadgeUrl('https://keynou.com/featured', 'https://tools.keynou.com/app')).toEqual({ ok: true, url: 'https://keynou.com/featured' })
  })

  it('normalises: scheme added, host lower-cased, fragment, trailing dot and default port dropped', () => {
    expect(normalizeBadgeUrl('  SureConnect.AI/Featured-On#badges ', SITE)).toEqual({ ok: true, url: 'https://sureconnect.ai/Featured-On' })
    expect(normalizeBadgeUrl('https://sureconnect.ai./featured-on', SITE)).toEqual({ ok: true, url: 'https://sureconnect.ai/featured-on' })
    expect(normalizeBadgeUrl('https://sureconnect.ai:443/featured-on', SITE)).toEqual({ ok: true, url: 'https://sureconnect.ai/featured-on' })
  })

  it('treats empty and null as clearing the override', () => {
    expect(normalizeBadgeUrl('', SITE)).toEqual({ ok: true, url: null })
    expect(normalizeBadgeUrl('   ', SITE)).toEqual({ ok: true, url: null })
    expect(normalizeBadgeUrl(null, SITE)).toEqual({ ok: true, url: null })
  })

  it('rejects other domains, lookalikes and suffix tricks', () => {
    for (const bad of [
      'https://example.com/featured-on',
      'https://sureconnect.ai.evil.com/featured-on',
      'https://evilsureconnect.ai/featured-on',
      'https://sureconnect.io/featured-on',
      'https://evil.com/sureconnect.ai/featured-on',
      'https://evil.com/?u=https://sureconnect.ai',
    ]) {
      const r = normalizeBadgeUrl(bad, SITE)
      expect(r.ok, bad).toBe(false)
    }
    expect(normalizeBadgeUrl('https://example.com/x', SITE)).toEqual({ ok: false, error: expect.stringContaining('sureconnect.ai') })
  })

  it('keeps different owners on a shared public suffix apart', () => {
    // github.io and vercel.app are private suffixes on the PSL: each subdomain is its own site.
    expect(normalizeBadgeUrl('https://bob.github.io/featured', 'https://alice.github.io').ok).toBe(false)
    expect(normalizeBadgeUrl('https://other.vercel.app/', 'https://mine.vercel.app').ok).toBe(false)
    expect(normalizeBadgeUrl('https://alice.github.io/featured', 'https://alice.github.io').ok).toBe(true)
    // Moshpit names are not on the PSL but belong to different people.
    expect(normalizeBadgeUrl('https://other.pwa.pit.world/x', 'https://mine.pwa.pit.world').ok).toBe(false)
    expect(normalizeBadgeUrl('https://pit.world/x', 'https://mine.pwa.pit.world').ok).toBe(false)
    expect(normalizeBadgeUrl('https://mine.pwa.pit.world/featured', 'https://mine.pwa.pit.world').ok).toBe(true)
  })

  it('rejects credentials, IPs, odd ports, other schemes and control characters', () => {
    for (const bad of [
      'https://user:pw@sureconnect.ai/featured-on',
      'https://sureconnect.ai@evil.com/featured-on',
      'https://sureconnect.ai:8080/featured-on',
      'https://127.0.0.1/featured-on',
      'https://[::1]/featured-on',
      'http://2130706433/',
      'ftp://sureconnect.ai/featured-on',
      'javascript:alert(1)',
      'file:///etc/passwd',
      'https://sureconnect.ai/feat\nured',
      'https://sureconnect.ai\\@evil.com/',
      `https://sureconnect.ai/${'a'.repeat(2100)}`,
    ]) {
      expect(normalizeBadgeUrl(bad, SITE).ok, bad).toBe(false)
    }
    expect(normalizeBadgeUrl(42, SITE).ok).toBe(false)
  })

  it('needs a real listing website', () => {
    expect(normalizeBadgeUrl('https://sureconnect.ai/x', null).ok).toBe(false)
    expect(normalizeBadgeUrl('https://sureconnect.ai/x', 'not a url').ok).toBe(false)
  })
})

describe('registrableDomain', () => {
  it('uses the public suffix list', () => {
    expect(registrableDomain('a.b.example.co.uk')).toBe('example.co.uk')
    expect(registrableDomain('co.uk')).toBeNull()
    expect(registrableDomain('10.0.0.1')).toBeNull()
    expect(registrableDomain('intranet.local')).toBeNull()
  })
})

describe('usableBadgeUrl', () => {
  it('drops a stored value that no longer fits the listing', () => {
    expect(usableBadgeUrl('https://sureconnect.ai/featured-on', SITE)).toBe('https://sureconnect.ai/featured-on')
    expect(usableBadgeUrl('https://sureconnect.ai/featured-on', 'https://other.com')).toBeNull()
    expect(usableBadgeUrl(null, SITE)).toBeNull()
  })
})
