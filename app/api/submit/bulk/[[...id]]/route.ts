import { nextRoute } from '@profullstack/bulk-submit/next'
import { getBulk, identifyBulk } from '@/lib/bulk'
import { siteUrl } from '@/lib/structuredData'

// POST /api/submit/bulk            { "domains": "..." } (or text/plain, or a form field) -> 202 { batchId, ... }
// GET  /api/submit/bulk/{batchId}  progress as JSON; ?stream=1 (or Accept: text/event-stream) for SSE
// The paste page is /submit/bulk; GET on the bare path redirects there.
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

let route: ReturnType<typeof nextRoute> | null = null
const handlers = () =>
  (route ??= nextRoute(getBulk(), {
    basePath: '/api/submit/bulk',
    identify: identifyBulk,
    page: false,
  }))

export async function GET(req: Request) {
  if (new URL(req.url).pathname.replace(/\/$/, '') === '/api/submit/bulk') {
    return new Response(null, { status: 307, headers: { location: '/submit/bulk' } })
  }
  return handlers().GET(req)
}

/**
 * The package builds statusUrl/streamUrl from the request's own origin, which
 * behind the proxy is the container's (https://0.0.0.0:3000). Rewrite them to
 * the public site so the CLI and API callers can follow them.
 */
export async function POST(req: Request) {
  const res = await handlers().POST(req)
  if (res.status !== 202) return res
  const body = (await res.json()) as Record<string, unknown>
  const base = `${siteUrl()}/api/submit/bulk/${encodeURIComponent(String(body.batchId))}`
  return Response.json({ ...body, statusUrl: base, streamUrl: `${base}?stream=1` }, { status: 202, headers: { 'cache-control': 'no-store' } })
}
