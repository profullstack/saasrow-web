import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

// An in-memory `users` table with the query shapes coinpaySignin uses.
type U = { id: string; email: string; coinpay_sub: string | null }
let USERS: U[] = []
let nextId = 1
vi.mock('@/lib/supabaseAdmin', () => ({
  getSupabaseAdmin: () => ({
    from: () => {
      const where: [string, unknown][] = []
      let isNull: string | null = null
      let patch: Partial<U> | null = null
      let insert: Partial<U> | null = null
      const match = (u: U) => where.every(([k, v]) => (u as any)[k] === v) && (!isNull || (u as any)[isNull] == null)
      const q: any = {
        select: () => q,
        eq: (k: string, v: unknown) => (where.push([k, v]), q),
        is: (k: string) => {
          isNull = k
          if (patch) {
            for (const u of USERS.filter(match)) Object.assign(u, patch)
            return Promise.resolve({ error: null })
          }
          return q
        },
        update: (p: Partial<U>) => ((patch = p), q),
        insert: (row: Partial<U>) => ((insert = row), q),
        maybeSingle: async () => ({ data: USERS.find(match) ?? null, error: null }),
        single: async () => {
          if (insert) {
            if (insert.coinpay_sub && USERS.some((u) => u.coinpay_sub === insert!.coinpay_sub)) return { data: null, error: { message: 'duplicate' } }
            const u = { id: `u${nextId++}`, email: insert.email!, coinpay_sub: insert.coinpay_sub ?? null }
            USERS.push(u)
            return { data: { id: u.id, email: u.email }, error: null }
          }
          const u = USERS.find(match)
          return { data: u ? { id: u.id, email: u.email } : null, error: u ? null : { message: 'none' } }
        },
      }
      return q
    },
  }),
}))

import { accountForCoinpay, CoinpayLinkError, flowCookie, placeholderEmail, readFlowCookie, safeReturnPath } from '@/lib/coinpaySignin'

beforeEach(() => {
  USERS = [{ id: 'victim', email: 'victim@example.com', coinpay_sub: null }]
  nextId = 1
})

describe('accountForCoinpay', () => {
  it('creates a placeholder-email account for a new sub, never the account that shares the CoinPay email', async () => {
    const a = await accountForCoinpay('sub-attacker')
    expect(a.id).not.toBe('victim')
    expect(a.email).toBe('sub-attacker@coinpay.saasrow.invalid')
    // the same sub signs in to the same account again
    expect((await accountForCoinpay('sub-attacker')).id).toBe(a.id)
    expect(USERS.find((u) => u.id === 'victim')!.coinpay_sub).toBeNull()
  })

  it('links to the signed-in account in link mode, and refuses a sub another account holds', async () => {
    const me = await accountForCoinpay('sub-1', { id: 'victim' })
    expect(me.id).toBe('victim')
    expect(USERS.find((u) => u.id === 'victim')!.coinpay_sub).toBe('sub-1')
    USERS.push({ id: 'other', email: 'o@example.com', coinpay_sub: null })
    await expect(accountForCoinpay('sub-1', { id: 'other' })).rejects.toBeInstanceOf(CoinpayLinkError)
  })
})

describe('helpers', () => {
  it('only returns to same-site paths', () => {
    expect(safeReturnPath('/featured?x=1')).toBe('/featured?x=1')
    for (const bad of ['https://evil.test/', '//evil.test', '/\\evil.test', 'featured', '', null]) expect(safeReturnPath(bad)).toBe('/')
  })
  it('placeholder emails are undeliverable and per-sub', () => {
    expect(placeholderEmail('AbC-123')).toBe('abc-123@coinpay.saasrow.invalid')
  })
  it('the flow cookie round-trips and is Lax, HttpOnly, Secure, scoped to the callback', () => {
    const c = flowCookie({ state: 's', nonce: 'n', verifier: 'v', mode: 'signin', ret: '/' })
    expect(c).toContain('HttpOnly')
    expect(c).toContain('Secure')
    expect(c).toContain('SameSite=Lax')
    expect(c).toContain('Path=/api/v1/coinpay/oauth/callback')
    const req = new Request('https://x.test/api/v1/coinpay/oauth/callback', { headers: { cookie: c.split(';')[0] } })
    expect(readFlowCookie(req)).toEqual({ state: 's', nonce: 'n', verifier: 'v', mode: 'signin', ret: '/' })
  })
})
