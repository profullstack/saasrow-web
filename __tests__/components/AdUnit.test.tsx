/**
 * Ads: visitors and free members get a unit, paid members never request one.
 * ad.js fills only units that carry a slot id, so that is what is checked.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, waitFor } from '@testing-library/react'
import { renderToStaticMarkup } from 'react-dom/server'

const me = vi.fn()
let scan: ReturnType<typeof vi.fn>

async function unit(member: boolean) {
  vi.resetModules()
  if (member) localStorage.setItem('saasrow_member', JSON.stringify({ email: 'a@b.co' }))
  const { AdUnit } = await import('../../src/components/AdUnit')
  const { container } = render(<AdUnit />)
  return container.querySelector('[data-cp-ad]')!
}

describe('<AdUnit>', () => {
  beforeEach(() => {
    localStorage.clear()
    me.mockReset()
    vi.stubGlobal('fetch', me)
    scan = vi.fn()
    ;(window as unknown as Record<string, unknown>).crawlproofAds = { scan }
  })
  afterEach(() => vi.unstubAllGlobals())

  it('is served without a slot id, so nothing fills before the tier is known', async () => {
    const { AdUnit } = await import('../../src/components/AdUnit')
    expect(renderToStaticMarkup(<AdUnit />)).not.toContain('data-slot')
  })

  it('fills for a visitor without asking the server', async () => {
    const el = await unit(false)
    await waitFor(() => expect(el.getAttribute('data-slot')).toBeTruthy())
    await waitFor(() => expect(scan).toHaveBeenCalled())
    expect(me).not.toHaveBeenCalled()
  })

  it('fills for a free member', async () => {
    me.mockResolvedValue(new Response(JSON.stringify({ ad_free: false })))
    const el = await unit(true)
    await waitFor(() => expect(el.getAttribute('data-slot')).toBeTruthy())
  })

  it('stays empty for a paid member, and when the tier cannot be read', async () => {
    for (const answer of [new Response(JSON.stringify({ ad_free: true })), new Response('{}', { status: 500 })]) {
      me.mockReset()
      me.mockResolvedValue(answer)
      const el = await unit(true)
      await waitFor(() => expect(me).toHaveBeenCalled())
      await new Promise((r) => setTimeout(r, 300))
      expect(el.hasAttribute('data-slot')).toBe(false)
    }
    expect(scan).not.toHaveBeenCalled()
  })
})
