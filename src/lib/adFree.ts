import 'server-only'
import { getSupabaseAdmin } from './supabaseAdmin'

/**
 * Is this account on a paid listing tier? Featured and Premium members see no
 * ads; visitors and free accounts do. A tier that cannot be read counts as paid,
 * so a member who paid is never shown an ad because of a failed query.
 */
export async function isAdFree(email: string): Promise<boolean> {
  const { data, error } = await getSupabaseAdmin()
    .from('user_tokens')
    .select('tier')
    .ilike('email', email.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`))
  if (error) return true
  return ((data ?? []) as Array<{ tier: string | null }>).some((r) => r.tier === 'featured' || r.tier === 'premium')
}
