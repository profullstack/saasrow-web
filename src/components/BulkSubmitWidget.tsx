'use client'

import { useEffect, useRef } from 'react'

/**
 * The paste widget from @profullstack/bulk-submit/ui, and the guided one from
 * @profullstack/bulk-submit/guided. The markup is server
 * rendered; its script is attached here, inside the widget, so it runs on a
 * client-side navigation as well as a full page load (React never executes a
 * <script> it inserts with innerHTML).
 */
export default function BulkSubmitWidget({
  html,
  script,
  selector = '.bulk-submit',
}: {
  html: string
  script: string
  /** The widget's root element: '.bulk-submit' (paste page) or '.guided-submit' (guided flow). */
  selector?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const section = ref.current?.querySelector<HTMLElement>(selector)
    if (!section || section.dataset.ready) return
    section.dataset.ready = '1'
    const el = document.createElement('script')
    el.textContent = script
    section.appendChild(el)
  }, [script, selector])
  return <div ref={ref} dangerouslySetInnerHTML={{ __html: html }} />
}
