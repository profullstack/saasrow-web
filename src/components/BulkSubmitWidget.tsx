'use client'

import { useEffect, useRef } from 'react'

/**
 * The paste widget from @profullstack/bulk-submit/ui. The markup is server
 * rendered; its script is attached here, inside the widget, so it runs on a
 * client-side navigation as well as a full page load (React never executes a
 * <script> it inserts with innerHTML).
 */
export default function BulkSubmitWidget({ html, script }: { html: string; script: string }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const section = ref.current?.querySelector<HTMLElement>('.bulk-submit')
    if (!section || section.dataset.ready) return
    section.dataset.ready = '1'
    const el = document.createElement('script')
    el.textContent = script
    section.appendChild(el)
  }, [script])
  return <div ref={ref} dangerouslySetInnerHTML={{ __html: html }} />
}
