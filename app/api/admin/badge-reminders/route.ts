import { getSupabaseAdmin } from '@/lib/supabaseAdmin'
import { validateAdminToken, adminTokenFromRequest, jsonResponse, unauthorized } from '@/lib/adminAuth'

export const dynamic = 'force-dynamic'

/** Where every owner with a listing waiting for its badge stands in the reminder schedule. */
export async function GET(req: Request) {
  const { ok } = await validateAdminToken(adminTokenFromRequest(req))
  if (!ok) return unauthorized()
  const { data, error } = await getSupabaseAdmin().rpc('badge_reminder_overview')
  if (error) return jsonResponse({ error: error.message }, 500)
  return jsonResponse(data)
}
