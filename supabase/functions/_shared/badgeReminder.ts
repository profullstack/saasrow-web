import { badgeHtml } from './badgeEmail.ts'
import { buildEmailParts } from './emailMarkdown.ts'
import { networkPromo } from './networkPromo.ts'

/**
 * The reminder to an owner whose free listings are waiting for the SaaSRow
 * badge (migration 20261217190000). One email covers all of their listings.
 * Pure builder; badge-reminders/index.ts sends.
 */

export interface ReminderListing {
  id: string
  title: string
  url: string
  status: string
  management_token?: string | null
  badge_checked_at?: string | null
}

/** Listings shown with their own badge HTML; the rest are counted. */
export const SHOWN_MAX = 5

const plain = (text: string) => text.replace(/[*_`[\]()<>#\\]/g, '').trim()

const day = (iso: string) =>
  new Date(iso).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })

export async function badgeReminder(input: { to: string; token: string; listings: ReminderListing[]; siteUrl: string }) {
  const base = input.siteUrl.replace(/\/+$/, '')
  const { listings } = input
  const shown = listings.slice(0, SHOWN_MAX)
  const first = plain(listings[0].title) || 'Your listing'
  const one = listings.length === 1
  const unsubscribe = `${base}/api/badge-reminders/unsubscribe?t=${encodeURIComponent(input.token)}`
  const manage = (l: ReminderListing) =>
    l.management_token ? `${base}/manage/${encodeURIComponent(l.management_token)}` : `${base}/submit`

  const lines = [
    one
      ? `Reminder: **${first}** is not showing on SaaSRow yet, because we have not found the SaaSRow badge on its site.`
      : `Reminder: ${listings.length} of your listings are not showing on SaaSRow, because we have not found the SaaSRow badge on their sites.`,
    'Paste this into the HTML of the page you listed (the footer works well). It has to be in the HTML itself, not added later by JavaScript.',
  ]
  for (const l of shown) {
    const looked = l.badge_checked_at ? ` We last looked on ${day(l.badge_checked_at)}.` : ''
    lines.push(
      `**${plain(l.title) || 'Your listing'}** (${l.url})`,
      ['```', badgeHtml(l, base), '```'].join('\n'),
      `[${l.status === 'unverified' ? 'Check it now' : 'Check it now and go live'}](${manage(l)}).${looked}`,
    )
  }
  if (listings.length > shown.length) {
    lines.push(`And ${listings.length - shown.length} more. Each listing's own page has its badge HTML.`)
  }
  lines.push(
    listings.some((l) => l.status === 'unverified')
      ? 'We also look on our own. A new submission goes to review as soon as the badge is found, and an approved listing goes live.'
      : 'We also look on our own, and the listing goes live as soon as the badge is found.',
    `Would rather not? [Featured is $2 lifetime](${base}/featured): one payment, no badge to keep.`,
  )

  const promo = await networkPromo(input.to)
  const { html, text } = buildEmailParts({
    heading: 'SaaSRow',
    markdown: [...lines, '---', promo.markdown].join('\n\n'),
    footer: [
      { text: "You're receiving this because you submitted this software to SaaSRow. We remind you less often each time." },
      { text: 'Unsubscribe from badge reminders', href: unsubscribe },
      { text: `© ${new Date().getFullYear()} Profullstack, Inc. All rights reserved.` },
    ],
  })

  return {
    from: 'SaaSRow <noreply@saasrow.com>',
    reply_to: 'support@saasrow.com',
    to: input.to,
    subject: one
      ? `Reminder: add the SaaSRow badge to list ${first}`
      : `Reminder: ${listings.length} of your SaaSRow listings need the badge`,
    html,
    text:
      text.split('\n---')[0].trimEnd() +
      (promo.text ? '\n\n' + promo.text : '') +
      `\n\n--\nYou're receiving this because you submitted this software to SaaSRow.\nUnsubscribe from badge reminders: ${unsubscribe}\n`,
    headers: {
      'List-Unsubscribe': `<${unsubscribe}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  }
}
