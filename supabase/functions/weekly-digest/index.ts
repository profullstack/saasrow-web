import { createClient } from 'npm:@supabase/supabase-js@2.76.1'
import {
  isDue,
  issueKey,
  weekWindow,
  sendResendBatches,
  resendLastEvent,
  isSuppressingEvent,
} from 'npm:@profullstack/weekly-digest@^0.1.0'
import { buildDigestMessage, rankTop, resolveIssueTop, type OwnedRow, type SignalRow, type TopEntry } from '../_shared/weeklyDigest.ts'
import { networkPromo } from '../_shared/networkPromo.ts'
import { isSendableEmail } from '../_shared/emailRecipients.ts'

/**
 * The weekly digest. pg_cron calls this every 10 minutes with `{}` (see
 * migration 20261204120000). Each call:
 *
 *   1. Bounce sweep: looks up up to 40 earlier digest sends at Resend and marks
 *      bounced / complained / suppressed addresses `suppressed` for good.
 *   2. After Tuesday 15:00 UTC, creates this ISO week's issue if it is missing
 *      (auto-subscribes new users and listing owners, freezes the top 10).
 *   3. Sends the next DIGEST_PER_RUN (200) recipients, each claimed in
 *      digest_sends before the send, so nobody gets an issue twice.
 *
 * It takes no instructions about who to email, so calling it from the open
 * internet sends nothing early or twice. Two narrow extras:
 *   { "preview": true }          this week's top 10 as JSON (public data)
 *   { "test": "<addr>" }         one digest to an address on our own domains
 *
 * Env: DIGEST=off stops everything; DIGEST_PER_RUN; DIGEST_EXCLUDE_DOMAINS
 * (default profullstack.com,saasrow.com: our own mailboxes are not the audience).
 */

