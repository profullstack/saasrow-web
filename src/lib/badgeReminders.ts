import 'server-only'
import { getSupabaseAdmin } from '@/lib/supabaseAdmin'
import { isDigestToken, maskEmail } from '@/lib/digestPrefs'

/**
 * Badge reminder opt-out (migration 20261217190000). As with the weekly digest,
 * the random token in the email's links is the only credential.
 */

export type ReminderStatus = 'active' | 'unsubscribed' | 'suppressed'

export const isReminderToken = isDigestToken

export async function getReminderPrefs(token: string): Promise<{ email: string; status: ReminderStatus } | null> {
  if (!isReminderToken(token)) return null
  const { data } = await getSupabaseAdmin().from('badge_reminders').select('email, status').eq('token', token).maybeSingle()
  return data ? { email: maskEmail(data.email), status: data.status as ReminderStatus } : null
}

/** Turn reminders on or off. Returns the new status, or null for an unknown token. */
export async function setReminders(token: string, on: boolean): Promise<ReminderStatus | null> {
  if (!isReminderToken(token)) return null
  const { data, error } = await getSupabaseAdmin()
    .from('badge_reminders')
    .update({ status: on ? 'active' : 'unsubscribed', status_reason: on ? 'resubscribed' : 'unsubscribed', status_at: new Date().toISOString() })
    .eq('token', token)
    .select('status')
    .maybeSingle()
  if (error) throw new Error(error.message)
  return data ? (data.status as ReminderStatus) : null
}
