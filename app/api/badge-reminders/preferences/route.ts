import { getReminderPrefs, setReminders, isReminderToken } from '@/lib/badgeReminders'

export const dynamic = 'force-dynamic'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

export async function GET(req: Request) {
  const t = new URL(req.url).searchParams.get('t') ?? ''
  if (!isReminderToken(t)) return json({ error: 'Unknown link' }, 400)
  const prefs = await getReminderPrefs(t)
  return prefs ? json(prefs) : json({ error: 'Unknown link' }, 404)
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => null)
  const t = body?.t
  if (!isReminderToken(t) || typeof body?.subscribed !== 'boolean') return json({ error: 'Bad request' }, 400)
  const status = await setReminders(t, body.subscribed)
  return status ? json({ status }) : json({ error: 'Unknown link' }, 404)
}
