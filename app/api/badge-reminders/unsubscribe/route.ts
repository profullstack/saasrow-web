import { isReminderToken, setReminders } from '@/lib/badgeReminders'

export const dynamic = 'force-dynamic'

/**
 * RFC 8058 one-click unsubscribe for badge reminders: mail clients POST here
 * and it takes effect at once. A GET (the footer link, or a link scanner) goes
 * to the page, which unsubscribes in the browser and offers the way back.
 */
export async function POST(req: Request) {
  const t = new URL(req.url).searchParams.get('t') ?? ''
  if (!isReminderToken(t)) return new Response('Unknown link', { status: 400 })
  const status = await setReminders(t, false)
  if (!status) return new Response('Unknown link', { status: 404 })
  return new Response('Unsubscribed from SaaSRow badge reminders.', { status: 200 })
}

export async function GET(req: Request) {
  // Relative Location: behind the proxy req.url is the container origin.
  const t = new URL(req.url).searchParams.get('t') ?? ''
  const qs = new URLSearchParams()
  if (isReminderToken(t)) qs.set('t', t)
  qs.set('unsubscribe', '1')
  return new Response(null, { status: 303, headers: { Location: `/badge-reminders?${qs}` } })
}
