import 'server-only'
import { getSupabaseAdmin } from '@/lib/supabaseAdmin'

/**
 * Weekly digest preferences (migration 20261204120000). A subscriber is found
 * by the random token in their digest links; the token is the only credential,
 * so nothing here ever accepts an email address.
 */

export type DigestStatus = 'subscribed' | 'unsubscribed' | 'suppressed'

export const isDigestToken = (t: unknown): t is string => typeof t === 'string' && /^[0-9a-f]{48}$/.test(t)

/** a***@example.com: enough to recognise, not enough to harvest. */
export function maskEmail(email: string): string {
  const [local, domain] = email.split('@')
  if (!domain) return '***'
  return `${local.slice(0, 1)}***@${domain}`
}

export async function getDigestPrefs(token: string): Promise<{ email: string; status: DigestStatus } | null> {
  if (!isDigestToken(token)) return null
  const { data } = await getSupabaseAdmin().from('digest_subscribers').select('email, status').eq('token', token).maybeSingle()
  return data ? { email: maskEmail(data.email), status: data.status as DigestStatus } : null
}

/** Subscribe or unsubscribe. Returns the new status, or null for an unknown token. */
export async function setDigestSubscribed(token: string, subscribed: boolean): Promise<DigestStatus | null> {
  if (!isDigestToken(token)) return null
  const status: DigestStatus = subscribed ? 'subscribed' : 'unsubscribed'
  const { data } = await getSupabaseAdmin()
    .from('digest_subscribers')
    .update({ status, status_reason: subscribed ? 'resubscribed' : 'unsubscribed', status_at: new Date().toISOString() })
    .eq('token', token)
    .select('status')
    .maybeSingle()
  return data ? (data.status as DigestStatus) : null
}
