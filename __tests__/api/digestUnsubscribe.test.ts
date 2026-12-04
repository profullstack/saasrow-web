import { describe, it, expect, vi } from 'vitest'

vi.mock('@/lib/digestPrefs', async () => {
  const real = await vi.importActual<typeof import('@/lib/digestPrefs')>('@/lib/digestPrefs')
  return { ...real, setDigestSubscribed: vi.fn(async () => 'unsubscribed') }
})

import { GET, POST } from '../../app/api/digest/unsubscribe/route'

const T = 'b'.repeat(48)

describe('digest unsubscribe route', () => {
  it('GET redirects to the preferences page with a relative Location', async () => {
    const res = await GET(new Request(`http://0.0.0.0:3000/api/digest/unsubscribe?t=${T}`))
    expect(res.status).toBe(303)
    expect(res.headers.get('Location')).toBe(`/digest?t=${T}&unsubscribe=1`)
  })
  it('POST (one-click) unsubscribes', async () => {
    const res = await POST(new Request(`http://x/api/digest/unsubscribe?t=${T}`, { method: 'POST', body: 'List-Unsubscribe=One-Click' }))
    expect(res.status).toBe(200)
  })
  it('POST rejects a bad token', async () => {
    const res = await POST(new Request('http://x/api/digest/unsubscribe?t=zz', { method: 'POST' }))
    expect(res.status).toBe(400)
  })
})
