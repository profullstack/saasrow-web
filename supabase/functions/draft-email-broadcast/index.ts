// Drafts an email broadcast (subject + markdown body) from the admin's description.
// Admin-only; nothing is sent or stored, the page drops the draft into its form.
//
// c0mpute writes it. Its peer nodes take minutes for a draft, longer than one
// edge request may live, so the first call queues a job and returns {pending, jobId};
// the page re-posts {jobId} until the draft is ready. If c0mpute cannot take the job
// or the job fails, the page gets the reason and the admin can try again.
import { createClient } from 'npm:@supabase/supabase-js@2.76.1'
import { requireAdmin } from '../_shared/adminAuth.ts'
import {
  DRAFT_SYSTEM_PROMPT,
  MAX_DESCRIPTION_LENGTH,
  buildDraftUserPrompt,
  parseDraft,
  type BroadcastAudience,
  type BroadcastDraft,
} from '../_shared/broadcastDraft.ts'
import { c0mputeEnabled, jsonText, pollC0mputeJob, startC0mputeJob } from '../_shared/c0mpute.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Client-Info, Apikey, X-Admin-Token',
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 200, headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  try {
    const supabase = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '')
    const admin = await requireAdmin(req, supabase, corsHeaders)
    if (admin instanceof Response) return admin

    const { description, audience = 'all', subject, content, jobId } = (await req.json()) as {
      description?: string
      audience?: BroadcastAudience
      subject?: string
      content?: string
      jobId?: string
    }
    if (!description || !description.trim()) return json({ error: 'Describe the email you want written' }, 400)
    if (description.length > MAX_DESCRIPTION_LENGTH) {
      return json({ error: `Description is too long (max ${MAX_DESCRIPTION_LENGTH} characters)` }, 400)
    }
    const user = buildDraftUserPrompt(description, audience, { subject, content })

    const failed = (why: string) => json({ error: `AI draft failed: ${why}` }, 502)

    // Poll a running c0mpute job.
    if (jobId) {
      const poll = await pollC0mputeJob(jobId, 20_000)
      if (poll.state === 'pending') return json({ pending: true, jobId, tokens: poll.tokens, provider: 'c0mpute' })
      if (poll.state === 'done') {
        try {
          const draft: BroadcastDraft = parseDraft(jsonText(poll.text))
          return json({ ...draft, provider: 'c0mpute' })
        } catch (error) {
          const msg = error instanceof Error ? error.message : String(error)
          console.error('[draft-email-broadcast] c0mpute answer unusable:', msg, poll.text.slice(0, 300))
          return failed(`c0mpute answer unusable: ${msg}`)
        }
      }
      console.error('[draft-email-broadcast] c0mpute job failed:', poll.error)
      return failed(poll.error)
    }

    // Start one.
    if (c0mputeEnabled()) {
      try {
        const id = await startC0mputeJob({ system: DRAFT_SYSTEM_PROMPT, user, temperature: 0.7, maxTokens: 1200 })
        return json({ pending: true, jobId: id, tokens: 0, provider: 'c0mpute' })
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error)
        console.error('[draft-email-broadcast] c0mpute start failed:', msg)
        return failed(msg)
      }
    }
    return failed('c0mpute disabled')
  } catch (error) {
    console.error('[draft-email-broadcast] error:', error)
    return json({ error: error instanceof Error ? error.message : String(error) }, 500)
  }
})
