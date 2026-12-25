import { describe, it, expect, vi } from 'vitest'
import { paidGuard } from '../../supabase/functions/_shared/paidGuard'

const db = (data: unknown, error: unknown = null) => ({ rpc: vi.fn(async () => ({ data, error })) })

describe('paidGuard', () => {
  it('lets a free listing through', async () => {
    expect(await paidGuard(db(false), 'x', 'reject', undefined)).toBeNull()
  })
  it('refuses a paid one until it is confirmed with a real true', async () => {
    expect(await paidGuard(db(true), 'x', 'reject', undefined)).toMatchObject({ status: 409, body: { code: 'paid_listing' } })
    expect(await paidGuard(db(true), 'x', 'delete', 'true')).toMatchObject({ status: 409 })
    expect(await paidGuard(db(true), 'x', 'delete', true)).toBeNull()
  })
  it('refuses when it cannot tell', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await paidGuard(db(null, { message: 'down' }), 'x', 'reject', undefined)).toMatchObject({ status: 503 })
  })
})
