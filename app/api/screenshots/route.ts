import { getSupabaseAdmin } from '@/lib/supabaseAdmin'
import { publicStorageUrl } from '@/lib/publicStorageUrl'
import { ADULT_HEADERS, requireAdultAccess } from '@/lib/adult'
import { errorToResponse } from '@/lib/publicApi'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url)
    const submissionId = searchParams.get('submissionId') ?? ''

    const supabase = getSupabaseAdmin()
    const { data: listing } = await supabase
      .from('software_submissions')
      .select('status')
      .eq('id', submissionId)
      .maybeSingle()
    const adult = listing?.status === 'adult'
    if (adult) await requireAdultAccess(req)

    const { data, error } = await supabase
      .from('submission_screenshots')
      .select('*')
      .eq('submission_id', submissionId)
      .order('captured_at', { ascending: true })

    if (error) throw error

    // Rows written by the self-hosted edge functions before 2026-12-04 carry
    // the Docker-internal gateway (http://api-gw:8000); serve the public host.
    const base = process.env.NEXT_PUBLIC_SUPABASE_URL ?? null
    const rows = adult
      ? await Promise.all((data ?? []).map(async (r: { storage_path: string; page_url: string; screenshot_url: string }) => {
          const { data: signed, error: signError } = await supabase.storage
            .from('adult-submission-screenshots')
            .createSignedUrl(r.storage_path, 300)
          if (signError || !signed?.signedUrl) throw signError ?? new Error('Could not sign adult screenshot')
          return { ...r, screenshot_url: signed.signedUrl }
        }))
      : (data ?? []).map((r: { screenshot_url: string }) => ({
          ...r,
          screenshot_url: publicStorageUrl(r.screenshot_url, base),
        }))

    return new Response(JSON.stringify({ data: rows }), {
      headers: { 'Content-Type': 'application/json', ...(adult ? ADULT_HEADERS : {}) },
    })
  } catch (error) {
    const response = errorToResponse(error, 'api/screenshots')
    response.headers.set('X-Robots-Tag', 'noindex, nofollow')
    response.headers.set('Cache-Control', 'private, no-store')
    return response
  }
}
