/**
 * "Keep going" block for emails to people who list software on SaaSRow: the
 * sister directories and maker tools, from the shared Profullstack catalog
 * (@profullstack/cross-promo). The catalog is read live from jsDelivr, so a
 * property added there shows up here with no redeploy; the copy bundled in the
 * package is the fallback, so a send never waits on or fails because of it.
 * SaaSRow never promotes itself.
 *
 * In every email that goes to users: submission, badge (pending, required,
 * reminder), approval, comments, digest, newsletter and broadcast. Not in
 * sign-in codes or admin mail.
 */
import { promoBlock, renderHtml, renderMarkdown, renderText } from 'npm:@profullstack/cross-promo@^0.1.0'

/** Matches the dark SaaSRow templates. */
export const DARK_THEME = {
  accent: '#4FFFE3',
  heading: '#E0FF04',
  text: '#cccccc',
  muted: '#888888',
  bg: 'rgba(79, 255, 227, 0.06)',
  border: 'rgba(79, 255, 227, 0.2)',
}

export const PROMO_SITE = 'saasrow.com'

export const SUBMITFLEET = {
  id: 'submitfleet.pwa.pit.world',
  name: 'SubmitFleet',
  href: 'https://submitfleet.pwa.pit.world/?ref=CG56ZK1J',
  pitch: 'launch on hundreds of directories from one product profile. First 10 submissions free, then $19 for 30 days.',
}

/** { items, title, text, markdown, html }. `seed` (the recipient) rotates the list per person. */
export async function networkPromo(seed?: string) {
  const block = await promoBlock({ site: PROMO_SITE, audience: 'makers', seed, theme: DARK_THEME })
  // SubmitFleet sits right after the two pinned directories (built.indie, pwamart), with our referral
  // link as is. It is here and not in the shared catalog because that link is SaaSRow's.
  const others = block.items.filter((i: { id: string }) => i.id !== SUBMITFLEET.id)
  const items = [...others.slice(0, 2), SUBMITFLEET, ...others.slice(2)]
  return {
    items,
    title: block.title,
    text: renderText(items, block.title),
    markdown: renderMarkdown(items, block.title),
    html: renderHtml(items, block.title, DARK_THEME),
  }
}

/** The block added under a finished Markdown email. */
export const withPromo = (markdown: string, promo: { markdown: string }) => `${markdown}\n\n---\n\n${promo.markdown}`
