import { describe, it, expect } from 'vitest'
import { networkPromo, withPromo } from '../../supabase/functions/_shared/networkPromo'
import { badgeEmail, type BadgeEmailKind } from '../../supabase/functions/_shared/badgeEmail'

const LINK = 'https://submitfleet.pwa.pit.world/?ref=CG56ZK1J'

describe('networkPromo', () => {
  it('puts SubmitFleet, with the referral link, right after built.indie and pwamart for everyone', async () => {
    for (const seed of [undefined, 'a@acme.test', 'someone@else.test']) {
      const p = await networkPromo(seed)
      expect(p.items.slice(0, 3).map((i) => i.id)).toEqual(['built.indie.pit.world', 'pwamart.com', 'submitfleet.pwa.pit.world'])
      for (const part of [p.text, p.markdown, p.html]) expect(part).toContain(LINK)
    }
  })
  it('is in every badge email, pending ones included', async () => {
    const listing = { id: '3f2b8c1e-7a4d-4e9b-9c55-0d1e2f3a4b5c', title: 'Acme', url: 'https://acme.test' }
    for (const kind of ['submitted', 'notice', 'required', 'live'] as BadgeEmailKind[]) {
      const m = await badgeEmail(kind, listing, 'https://saasrow.pwa.pit.world')
      expect(m.html).toContain(LINK)
      expect(m.text).toContain(LINK)
    }
  })
  it('goes under a newsletter without touching its text', async () => {
    expect(withPromo('Hello', { markdown: 'P' })).toBe('Hello\n\n---\n\nP')
  })
})
