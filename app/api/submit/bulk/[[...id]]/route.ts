import { nextRoute } from '@profullstack/bulk-submit/next'
import { getBulk, identifyBulk } from '@/lib/bulk'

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

export async function POST(req: Request) {
  return handlers().POST(req)
}
