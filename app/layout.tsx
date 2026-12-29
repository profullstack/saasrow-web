import PwaRegistration from './PwaRegistration';
import type { Metadata, Viewport } from 'next'
import { ReferralProvider } from '@profullstack/referrals/react';
import Script from 'next/script'
import { Footer as PfsFooter } from '@profullstack/footer/react'
import { KarmaToast } from '@/components/KarmaToast'
import JsonLd from '@/components/JsonLd'
import { websiteLd, organizationLd } from '@/lib/structuredData'
import './globals.css'

const SITE_URL = 'https://saasrow.pwa.pit.world'

// Re-render hourly so @profullstack/footer and the pit.world footer stay fresh.
export const revalidate = 3600

export const metadata: Metadata = {
  manifest: '/manifest.webmanifest',
  metadataBase: new URL(SITE_URL),
  title: {
    default: 'SaaSRow - Software Directory',
    template: '%s | SaaSRow',
  },
  description: 'Discover and submit software in the SaaSRow directory.',
  other: {
    'ahrefs-site-verification':
      '786cf10696dea187ec4d91d3b286340b2eca436b3e4664c85464c8c1e23f21ec',
  },
  openGraph: {
    type: 'website',
    siteName: 'SaaSRow',
    url: SITE_URL,
  },
  twitter: { card: 'summary_large_image' },
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        {/* Site-level identity + SearchAction, so an assistant can query the
            directory directly instead of scraping listing pages. */}
        <JsonLd data={websiteLd()} />
        <JsonLd data={organizationLd()} />
        <link
          rel="alternate"
          type="text/plain"
          href="/llms.txt"
          title="LLM-readable site index"
        />
        {/* WebMCP (@profullstack/webmcp): site_info, open_page, search_site and the
            public /api/mcp tools for the AI agent in the visitor's browser. Tools that
            need an API key (Bearer only, no cookie) are left out. No-op without WebMCP. */}
        <script
          type="module"
          data-webmcp=""
          src="https://cdn.jsdelivr.net/npm/@profullstack/webmcp@0/src/embed.js"
          data-mcp="/api/mcp"
          data-mcp-exclude="create_listing,list_my_listings,get_my_listing,get_badge,check_badge,update_listing,delete_listing,my_karma,redeem_credit_code,my_invites,create_invite,redeem_karma_credit,list_webhooks,create_webhook,update_webhook,delete_webhook,test_webhook,rotate_webhook_secret,webhook_deliveries"
          data-search-api="/api/v1/products?q={query}&limit={limit}"
          data-pages='{"explore":"/explore","categories":"/categories","featured":"/featured","leaderboard":"/leaderboard","submit":"/submit","developers":"/developers","news":"/news"}'
        />
      </head>
      <body>
        <PwaRegistration />
        <ReferralProvider>
          {children}
          <KarmaToast />
        </ReferralProvider>
        <PfsFooter
          site="https://saasrow.pwa.pit.world/"
          since={2025}
          links={[
            { label: 'About', href: '/about' },
            { label: 'Pricing', href: '/featured' },
            { label: 'Blog', href: '/blog' },
            { label: 'Developers', href: '/developers' },
            { label: 'Privacy', href: '/privacy' },
            { label: 'Terms', href: '/terms' },
            { label: 'Unsubscribe', href: '/unsubscribe' },
            { label: 'GitHub', href: 'https://github.com/profullstack/saasrow-web' },
          ]}
        />
        <Script
          src="https://analytics.ahrefs.com/analytics.js"
          data-key="jrCaJNA5B0FqNBQqJOAaYw"
          strategy="afterInteractive"
          async
        />
        <Script
          src="https://datafa.st/js/script.js"
          data-website-id="dfid_ymwgZYB7fCWFQQX3c74DG"
          data-domain="saasrow.pwa.pit.world"
          strategy="afterInteractive"
          defer
        />
              <Script data-site="f2463c61-25b8-47af-bf2a-096563b37bf5" src="https://crawlproof.com/stats.js" strategy="afterInteractive" />
      {/* CrawlProof ad loader: scans for [data-cp-ad] slots (rendered by <AdUnit />) and fills them in place. */}
      <Script src="https://crawlproof.com/ad.js" strategy="afterInteractive" />
      </body>
    </html>
  )
}