const OWN_DOMAINS = ['profullstack.com', 'saasrow.com']

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const dateLabel = (d: Date) => d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)
  try {
    if (Deno.env.get('DIGEST') === 'off') return json({ sent: 0, skipped: 'DIGEST=off' })
    const apiKey = Deno.env.get('RESEND_API_KEY')
    if (!apiKey) return json({ sent: 0, skipped: 'RESEND_API_KEY is not set' })

    const siteUrl = (Deno.env.get('SITE_URL') || 'https://saasrow.pwa.pit.world').replace(/\/$/, '')
    const storageBase = Deno.env.get('SUPABASE_PUBLIC_URL') || 'https://saasrow-supabase.pwa.pit.world'
    const sb = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '')
    const body = await req.json().catch(() => ({}))
    const now = new Date()
    const exclude = (Deno.env.get('DIGEST_EXCLUDE_DOMAINS') ?? OWN_DOMAINS.join(','))
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)

    const computeTop = async (until: Date): Promise<{ since: Date; top: TopEntry[] }> => {
      const { since } = weekWindow(until)
      const { data, error } = await sb.rpc('digest_week_signals', { p_since: since.toISOString(), p_until: until.toISOString() })
      if (error) throw new Error(`signals: ${error.message}`)
      return { since, top: rankTop((data ?? []) as SignalRow[], 10, storageBase) }
    }

    const ownedFor = async (emails: string[], since: Date) => {
      const { data, error } = await sb.rpc('digest_owned_listings', { p_emails: emails, p_since: since.toISOString() })
      if (error) throw new Error(`owned: ${error.message}`)
      const map = new Map<string, OwnedRow[]>()
      for (const r of (data ?? []) as Array<OwnedRow & { email: string }>) {
        const list = map.get(r.email) ?? []
        list.push(r)
        map.set(r.email, list)
      }
      return map
    }

    if (body?.preview) {
      const { top } = await computeTop(now)
      return json({ issue: issueKey(now), due: isDue(now), top })
    }

    // ---- test send: one address on our own domains, no issue bookkeeping ----
    if (typeof body?.test === 'string') {
      const to = body.test.trim().toLowerCase()
      const domain = to.split('@')[1] ?? ''
      if (!isSendableEmail(to) || !OWN_DOMAINS.includes(domain)) return json({ error: 'test sends go to our own domains only' }, 400)
      await sb.from('digest_subscribers').upsert({ email: to, source: 'test' }, { onConflict: 'email', ignoreDuplicates: true })
      const { data: sub } = await sb.from('digest_subscribers').select('token').eq('email', to).single()
      const { since, top } = await computeTop(now)
      const owned = (await ownedFor([to], since)).get(to) ?? []
      // `as` lets a test show the owner section for a listing contact (read-only).
      const asEmail = typeof body?.as === 'string' ? body.as.trim().toLowerCase() : null
      const ownedShown = asEmail ? (await ownedFor([asEmail], since)).get(asEmail) ?? [] : owned
      const promo = await networkPromo(to)
      const msg = buildDigestMessage({ siteUrl, to, token: sub!.token, top, owned: ownedShown, promo, dateLabel: dateLabel(now), now })
      const [res] = await sendResendBatches([msg], { apiKey })
      return json({ test: to, resend: res, top: top.length, owned: ownedShown.length, subject: msg.subject })
    }

    // ---- 1. bounce sweep ----
    let suppressed = 0
    let checked = 0
    const { data: unchecked } = await sb
      .from('digest_sends')
      .select('id, email, resend_id, sent_at')
      .is('checked_at', null)
      .not('resend_id', 'is', null)
      .lt('sent_at', new Date(now.getTime() - 30 * 60_000).toISOString())
      .order('sent_at', { ascending: true })
      .limit(40)
    for (const row of unchecked ?? []) {
      const event = await resendLastEvent(row.resend_id, { apiKey })
      await new Promise((r) => setTimeout(r, 150))
      if (!event) continue
      const old = now.getTime() - new Date(row.sent_at).getTime() > 2 * 86_400_000
      const settled = isSuppressingEvent(event) || event === 'delivered' || event === 'opened' || event === 'clicked' || old
      if (isSuppressingEvent(event)) {
        await sb
          .from('digest_subscribers')
          .update({ status: 'suppressed', status_reason: event, status_at: now.toISOString() })
          .eq('email', row.email)
        suppressed++
      }
      await sb
        .from('digest_sends')
        .update({ last_event: event, ...(settled ? { checked_at: now.toISOString() } : {}) })
        .eq('id', row.id)
      checked++
    }

    // ---- 2. this week's issue ----
    if (!isDue(now)) return json({ sent: 0, due: false, checked, suppressed })
    const key = issueKey(now)
    let { data: issue } = await sb.from('digest_issues').select('*').eq('issue_key', key).maybeSingle()
    if (!issue) {
      const { data: added } = await sb.rpc('digest_sync_subscribers')
      const { since, top } = await computeTop(now)
      await sb
        .from('digest_issues')
        .upsert(
          { issue_key: key, window_since: since.toISOString(), window_until: now.toISOString(), top },
          { onConflict: 'issue_key', ignoreDuplicates: true },
        )
      ;({ data: issue } = await sb.from('digest_issues').select('*').eq('issue_key', key).single())
      console.log(`[weekly-digest] issue ${key} created: top ${top.length}, ${added ?? 0} new subscribers`)
    }
    let top = issue.top as TopEntry[]
    if (!top.length) {
      // Analytics can arrive after the first scheduled tick. Do not freeze an
      // empty issue as complete: retry until this week's real signals exist.
      const refreshed = await computeTop(now)
      top = resolveIssueTop(top, refreshed.top)
      if (!top.length) return json({ sent: 0, issue: key, skipped: 'waiting for weekly activity', checked, suppressed })
      const { error: refreshError } = await sb
        .from('digest_issues')
        .update({ top, window_until: now.toISOString(), completed_at: null })
        .eq('id', issue.id)
      if (refreshError) throw new Error(`refresh issue: ${refreshError.message}`)
      issue = { ...issue, top, window_until: now.toISOString(), completed_at: null }
    }
    if (issue.completed_at) return json({ sent: 0, issue: key, completed: true, checked, suppressed })

    // ---- 3. next recipients ----
    const perRun = Math.min(500, Math.max(1, Number(Deno.env.get('DIGEST_PER_RUN')) || 200))
    const { data: due, error: dueErr } = await sb.rpc('digest_due_recipients', {
      p_issue: issue.id,
      p_limit: perRun,
      p_exclude_domains: exclude,
    })
    if (dueErr) throw new Error(`due: ${dueErr.message}`)
    const candidates = ((due ?? []) as Array<{ email: string; token: string }>).filter((r) => isSendableEmail(r.email))
    if (!due || due.length === 0) {
      await sb.from('digest_issues').update({ completed_at: now.toISOString() }).eq('id', issue.id)
      console.log(`[weekly-digest] issue ${key} complete: ${issue.sent} sent, ${issue.failed} failed`)
      return json({ sent: 0, issue: key, completed: true, checked, suppressed })
    }
    // Unsendable addresses (reserved domains, junk) are claimed with an error so they stop coming back.
    const junk = (due as Array<{ email: string }>).filter((r) => !isSendableEmail(r.email))
    if (junk.length) {
      await sb
        .from('digest_sends')
        .upsert(junk.map((r) => ({ issue_id: issue.id, email: r.email, error: 'unsendable address' })), {
          onConflict: 'issue_id,email',
          ignoreDuplicates: true,
        })
    }

    // Claim before sending: only rows this call inserted are sent.
    const { data: claimed, error: claimErr } = await sb
      .from('digest_sends')
      .upsert(candidates.map((r) => ({ issue_id: issue.id, email: r.email })), {
        onConflict: 'issue_id,email',
        ignoreDuplicates: true,
      })
      .select('email')
    if (claimErr) throw new Error(`claim: ${claimErr.message}`)
    const mine = new Set(((claimed ?? []) as Array<{ email: string }>).map((r) => r.email))
    const batch = candidates.filter((r) => mine.has(r.email))
    if (!batch.length) return json({ sent: 0, issue: key, raced: true })

    const owned = await ownedFor(batch.map((r) => r.email), new Date(issue.window_since))
    const label = dateLabel(new Date(issue.window_until))
    const messages = []
    for (const r of batch) {
      const promo = await networkPromo(r.email)
      messages.push(
        buildDigestMessage({ siteUrl, to: r.email, token: r.token, top, owned: owned.get(r.email) ?? [], promo, dateLabel: label, now }),
      )
    }
    const results = await sendResendBatches(messages, { apiKey, pauseMs: 700 })
    const okCount = results.filter((r) => r.id).length
    await sb.from('digest_sends').upsert(
      results.map((r) => ({ issue_id: issue.id, email: r.to, resend_id: r.id, error: r.error ?? null })),
      { onConflict: 'issue_id,email' },
    )
    await sb
      .from('digest_issues')
      .update({ sent: issue.sent + okCount, failed: issue.failed + (results.length - okCount) })
      .eq('id', issue.id)

    console.log(`[weekly-digest] ${key}: sent ${okCount}/${results.length}, checked ${checked}, suppressed ${suppressed}`)
    return json({ issue: key, sent: okCount, failed: results.length - okCount, checked, suppressed })
  } catch (error) {
    console.error('[weekly-digest] failed:', (error as Error).message)
    return json({ error: 'Internal server error' }, 500)
  }
})
