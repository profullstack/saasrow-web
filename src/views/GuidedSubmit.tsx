import { renderGuidedWidget } from '@profullstack/bulk-submit/guided'
import BulkSubmitWidget from '../components/BulkSubmitWidget'
import { SHARE_SITE } from '@/lib/shareShared'

// The guided submit flow from @profullstack/bulk-submit: one site, five steps
// (Website, Screenshot, Review, Badge, Live), inside the submit page. It talks
// to /api/submit/bulk like the paste page; `review: true` makes the listing
// wait for its submitter before it is published.
//
// The widget comes as one fragment (style + markup + script) and is taken
// apart here:
//   script  attached by BulkSubmitWidget, so it runs exactly once however the
//           page was reached (React never runs a <script> set with innerHTML)
//   style   its rules sit in @layer components, which loses to Tailwind's
//           preflight (unlayered here): no borders, no button fill, no input
//           padding. The layer wrapper is removed so the rules apply as written.
//   markup  its heading becomes an h2: the page has its own h1.
const SCRIPT_TAG = /<script>([\s\S]*)<\/script>/
const STYLE_TAG = /<style>([\s\S]*?)<\/style>/

const rendered = renderGuidedWidget({
  action: '/api/submit/bulk',
  site: SHARE_SITE,
  badge: true,
  title: 'List your site in five steps',
  intro: 'Paste your URL. We check it, take a screenshot and write the listing. You review it, and it goes live.',
  placeholder: 'https://yourproduct.com',
})

/** `@layer components { rules }` -> `rules`. Each block of the package's CSS closes with a brace on its own line. */
export function unlayer(css: string): string {
  return css.replace(/@layer components \{([\s\S]*?)\n\}/g, '$1')
}

/** Replace one exact piece of the package's output; throws when it is not there, so a package change fails the tests. */
function patch(src: string, from: string, to: string): string {
  if (!src.includes(from)) throw new Error(`GuidedSubmit: the widget no longer contains ${JSON.stringify(from.slice(0, 60))}`)
  return src.replace(from, () => to)
}

// The free tier's rule (src/lib/bulk.ts upsert): a guided listing is public
// only while the site links back. The package words the badge as optional, so
// the copy says what really happens when the step is skipped.
const SKIPPED_NOTE =
  'Saved. Your listing goes live as soon as we find the link to SaaSRow on your homepage. We look twice a day, or come back and verify it from your listing.'

const PATCHES_SCRIPT: [string, string][] = [
  [
    "' on your homepage marks your listing as verified. You can skip this.'",
    "' on your homepage is what makes a free listing public. Skip it and your listing is saved, then goes live once we find the link.'",
  ],
  [
    "'If you leave now, your listing publishes itself in about '+guided.holdMinutes+' minutes.'",
    "'If you leave now, your listing is saved in about '+guided.holdMinutes+' minutes, and goes live once your homepage links to SaaSRow.'",
  ],
  [
    "$('.gs-skip').addEventListener('click',()=>publish($('.gs-skip'),$('.gs-badge-msg')));",
    "$('.gs-skip').addEventListener('click',()=>{root.dataset.skipped='1';publish($('.gs-skip'),$('.gs-badge-msg'))});",
  ],
  [
    'function live(it){',
    `function live(it){if(root.dataset.skipped){$('.gs-live .gs-msg').textContent=${JSON.stringify(SKIPPED_NOTE)};$('.gs-share').hidden=true}`,
  ],
  [
    'function reset(){',
    "function reset(){delete root.dataset.skipped;$('.gs-share').hidden=false;$('.gs-live .gs-msg').textContent='Your listing is live.';",
  ],
]

export const guidedWidgetScript = PATCHES_SCRIPT.reduce((s, [from, to]) => patch(s, from, to), SCRIPT_TAG.exec(rendered)?.[1] ?? '')
export const guidedWidgetHtml = patch(
  rendered.replace(SCRIPT_TAG, '').replace(STYLE_TAG, '').replace('<h1>', '<h2>').replace('</h1>', '</h2>'),
  '>Skip and publish</button>',
  '>Skip for now</button>',
)

// Site colours over the widget's custom properties, after its own rules so
// these win where both speak.
const THEME = `
.guided-submit{--bs-accent:#4FFFE3;--bs-pass:#4ade80;--bs-fail:#f87171;--bs-bg:#3a3a3a;--bs-fg:#fff;--bs-muted:rgb(255 255 255/.6);--bs-border:rgb(255 255 255/.15);--bs-radius:16px;--bs-font:inherit;color-scheme:dark;max-width:none;padding:2rem;border-radius:1rem}
.guided-submit h2{font-size:1.7rem;font-weight:700;margin:0 0 .25rem;text-align:center}
.guided-submit .gs-steps li b{color:#1a1a1a}
.guided-submit input[type=text],.guided-submit select,.guided-submit textarea{background:#4a4a4a;border-color:transparent}
.guided-submit input[type=text]:focus,.guided-submit select:focus,.guided-submit textarea:focus{outline:2px solid #4FFFE3;outline-offset:0}
.guided-submit button{color:#1a1a1a}
.guided-submit button.gs-ghost{color:#fff}
.guided-submit .gs-live a{text-decoration:underline}
.guided-submit .pf-share{--sh-accent:#4FFFE3;--sh-border:rgb(255 255 255/.25)}
.guided-submit .pf-share button{color:inherit}
`

export const guidedWidgetCss = `${unlayer(STYLE_TAG.exec(rendered)?.[1] ?? '')}${THEME}`

export default function GuidedSubmit() {
  return (
    <div className="font-ubuntu">
      <style dangerouslySetInnerHTML={{ __html: guidedWidgetCss }} />
      <BulkSubmitWidget html={guidedWidgetHtml} script={guidedWidgetScript} selector=".guided-submit" />
    </div>
  )
}
