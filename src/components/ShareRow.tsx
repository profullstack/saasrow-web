'use client'

import type { ShareLink } from '@profullstack/bulk-submit/share'

/**
 * The "Share on" row of a listing page. Every network is a plain link from
 * shareLinks() (@profullstack/bulk-submit/share), so it works without
 * JavaScript; with it, onShare lets the page count the share.
 */
export function ShareRow({ links, onShare }: { links: ShareLink[]; onShare?: (id: string) => void }) {
  if (links.length === 0) return null
  return (
    <div className="flex flex-wrap items-center gap-2 mt-4" data-share-row>
      <span className="text-white/60 text-sm font-ubuntu mr-1">Share on</span>
      {links.map((link) => (
        <a
          key={link.id}
          href={link.href}
          target="_blank"
          rel="noopener noreferrer nofollow"
          title={`Share on ${link.label}`}
          data-share={link.id}
          onClick={() => onShare?.(link.id)}
          className="px-3 py-1.5 rounded-full bg-[#3a3a3a] text-white/90 text-sm font-ubuntu hover:bg-[#4a4a4a] transition-colors"
        >
          {link.label}
        </a>
      ))}
    </div>
  )
}
