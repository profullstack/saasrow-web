import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import config from '../../next.config'

const root = join(__dirname, '../..')

describe('/pricing', () => {
  it('is a permanent redirect to /featured, declared in next.config', async () => {
    const redirects = await config.redirects!()
    expect(redirects).toContainEqual({ source: '/pricing', destination: '/featured', permanent: true })
    // One rule for the path: nothing else claims /pricing.
    expect(redirects.filter((r) => r.source.startsWith('/pricing'))).toHaveLength(1)
  })

  it('/pricing/ gets there too: trailing slashes are dropped by Next before the rule runs', () => {
    expect(config.trailingSlash ?? false).toBe(false)
  })

  it('lands on a page that exists, and no page of its own shadows the redirect', () => {
    expect(existsSync(join(root, 'app/featured/page.tsx'))).toBe(true)
    expect(existsSync(join(root, 'app/pricing'))).toBe(false)
  })

  it('the footer links Pricing to the plans page', () => {
    expect(readFileSync(join(root, 'app/layout.tsx'), 'utf8')).toContain("{ label: 'Pricing', href: '/featured' }")
  })
})
