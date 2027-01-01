'use client'

import { useEffect, useState } from 'react'
import { getMember, memberFetch } from '@/lib/member'

const AD_SLOT = 'f04c05e3-f8b5-4209-883b-d0447800872b'
const AD_FORMAT = 'text_link'

interface AdUnitProps {
  className?: string
}

let adFree: Promise<boolean> | null = null
function readerIsAdFree(): Promise<boolean> {
  if (!getMember()) return Promise.resolve(false)
  // One question per page load. If it fails, a 401 has cleared the stale member
  // hint (a visitor after all); anything else is a member we could not check.
  adFree ??= memberFetch<{ ad_free?: boolean }>('/api/v1/me').then(
    (me) => me.ad_free === true,
    () => getMember() !== null,
  )
  return adFree
}

/** ad.js scans once at load; ask again, waiting a few seconds for it to arrive. */
function requestScan(): () => void {
  let tries = 0
  const timer = setInterval(() => {
    const ads = (window as unknown as { crawlproofAds?: { scan: () => void } }).crawlproofAds
    if (ads) ads.scan()
    if (ads || ++tries > 25) clearInterval(timer)
  }, 200)
  return () => clearInterval(timer)
}

/**
 * CrawlProof ad slot. The global loader (crawlproof.com/ad.js, added in the
 * root layout) scans for [data-cp-ad] elements and fills each in place with a
 * thin 40px text_link line that carries its own "Sponsored" mark. Low profile:
 * one per page, inside page content (under the page heading), no label or
 * box, never on the home page, never directly above or inside the footer.
 *
 * Members on a paid tier see none. Pages are shared between readers, so this is
 * decided in the browser: the unit renders without its slot id, which ad.js
 * skips, and gets it once we know the reader is a visitor or a free account.
 */
export function AdUnit({ className = '' }: AdUnitProps) {
  const [show, setShow] = useState(false)

  useEffect(() => {
    let gone = false
    void readerIsAdFree().then((free) => !gone && setShow(!free))
    return () => {
      gone = true
    }
  }, [])
  useEffect(() => (show ? requestScan() : undefined), [show])

  return <div data-cp-ad="" data-slot={show ? AD_SLOT : undefined} data-format={AD_FORMAT} className={`w-full my-3 ${className}`} />
}
