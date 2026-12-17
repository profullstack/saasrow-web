import Link from 'next/link'
import { renderWidget, SCRIPT } from '@profullstack/bulk-submit/ui'
import { Header } from '../components/Header'
import { Footer } from '../components/Footer'
import BulkSubmitWidget from '../components/BulkSubmitWidget'
import { BULK_LIMITS } from '@/lib/bulkShared'

// The widget's own <script> is cut out of the markup and attached by
// BulkSubmitWidget, so it runs exactly once however the page was reached.
const widgetHtml = renderWidget({
  action: '/api/submit/bulk',
  title: 'Submit sites in bulk',
  intro:
    'Paste one domain or a thousand: one per line, or separated by commas or spaces (JSON, CSV and OPML work too). Each site is checked, scanned for malware and parking, described and screenshotted on its own. A free listing goes public once its site carries the SaaSRow badge.',
  placeholder: 'example.com\nhttps://another.app\nthird.dev',
  button: 'Validate, scan and submit',
}).replace(/<script>[\s\S]*<\/script>/, '')

// Site colours over the widget's custom properties; its rules sit in
// @layer components, so these and the site's own CSS win.
const THEME = `
.bulk-submit{--bs-accent:#4FFFE3;--bs-pass:#4ade80;--bs-fail:#f87171;--bs-flag:#fbbf24;--bs-bg:#3a3a3a;--bs-fg:#fff;--bs-muted:rgb(255 255 255/.6);--bs-border:rgb(255 255 255/.15);--bs-radius:16px;--bs-font:inherit;max-width:none;padding:2rem;border-radius:1rem}
.bulk-submit h1{font-size:2.25rem;font-weight:700}
.bulk-submit textarea{background:#4a4a4a;border-color:transparent}
.bulk-submit textarea:focus{outline:2px solid #4FFFE3;outline-offset:0}
.bulk-submit button{color:#1a1a1a}
.bulk-submit li{background:#4a4a4a}
`

export default function BulkSubmitPage() {
  return (
    <div className="min-h-screen bg-neutral-800 relative">
      <div className="absolute w-full h-1/2 top-[7.45%] left-0 pointer-events-none">
        <div className="absolute w-4/5 h-40 top-1/3 left-[12.93%] bg-[#4fffe34c] rotate-[37.69deg] blur-[150px]" />
      </div>
      <div className="relative z-10">
        <Header />
        <main className="w-full max-w-[1000px] mx-auto px-4 py-12 font-ubuntu">
          <style>{THEME}</style>
          <BulkSubmitWidget html={widgetHtml} script={SCRIPT} />

          <section className="bg-[#3a3a3a] rounded-2xl p-8 mt-8 text-white/80 space-y-4">
            <h2 className="text-white text-2xl font-bold">What happens to each site</h2>
            <ol className="list-decimal pl-6 space-y-2">
              <li>
                <strong className="text-white">Validate:</strong> it resolves, answers over HTTPS with a real page,
                is not parked or for sale, and is not listed here already.
              </li>
              <li>
                <strong className="text-white">Scan:</strong> ThreatCrush reputation, adult content (listed in the
                members-only Adult (18+) category) and noindex.
              </li>
              <li>
                <strong className="text-white">Enrich:</strong> name, favicon, screenshot, and a factual description,
                category and tags written by AI (c0mpute first).
              </li>
              <li>
                <strong className="text-white">Publish:</strong> listed as soon as we find the SaaSRow badge on the site (we look
                twice a day), then announced to Bing and Yandex
                through IndexNow.
              </li>
            </ol>
            <p>
              Limits: {BULK_LIMITS.anonymousPerIpPerDay} sites a day without an account,{' '}
              {BULK_LIMITS.memberPerDay.toLocaleString('en-US')} a day when{' '}
              <Link href="/manage" className="text-[#4FFFE3] underline">
                signed in
              </Link>{' '}
              or with an API key, up to {BULK_LIMITS.maxPerSubmit.toLocaleString('en-US')} in one paste.
              A site that fails a check is skipped with the reason shown next to it.
            </p>
            <p>
              Listing your own product and want it on your terms (edit it, enhanced sections, featured)?{' '}
              <Link href="/submit" className="text-[#4FFFE3] underline">
                Use the regular submit form
              </Link>
              .
            </p>
          </section>

          <section className="bg-[#3a3a3a] rounded-2xl p-8 mt-8 text-white/80 space-y-4">
            <h2 className="text-white text-2xl font-bold">From a terminal or an agent</h2>
            <pre className="bg-[#2a2a2a] rounded-lg p-4 overflow-x-auto text-sm text-white/90">
              {`# CLI: posts the list, then follows each domain to the end
npx @profullstack/bulk-submit https://saasrow.pwa.pit.world < domains.txt
npx @profullstack/bulk-submit https://saasrow.pwa.pit.world --file list.csv --token "$SAASROW_API_KEY" --json

# HTTP
curl -X POST https://saasrow.pwa.pit.world/api/submit/bulk \\
  -H 'content-type: application/json' -H "authorization: Bearer $SAASROW_API_KEY" \\
  -d '{"domains":"example.com\\nanother.app"}'
curl https://saasrow.pwa.pit.world/api/submit/bulk/<batchId>

# MCP (tools submit_domains and batch_status)
claude mcp add --transport http saasrow https://saasrow.pwa.pit.world/api/mcp`}
            </pre>
          </section>
        </main>
        <Footer />
      </div>
    </div>
  )
}
