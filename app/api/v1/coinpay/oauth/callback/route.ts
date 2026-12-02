import { finishSignIn, sameState } from '@profullstack/coinpay-onboard/oauth'
import { createApiKey } from '@/lib/apiAuth'
import { accountForCoinpay, clearFlowCookie, CoinpayLinkError, coinpayConfig, readFlowCookie, safeReturnPath } from '@/lib/coinpaySignin'
import { setMemberCookie } from '@/lib/memberSession'

export const dynamic = 'force-dynamic'

/** Back from CoinPay: check state, finish the code exchange (id_token + userinfo checked), bind by sub, sign in. */
export async function GET(req: Request) {
  const u = new URL(req.url)
  const flow = readFlowCookie(req)
  const back = (path: string, extra: Record<string, string>, cookies: string[]) => {
    const to = new URL(safeReturnPath(path), u.origin)
    for (const [k, v] of Object.entries(extra)) to.searchParams.set(k, v)
    const h = new Headers({ Location: to.pathname + to.search, 'Cache-Control': 'no-store' })
    for (const c of cookies) h.append('Set-Cookie', c)
    return new Response(null, { status: 302, headers: h })
  }
  const cfg = coinpayConfig()
  if (!cfg) return new Response('Sign in with CoinPay is not set up here', { status: 404 })
  const ret = flow?.ret || '/'
  if (u.searchParams.get('error')) return back(ret, { signin_error: 'coinpay_denied' }, [clearFlowCookie()])
  const code = u.searchParams.get('code')
  if (!flow || !code || !sameState(flow.state, u.searchParams.get('state'))) {
    return back(ret, { signin_error: 'coinpay_state' }, [clearFlowCookie()])
  }
  try {
    const { sub } = await finishSignIn({
      code,
      verifier: flow.verifier,
      nonce: flow.nonce,
      clientId: cfg.clientId,
      clientSecret: cfg.clientSecret,
      redirectUri: cfg.redirectUri,
      base: cfg.issuer,
    })
    const user = await accountForCoinpay(sub, flow.mode === 'link' && flow.uid ? { id: flow.uid } : null)
    const created = await createApiKey(user.id, 'Website')
    return back(ret, { signed_in: 'coinpay' }, [clearFlowCookie(), setMemberCookie({ apiKey: created.api_key })])
  } catch (error) {
    if (error instanceof CoinpayLinkError) return back(ret, { signin_error: 'coinpay_linked_elsewhere' }, [clearFlowCookie()])
    console.error('coinpay callback', error instanceof Error ? error.message : error)
    return back(ret, { signin_error: 'coinpay_failed' }, [clearFlowCookie()])
  }
}
