import { createClient } from 'npm:@supabase/supabase-js@2.76.1'
import { sendResendBatches, resendLastEvent, isSuppressingEvent } from 'npm:@profullstack/weekly-digest@^0.1.0'
import { badgeReminder, type ReminderListing } from '../_shared/badgeReminder.ts'
import { isSendableEmail } from '../_shared/emailRecipients.ts'

/**
 * Reminds owners whose free listings wait for the SaaSRow badge: day 1, day 7,
 * then the wait doubles, until the badge is found or they unsubscribe. pg_cron
 * calls it every ten minutes with `{}` (migration 20261217190000). Each call:
 *
 *   1. Bounce sweep: looks up earlier sends at Resend and stops mailing
 *      addresses that bounced or complained (here and in the weekly digest).
 *   2. Claims the next BADGE_REMINDERS_PER_RUN (40) owners who are due and
 *      sends each one email covering all of their waiting listings.
 *
 * It takes no instructions about who to email, so calling it from the open
 * internet sends nothing early or twice. `{ "test": "<addr>" }` sends a sample
 * to an address on our own domains.
 *
 * Env: BADGE_REMINDERS=off (or BADGE_EMAILS=off) stops it.
 */

const OWN_DOMAINS = ['profullstack.com', 'saasrow.com']

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)
  try {
    if (Deno.env.get('BADGE_REMINDERS') === 'off' || Deno.env.get('BADGE_EMAILS') === 'off') {
      return json({ sent: 0, skipped: 'switched off' })
    }
    const apiKey = Deno.env.get('RESEND_API_KEY')
    if (!apiKey) return json({ sent: 0, skipped: 'RESEND_API_KEY is not set' })
    const siteUrl = (Deno.env.get('SITE_URL') || 'https://saasrow.pwa.pit.world').replace(/\/$/, '')
    const sb = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '')
    const now = new Date()

    // ---- test send: a sample to an address on our own domains, no owner involved ----
    const body = await req.json().catch(() => ({}))
    if (typeof body?.test === 'string') {
      const to = body.test.trim().toLowerCase()
      if (!isSendableEmail(to) || !OWN_DOMAINS.includes(to.split('@')[1])) return json({ error: 'test sends go to our own domains only' }, 400)
      await sb.from('badge_reminders').upsert({ email: to }, { onConflict: 'email', ignoreDuplicates: true })
      const { data: row, error } = await sb.from('badge_reminders').select('token').eq('email', to).single()
      if (error) throw new Error(`test: ${error.message}`)
      const sample = (id: string, title: string, url: string, status: string): ReminderListing => ({ id, title, url, status, badge_checked_at: now.toISOString() })
      const listings = [
        sample('00000000-0000-4000-8000-000000000001', 'Sample App', 'https://saasrow.com', 'badge_required'),
        sample('00000000-0000-4000-8000-000000000002', 'Sample Tool', 'https://profullstack.com', 'unverified'),
      ]
      const [res] = await sendResendBatches([await badgeReminder({ to, token: row.token, listings, siteUrl })], { apiKey })
      return json({ test: to, resend: res })
    }

    // ---- 1. bounce sweep ----
    let suppressed = 0
    const { data: unchecked } = await sb
      .from('badge_reminder_sends')
      .select('id, email, resend_id, sent_at')
      .is('checked_at', null)
      .not('resend_id', 'is', null)
      .lt('sent_at', new Date(now.getTime() - 30 * 60_000).toISOString())
      .order('sent_at', { ascending: true })
      .limit(40)
    for (const row of unchecked ?? []) {
      const event = await resendLastEvent(row.resend_id, { apiKey })
      await new Promise((r) => setTimeout(r, 150))
      const old = now.getTime() - new Date(row.sent_at).getTime() > 2 * 86_400_000
      const bad = Boolean(event) && isSuppressingEvent(event)
      if (bad) {
        const stop = { status: 'suppressed', status_reason: event, status_at: now.toISOString() }
        await sb.from('badge_reminders').update(stop).eq('email', row.email)
        await sb.from('digest_subscribers').update(stop).eq('email', row.email)
        suppressed++
      }
      if (bad || old || ['delivered', 'opened', 'clicked'].includes(event ?? '')) {
        await sb.from('badge_reminder_sends').update({ last_event: event, checked_at: now.toISOString() }).eq('id', row.id)
      }
    }

    // ---- 2. who is due ----
    const perRun = Math.min(100, Math.max(1, Number(Deno.env.get('BADGE_REMINDERS_PER_RUN')) || 40))
    const { data, error } = await sb.rpc('badge_reminders_claim', { p_limit: perRun })
    if (error) throw new Error(`claim: ${error.message}`)
    const claimed = (data ?? []) as Array<{ email: string; token: string; step: number; listings: ReminderListing[] | null }>

    const junk = claimed.filter((r) => !isSendableEmail(r.email)).map((r) => r.email)
    if (junk.length) {
      await sb
        .from('badge_reminders')
        .update({ status: 'suppressed', status_reason: 'unsendable address', status_at: now.toISOString() })
        .in('email', junk)
    }
    const batch = claimed.filter((r) => isSendableEmail(r.email) && r.listings?.length)
    if (!batch.length) return json({ sent: 0, suppressed })

    const messages = []
    for (const r of batch) messages.push(await badgeReminder({ to: r.email, token: r.token, listings: r.listings!, siteUrl }))
    const results = (await sendResendBatches(messages, { apiKey, pauseMs: 700 })) as Array<{ to: string; id?: string | null; error?: string | null }>
    const byEmail = new Map(results.map((r) => [r.to, r]))

    const { error: logError } = await sb.from('badge_reminder_sends').insert(
      batch.map((r) => {
        const res = byEmail.get(r.email)
        return {
          email: r.email,
          step: r.step,
          listings: r.listings!.length,
          resend_id: res?.id ?? null,
          error: res ? res.error ?? null : 'no result',
        }
      }),
    )
    if (logError) console.error(`[badge-reminders] log: ${logError.message}`)

    // Not sent: the same reminder again tomorrow, not after the full wait.
    const failed = batch.filter((r) => !byEmail.has(r.email) || byEmail.get(r.email)!.error)
    for (const r of failed) {
      await sb
        .from('badge_reminders')
        .update({ sent_count: r.step - 1, next_at: new Date(now.getTime() + 86_400_000).toISOString() })
        .eq('email', r.email)
    }

    const sent = batch.length - failed.length
    console.log(`[badge-reminders] sent ${sent}, failed ${failed.length}, suppressed ${suppressed}`)
    return json({ sent, failed: failed.length, suppressed })
  } catch (error) {
    console.error('[badge-reminders] failed:', (error as Error).message)
    return json({ error: 'Internal server error' }, 500)
  }
})
