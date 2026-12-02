// Sign in with CoinPay (OAuth 2.1: authorization code + PKCE S256 + state + nonce),
// through @profullstack/coinpay-onboard/oauth, which checks the id_token (issuer,
// audience, expiry, nonce) and that userinfo's `sub` matches.
//
// STANDING rule: the account is bound to the CoinPay `sub` only. The CoinPay email
// is unverified contact information: it never finds, links or creates an account
// by itself. CoinPay is linked to an existing account only while its owner is
// signed in to it (mode "link").

import { getSupabaseAdmin } from '@/lib/supabaseAdmin'

export const COINPAY_CALLBACK_PATH = '/api/v1/coinpay/oauth/callback'
export const OAUTH_COOKIE = 'saasrow_coinpay_oauth'
/** The flow cookie lives ten minutes: long enough to sign in at CoinPay, not to be replayed later. */
export const OAUTH_COOKIE_MAX_AGE = 600

export type CoinpayConfig = { clientId: string; clientSecret: string; issuer: string; redirectUri: string }

export function siteOrigin(): string {
  return (process.env.SITE_URL || process.env.NEXT_PUBLIC_SITE_URL || 'https://saasrow.pwa.pit.world').replace(/\/$/, '')
}

/** The CoinPay OAuth client, or null when this deploy has none (the button stays hidden). */
export function coinpayConfig(): CoinpayConfig | null {
  const clientId = (process.env.COINPAY_OAUTH_CLIENT_ID || '').trim()
  const clientSecret = (process.env.COINPAY_OAUTH_CLIENT_SECRET || '').trim()
  if (!clientId || !clientSecret) return null
  const issuer = (process.env.COINPAY_OAUTH_ISSUER || 'https://coinpayportal.com').replace(/\/$/, '')
  return { clientId, clientSecret, issuer, redirectUri: `${siteOrigin()}${COINPAY_CALLBACK_PATH}` }
}

/** A same-site path to return to after sign-in; anything else becomes "/". */
export function safeReturnPath(raw: unknown): string {
  const p = typeof raw === 'string' ? raw.trim() : ''
  if (!p.startsWith('/') || p.startsWith('//') || p.startsWith('/\\') || p.length > 512) return '/'
  return p
}

/** The address a CoinPay-only account carries: not deliverable, unique per sub, never a real person's address. */
export function placeholderEmail(sub: string): string {
  return `${sub.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 64) || 'user'}@coinpay.saasrow.invalid`
}

export class CoinpayLinkError extends Error {}

/**
 * The account for a CoinPay `sub`. `linkTo` (the signed-in user, mode "link")
 * attaches the sub to that account when no other account holds it.
 */
export async function accountForCoinpay(sub: string, linkTo?: { id: string } | null): Promise<{ id: string; email: string }> {
  if (!sub) throw new Error('CoinPay returned no subject')
  const supabase = getSupabaseAdmin()
  const { data: owner, error } = await supabase.from('users').select('id, email').eq('coinpay_sub', sub).maybeSingle()
  if (error) throw new Error(`coinpay account lookup failed: ${error.message}`)

  if (linkTo) {
    if (owner && owner.id !== linkTo.id) throw new CoinpayLinkError('That CoinPay account is already linked to another SaaSRow account')
    if (!owner) {
      const { error: linkError } = await supabase.from('users').update({ coinpay_sub: sub }).eq('id', linkTo.id).is('coinpay_sub', null)
      if (linkError) throw new Error(`coinpay link failed: ${linkError.message}`)
    }
    const { data: me } = await supabase.from('users').select('id, email').eq('id', linkTo.id).single()
    return me as { id: string; email: string }
  }

  if (owner) return owner as { id: string; email: string }
  const { data: created, error: insertError } = await supabase
    .from('users')
    .insert({ email: placeholderEmail(sub), coinpay_sub: sub })
    .select('id, email')
    .single()
  if (insertError) {
    // A concurrent first sign-in for the same sub won the insert.
    const { data: again } = await supabase.from('users').select('id, email').eq('coinpay_sub', sub).maybeSingle()
    if (again) return again as { id: string; email: string }
    throw new Error(`coinpay account create failed: ${insertError.message}`)
  }
  return created as { id: string; email: string }
}

/** The flow cookie: state, nonce, PKCE verifier, mode and return path, until the callback. Lax: CoinPay's redirect back is a cross-site navigation. */
export function flowCookie(value: Record<string, string>, maxAge = OAUTH_COOKIE_MAX_AGE): string {
  const v = encodeURIComponent(Buffer.from(JSON.stringify(value)).toString('base64url'))
  return `${OAUTH_COOKIE}=${v}; Path=${COINPAY_CALLBACK_PATH}; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`
}

export function clearFlowCookie(): string {
  return `${OAUTH_COOKIE}=; Path=${COINPAY_CALLBACK_PATH}; Max-Age=0; HttpOnly; Secure; SameSite=Lax`
}

export function readFlowCookie(req: Request): Record<string, string> | null {
  const raw = (req.headers.get('cookie') || '')
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${OAUTH_COOKIE}=`))
  if (!raw) return null
  try {
    const v = JSON.parse(Buffer.from(decodeURIComponent(raw.slice(OAUTH_COOKIE.length + 1)), 'base64url').toString('utf8'))
    return v && typeof v === 'object' ? (v as Record<string, string>) : null
  } catch {
    return null
  }
}
