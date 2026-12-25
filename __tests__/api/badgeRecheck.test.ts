import { describe, it, expect, vi, beforeEach } from 'vitest'

const m = vi.hoisted(() => ({
  ok: true,
  checkBadge: vi.fn(async (row: { id: string }) => ({ verified: true, reachable: true, status: 'pending', id: row.id })),
  in: vi.fn(async (_c: string, ids: string[]) => ({ data: ids.map((id) => ({ id, url: 'https://acme.test' })), error: null })),
}))
vi.mock('@/lib/adminAuth', async () => ({
  validateAdminToken: async () => ({ ok: m.ok }),
  adminTokenFromRequest: () => 't',
  jsonResponse: (b: unknown, status = 200) => new Response(JSON.stringify(b), { status }),
  unauthorized: () => new Response('{}', { status: 401 }),
}))
vi.mock('@/lib/badge', () => ({ checkBadge: m.checkBadge }))
vi.mock('@/lib/supabaseAdmin', () => ({ getSupabaseAdmin: () => ({ from: () => ({ select: () => ({ in: m.in }) }) }) }))

import { POST } from '../../app/api/admin/badge-recheck/route'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const post = (body: unknown) => POST(new Request('http://x/', { method: 'POST', body: JSON.stringify(body) }))

describe('admin badge recheck', () => {
  beforeEach(() => {
    m.ok = true
    m.checkBadge.mockClear()
  })

  it('checks each listing once and returns where it stands now', async () => {
    const res = await post({ ids: [id(1), id(2), id(1)] })
    expect(res.status).toBe(200)
    const { results } = await res.json()
    expect(results.map((r: { id: string }) => r.id)).toEqual([id(1), id(2)])
    expect(results[0].status).toBe('pending')
    expect(m.checkBadge).toHaveBeenCalledTimes(2)
  })
  it('one failed check does not lose the others', async () => {
    m.checkBadge.mockRejectedValueOnce(new Error('boom'))
    const { results } = await (await post({ ids: [id(1), id(2)] })).json()
    expect(results[0]).toEqual({ id: id(1), error: 'The check failed' })
    expect(results[1].verified).toBe(true)
  })
  it('fetches nothing without an admin session', async () => {
    m.ok = false
    expect((await post({ ids: [id(1)] })).status).toBe(401)
    expect(m.checkBadge).not.toHaveBeenCalled()
  })
  it('refuses no ids, bad ids and too many', async () => {
    for (const ids of [undefined, [], ['x'], [1], Array.from({ length: 11 }, (_, i) => id(i))]) {
      expect((await post({ ids })).status).toBe(400)
    }
    expect(m.checkBadge).not.toHaveBeenCalled()
  })
})
