import { getSupabaseAdmin } from '@/lib/supabaseAdmin'
import { publicStorageUrl } from '@/lib/publicStorageUrl'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url)
    const submissionId = searchParams.get('submissionId') ?? ''

    const supabase = getSupabaseAdmin()
    const { data, error } = await supabase
      .from('submission_screenshots')
      .select('*')
      .eq('submission_id', submissionId)
      .order('captured_at', { ascending: true })

    if (error) throw error

    // Rows written by the self-hosted edge functions before 2026-12-04 carry
    // the Docker-internal gateway (http://api-gw:8000); serve the public host.
    const base = process.env.NEXT_PUBLIC_SUPABASE_URL ?? null
    const rows = (data ?? []).map((r: { screenshot_url: string }) => ({
      ...r,
      screenshot_url: publicStorageUrl(r.screenshot_url, base),
    }))

    return new Response(JSON.stringify({ data: rows }), {
      headers: { 'Content-Type': 'application/json' },
    })
  } catch (error) {
    return new Response(JSON.stringify({ error: String(error) }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    })
  }
}
