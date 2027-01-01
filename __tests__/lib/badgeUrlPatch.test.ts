import { describe, it, expect, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabaseAdmin', () => ({ getSupabaseAdmin: vi.fn() }))

describe('badgeUrlPatch', () => {
  const current = { url: 'https://sureconnect.ai', badge_url: null as string | null }

  it('sets a valid override and queues a re-check', async () => {
    const { badgeUrlPatch } = await import('@/lib/listings')
    expect(badgeUrlPatch(current, { badge_url: 'https://sureconnect.ai/featured-on' })).toEqual({
      badge_url: 'https://sureconnect.ai/featured-on',
      badge_checked_at: null,
    })
  })

  it('rejects a foreign domain with a 400', async () => {
    const { badgeUrlPatch } = await import('@/lib/listings')
    expect(() => badgeUrlPatch(current, { badge_url: 'https://example.com/featured-on' })).toThrow(/sureconnect\.ai/)
  })

  it('checks against the website as it will be after the update', async () => {
    const { badgeUrlPatch } = await import('@/lib/listings')
    expect(badgeUrlPatch(current, { url: 'https://acme.com', badge_url: 'https://acme.com/f' })).toEqual({ badge_url: 'https://acme.com/f', badge_checked_at: null })
    expect(() => badgeUrlPatch(current, { url: 'https://acme.com', badge_url: 'https://sureconnect.ai/f' })).toThrow()
  })

  it('drops an override the new website no longer covers, keeps one it does', async () => {
    const { badgeUrlPatch } = await import('@/lib/listings')
    const set = { url: 'https://sureconnect.ai', badge_url: 'https://sureconnect.ai/featured-on' }
    expect(badgeUrlPatch(set, { url: 'https://acme.com' })).toEqual({ badge_url: null, badge_checked_at: null })
    expect(badgeUrlPatch(set, { url: 'https://www.sureconnect.ai/app' })).toEqual({})
    expect(badgeUrlPatch(set, { badge_url: 'https://sureconnect.ai/featured-on' })).toEqual({ badge_url: 'https://sureconnect.ai/featured-on' })
    expect(badgeUrlPatch(set, {})).toEqual({})
  })
})
