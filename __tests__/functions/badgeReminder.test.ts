import { describe, it, expect } from 'vitest'
import { badgeReminder, SHOWN_MAX } from '../../supabase/functions/_shared/badgeReminder'

const SITE = 'https://saasrow.pwa.pit.world'
const TOKEN = 'a'.repeat(48)
const UNSUB = `${SITE}/api/badge-reminders/unsubscribe?t=${TOKEN}`
const listing = (n: number, status = 'badge_required') => ({
  id: `3f2b8c1e-7a4d-4e9b-9c55-0d1e2f3a4b${String(n).padStart(2, '0')}`,
  title: `Acme ${n}`,
  url: `https://acme${n}.test`,
  status,
  management_token: `tok+${n}`,
  badge_checked_at: '2026-12-16T08:00:00Z',
})
const build = (listings: ReturnType<typeof listing>[]) => badgeReminder({ to: 'a@acme.test', token: TOKEN, listings, siteUrl: `${SITE}/` })

describe('badgeReminder', () => {
  it('one listing: names it, carries its badge, the manage link and when we last looked', async () => {
    const m = await build([listing(1)])
    expect(m.subject).toBe('Reminder: add the SaaSRow badge to list Acme 1')
    expect(m.text).toContain(`${SITE}/for.svg?site=acme1.test`)
    expect(m.html).toContain(`${SITE}/manage/tok%2B1`)
    expect(m.text).toContain('December 16, 2026')
  })

  it('can be left in one click, from the header, the HTML and the text', async () => {
    const m = await build([listing(1)])
    expect(m.headers['List-Unsubscribe']).toBe(`<${UNSUB}>`)
    expect(m.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click')
    expect(m.html).toContain(UNSUB)
    expect(m.text).toContain(UNSUB)
  })

  it('many listings: one email, the first few with HTML and the rest counted', async () => {
    const m = await build(Array.from({ length: SHOWN_MAX + 3 }, (_, i) => listing(i + 1)))
    expect(m.subject).toBe(`Reminder: ${SHOWN_MAX + 3} of your SaaSRow listings need the badge`)
    expect(m.text).toContain('And 3 more')
    expect(m.text).not.toContain(`acme${SHOWN_MAX + 1}.test`)
  })

  it('does not tell an unreviewed submission that the badge alone makes it live', async () => {
    const m = await build([listing(1, 'unverified')])
    expect(m.text).toContain('goes to review')
    expect(m.text).not.toContain('go live')
  })

  it('never turns a listing title into a link', async () => {
    const m = await build([{ ...listing(1), title: 'Acme [x](https://evil.test)' }])
    expect(m.html).not.toContain('href="https://evil.test')
  })
})
