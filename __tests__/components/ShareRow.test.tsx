/**
 * The listing page's share row: plain links (they work without JavaScript)
 * whose hrefs come from @profullstack/bulk-submit/share.
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ShareRow } from '../../src/components/ShareRow'
import { listingShareLinks } from '../../src/lib/shareShared'

const links = listingShareLinks({ id: 'abc', title: 'Acme' }, 'https://saasrow.pwa.pit.world')

describe('<ShareRow>', () => {
  it('server renders one plain link per network, W3BS Social included', () => {
    const html = renderToStaticMarkup(<ShareRow links={links} />)
    expect(html).toContain('https://social.w3bs.org/intent/compose?text=Acme%2C%20found%20on%20saasrow.com')
    expect(html.match(/<a /g)).toHaveLength(links.length)
    expect(html).not.toContain('<button')
  })

  it('labels each network and opens it in a new tab', () => {
    render(<ShareRow links={links} />)
    for (const label of ['X', 'Bluesky', 'W3BS Social', 'Mastodon', 'LinkedIn', 'Reddit', 'Hacker News']) {
      const a = screen.getByRole('link', { name: label })
      expect(a.getAttribute('target')).toBe('_blank')
      expect(a.getAttribute('rel')).toContain('noopener')
    }
  })

  it('reports the network that was clicked', () => {
    const onShare = vi.fn()
    render(<ShareRow links={links} onShare={onShare} />)
    fireEvent.click(screen.getByRole('link', { name: 'W3BS Social' }))
    expect(onShare).toHaveBeenCalledWith('w3bs')
  })

  it('renders nothing without links', () => {
    expect(renderToStaticMarkup(<ShareRow links={[]} />)).toBe('')
  })
})
