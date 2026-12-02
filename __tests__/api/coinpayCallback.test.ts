import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
const { finishSignIn, accountForCoinpay } = vi.hoisted(() => ({
  finishSignIn: vi.fn(),
  accountForCoinpay: vi.fn(async (sub: string) => ({ id: `acct-${sub}`, email: `${sub}@coinpay.saasrow.invalid` })),
}))
vi.mock('@profullstack/coinpay-onboard/oauth', async (orig) => ({ ...(await orig<object>()), finishSignIn }))
vi.mock('@/lib/apiAuth', () => ({ createApiKey: vi.fn(async () => ({ api_key: 'sr_live_key' })), authenticate: vi.fn(async () => null) }))
vi.mock('@/lib/coinpaySignin', async (orig) => ({ ...(await orig<object>()), accountForCoinpay }))

import { flowCookie } from '@/lib/coinpaySignin'
import { GET as callback } from '../../app/api/v1/coinpay/oauth/callback/route'
import { GET as start } from '../../app/api/v1/coinpay/oauth/start/route'

const ORIGIN = 'https://saasrow.pwa.pit.world'
const withFlow = (qs: string, flow: Record<string, string>) =>
  new Request(`${ORIGIN}/api/v1/coinpay/oauth/callback?${qs}`, { headers: { cookie: flowCookie(flow).split(';')[0] } })

beforeEach(() => {
  process.env.COINPAY_OAUTH_CLIENT_ID = 'cid'
  process.env.COINPAY_OAUTH_CLIENT_SECRET = 'csecret'
  finishSignIn.mockReset()
  accountForCoinpay.mockClear()
})

describe('start', () => {
  it('redirects to CoinPay with PKCE, state and nonce, and sets the flow cookie', async () => {
    const res = start(new Request(`${ORIGIN}/api/v1/coinpay/oauth/start?return=/featured`))
    expect(res.status).toBe(302)
    const to = new URL(res.headers.get('location')!)
    expect(to.origin).toBe('https://coinpayportal.com')
    expect(to.searchParams.get('code_challenge_method')).toBe('S256')
    expect(to.searchParams.get('redirect_uri')).toBe(`${ORIGIN}/api/v1/coinpay/oauth/callback`)
    expect(to.searchParams.get('state')).toBeTruthy()
    expect(to.searchParams.get('nonce')).toBeTruthy()
    expect(res.headers.get('set-cookie')).toContain('saasrow_coinpay_oauth=')
  })
  it('is a 404 when no client is configured', () => {
    delete process.env.COINPAY_OAUTH_CLIENT_ID
    expect(start(new Request(`${ORIGIN}/api/v1/coinpay/oauth/start`)).status).toBe(404)
  })
})

describe('callback', () => {
  const flow = { state: 'st', nonce: 'nn', verifier: 'vv', mode: 'signin', ret: '/featured' }

  it('a wrong state never reaches the token exchange', async () => {
    const res = await callback(withFlow('code=c&state=WRONG', flow))
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe('/featured?signin_error=coinpay_state')
    expect(finishSignIn).not.toHaveBeenCalled()
  })

  it('signs in by sub: member cookie set, back to the page with the marker', async () => {
    finishSignIn.mockResolvedValue({ sub: 'cp-sub-1', email: 'victim@example.com' })
    const res = await callback(withFlow('code=c&state=st', flow))
    expect(finishSignIn).toHaveBeenCalledWith(expect.objectContaining({ code: 'c', verifier: 'vv', nonce: 'nn', clientId: 'cid', clientSecret: 'csecret' }))
    // bound by sub; the (unverified) email is never passed on
    expect(accountForCoinpay).toHaveBeenCalledWith('cp-sub-1', null)
    expect(res.headers.get('location')).toBe('/featured?signed_in=coinpay')
    const cookies = res.headers.getSetCookie()
    expect(cookies.some((c) => c.startsWith('saasrow_member=sr_live_key'))).toBe(true)
    expect(cookies.some((c) => c.startsWith('saasrow_coinpay_oauth=;'))).toBe(true)
  })

  it('CoinPay errors and failed exchanges come back as a sign-in error, not a 500', async () => {
    expect((await callback(withFlow('error=access_denied&state=st', flow))).headers.get('location')).toBe('/featured?signin_error=coinpay_denied')
    finishSignIn.mockRejectedValue(new Error('id_token nonce mismatch'))
    expect((await callback(withFlow('code=c&state=st', flow))).headers.get('location')).toBe('/featured?signin_error=coinpay_failed')
  })
})
