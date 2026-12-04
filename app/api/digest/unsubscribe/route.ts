import { setDigestSubscribed, isDigestToken } from '@/lib/digestPrefs'

export const dynamic = 'force-dynamic'

/**
 * RFC 8058 one-click unsubscribe for the weekly digest. Mail clients POST
 * `List-Unsubscribe=One-Click` here with no confirmation step, so POST
 * unsubscribes at once. A GET (the footer link, or a link scanner) goes to the
 * preferences page, which unsubscribes in the browser and offers the toggle.
 */
export async function POST(req: Request) {
  const t = new URL(req.url).searchParams.get('t') ?? ''
  if (!isDigestToken(t)) return new Response('Unknown link', { status: 400 })
  const status = await setDigestSubscribed(t, false)
  if (!status) return new Response('Unknown link', { status: 404 })
  return new Response('Unsubscribed from the SaaSRow weekly digest.', { status: 200 })
}

export async function GET(req: Request) {
  // Relative Location: behind the proxy req.url is the container origin (0.0.0.0:3000).
  const t = new URL(req.url).searchParams.get('t') ?? ''
  const qs = new URLSearchParams()
  if (isDigestToken(t)) qs.set('t', t)
  qs.set('unsubscribe', '1')
  return new Response(null, { status: 303, headers: { Location: `/digest?${qs}` } })
}
