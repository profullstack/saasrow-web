import { renewalRetiredResponse } from '../_shared/renewalRetired.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Client-Info, Apikey',
}

// Free listings do not expire any more; see _shared/renewalRetired.ts.
Deno.serve((req: Request) => {
  const { status, body } = renewalRetiredResponse(req.method)
  return new Response(body ? JSON.stringify(body) : null, {
    status,
    headers: body ? { ...corsHeaders, 'Content-Type': 'application/json' } : corsHeaders,
  })
})
