// What the old renew-listing endpoint answers now.
//
// Free listings used to expire after 90 days and had a "Renew (Free)" button.
// That endpoint accepted only a paying subscriber's account token, while a
// free owner's manage link carries the listing's own management token, so
// every free owner got 401 "Invalid token" (issue #72). The expiry itself was
// retired on 2026-11-25: a free listing is live while its site links back to
// its SaaSRow page. There is nothing left to renew, so the endpoint says that
// in plain words to any old page or script that still calls it.
//
// Free of Deno and npm imports so vitest can load it.

export const RENEWAL_RETIRED_MESSAGE =
  'Free listings no longer expire, so there is nothing to renew. A free listing stays live for as long as your site links back to its SaaSRow page (the badge). Open your manage page to see the badge and check it.'

export function renewalRetiredResponse(method: string): { status: number; body: Record<string, unknown> | null } {
  if (method === 'OPTIONS') return { status: 200, body: null }
  return {
    status: 410,
    body: { error: RENEWAL_RETIRED_MESSAGE, code: 'renewal_retired', renewed: false, expires_at: null },
  }
}
