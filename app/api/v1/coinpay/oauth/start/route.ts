import { authorizeUrl, pkce, randomToken, SIGN_IN_SCOPES } from '@profullstack/coinpay-onboard/oauth'
import { authenticate } from '@/lib/apiAuth'
import { coinpayConfig, flowCookie, safeReturnPath } from '@/lib/coinpaySignin'

export const dynamic = 'force-dynamic'

/**
 * GET /api/v1/coinpay/oauth/start?return=/path[&mode=link]: off to CoinPay.
 * mode=link attaches CoinPay to the account you are signed in to (the member
 * cookie plus X-Saasrow-Member is not available on a navigation, so a link is
 * started by a fetch: POST with the header returns the URL to go to).
 */
function begin(mode: 'signin' | 'link', returnTo: string, userId: string | null): Response {
  const cfg = coinpayConfig()
  if (!cfg) return new Response('Sign in with CoinPay is not set up here', { status: 404 })
  const state = randomToken()
  const nonce = randomToken()
  const { verifier, challenge } = pkce()
  const url = authorizeUrl({ clientId: cfg.clientId, redirectUri: cfg.redirectUri, state, nonce, challenge, scopes: SIGN_IN_SCOPES, base: cfg.issuer })
  const cookie = flowCookie({ state, nonce, verifier, mode, ret: returnTo, ...(userId ? { uid: userId } : {}) })
  return new Response(null, { status: 302, headers: { Location: url, 'Set-Cookie': cookie, 'Cache-Control': 'no-store' } })
}

export function GET(req: Request) {
  const u = new URL(req.url)
  return begin('signin', safeReturnPath(u.searchParams.get('return')), null)
}

/** Link CoinPay to the signed-in account: answers {url} to navigate to, with the flow cookie set. */
export async function POST(req: Request) {
  const principal = await authenticate(req)
  if (!principal) return Response.json({ error: 'Sign in first to link CoinPay' }, { status: 401 })
  const body = (await req.json().catch(() => ({}))) as { return?: unknown }
  const res = begin('link', safeReturnPath(body.return), principal.userId)
  if (res.status !== 302) return res
  return Response.json({ url: res.headers.get('location') }, { headers: { 'Set-Cookie': res.headers.get('set-cookie')!, 'Cache-Control': 'no-store' } })
}
