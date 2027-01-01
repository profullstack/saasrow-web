import { getSupabaseAdmin } from '@/lib/supabaseAdmin'
import { validateAdminToken, adminTokenFromRequest, jsonResponse, unauthorized } from '@/lib/adminAuth'
import { checkBadge, type BadgeCheckRow } from '@/lib/badge'

export const dynamic = 'force-dynamic'

/** Sites looked at per call. The admin page walks a longer queue in calls of this size. */
const MAX_IDS = 10
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Look for the badge on these listings' sites now, instead of waiting for the
 * background checker. The answer is written the way the checker writes it, so
 * the database trigger moves a listing to the review queue (or live) when the
 * badge is there.
 */
export async function POST(req: Request) {
  const { ok } = await validateAdminToken(adminTokenFromRequest(req))
  if (!ok) return unauthorized()

  const body = (await req.json().catch(() => null)) as { ids?: unknown } | null
  const ids = Array.isArray(body?.ids) ? [...new Set(body.ids)] : []
  if (!ids.length || ids.length > MAX_IDS || !ids.every((id) => typeof id === 'string' && UUID.test(id))) {
    return jsonResponse({ error: `ids must be 1 to ${MAX_IDS} listing ids` }, 400)
  }

  const { data, error } = await getSupabaseAdmin()
    .from('software_submissions')
    .select('id, url, badge_url, badge_verified_at')
    .in('id', ids)
  if (error) return jsonResponse({ error: error.message }, 500)

  const results = await Promise.all(
    ((data ?? []) as BadgeCheckRow[]).map(async (row) => {
      try {
        return { id: row.id, ...(await checkBadge(row)) }
      } catch (err) {
        console.error(`[admin/badge-recheck] ${row.id}: ${(err as Error).message}`)
        return { id: row.id, error: 'The check failed' }
      }
    }),
  )
  return jsonResponse({ results })
}
