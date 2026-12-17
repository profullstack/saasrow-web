import { describe, it, expect, vi, beforeEach } from 'vitest'

const setReminders = vi.hoisted(() => vi.fn(async (_t: string, on: boolean) => (on ? 'active' : 'unsubscribed')))
vi.mock('@/lib/badgeReminders', () => ({
  isReminderToken: (t: unknown) => typeof t === 'string' && /^[0-9a-f]{48}$/.test(t),
  getReminderPrefs: vi.fn(async () => ({ email: 'a***@acme.test', status: 'active' })),
  setReminders,
}))

import { GET, POST } from '../../app/api/badge-reminders/unsubscribe/route'
import { POST as savePrefs } from '../../app/api/badge-reminders/preferences/route'

const T = 'b'.repeat(48)
const at = (t: string) => `http://0.0.0.0:3000/api/badge-reminders/unsubscribe?t=${t}`

describe('badge reminder unsubscribe', () => {
  beforeEach(() => setReminders.mockClear())

  it('POST (one-click) unsubscribes', async () => {
    const res = await POST(new Request(at(T), { method: 'POST', body: 'List-Unsubscribe=One-Click' }))
    expect(res.status).toBe(200)
    expect(setReminders).toHaveBeenCalledWith(T, false)
  })
  it('GET changes nothing and goes to the page', async () => {
    const res = await GET(new Request(at(T)))
    expect(res.headers.get('Location')).toBe(`/badge-reminders?t=${T}&unsubscribe=1`)
    expect(setReminders).not.toHaveBeenCalled()
  })
  it('POST rejects a bad token', async () => {
    expect((await POST(new Request(at('zz'), { method: 'POST' }))).status).toBe(400)
  })
  it('the page can turn them back on', async () => {
    const res = await savePrefs(new Request('http://x/', { method: 'POST', body: JSON.stringify({ t: T, subscribed: true }) }))
    expect(await res.json()).toEqual({ status: 'active' })
  })
})
