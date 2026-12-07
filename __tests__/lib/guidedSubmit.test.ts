import { describe, it, expect } from 'vitest'
import { guidedWidgetCss, guidedWidgetHtml, guidedWidgetScript, unlayer } from '@/views/GuidedSubmit'

describe('the guided submit widget on /submit', () => {
  it('has the five steps in order', () => {
    const steps = [...guidedWidgetHtml.matchAll(/<li data-step="(\w+)"/g)].map((m) => m[1])
    expect(steps).toEqual(['website', 'screenshot', 'review', 'badge', 'live'])
  })

  it('posts to the bulk API and names the site for the share text', () => {
    expect(guidedWidgetHtml).toContain('data-action="/api/submit/bulk"')
    expect(guidedWidgetHtml).toContain('data-site="saasrow.com"')
    expect(guidedWidgetHtml).toContain('data-badge="1"')
  })

  it('keeps one h1 on the page and no inline script in the markup', () => {
    expect(guidedWidgetHtml).not.toMatch(/<h1|<script/)
    expect(guidedWidgetHtml).toContain('<h2>List your site in five steps</h2>')
  })

  it('hands the script to the client component, with the share links in it', () => {
    expect(guidedWidgetScript).toContain('review:true')
    expect(guidedWidgetScript).toContain('social.w3bs.org/intent/compose')
    expect(guidedWidgetScript).not.toContain('</script')
  })

  it('takes the widget CSS out of its cascade layer, so Tailwind preflight does not flatten it', () => {
    expect(guidedWidgetHtml).not.toContain('<style')
    expect(guidedWidgetCss).not.toContain('@layer')
    expect(guidedWidgetCss.split('{').length).toBe(guidedWidgetCss.split('}').length)
    expect(guidedWidgetCss).toContain('.guided-submit button{')
    expect(guidedWidgetCss).toContain('.pf-share a,.pf-share button{')
    expect(guidedWidgetCss).toContain('--bs-accent:#4FFFE3')
    expect(guidedWidgetCss).not.toContain('</style')
    expect(unlayer('@layer components {\n.a{b:c}\n}\n@layer components {\n.d{e:f}\n}')).toBe('\n.a{b:c}\n\n.d{e:f}')
  })

  it('has no em dashes in its copy', () => {
    expect(guidedWidgetHtml).not.toContain('\u2014')
    expect(guidedWidgetScript).not.toContain('\u2014')
  })

  it('says what skipping the badge really does (a free listing is public only with it)', () => {
    expect(guidedWidgetHtml).toContain('>Skip for now</button>')
    expect(guidedWidgetHtml).not.toContain('Skip and publish')
    expect(guidedWidgetScript).not.toContain('You can skip this.')
    expect(guidedWidgetScript).toContain('is what makes a free listing public')
    expect(guidedWidgetScript).not.toContain('publishes itself in about')
    // Skipped: the Live step says the listing waits for the badge, and hides the share row.
    expect(guidedWidgetScript).toContain("root.dataset.skipped='1'")
    expect(guidedWidgetScript).toMatch(/function live\(it\)\{if\(root\.dataset\.skipped\)\{.*Saved\. Your listing goes live as soon as we find the link/)
    expect(guidedWidgetScript).toContain("function reset(){delete root.dataset.skipped;")
  })

  it('the patched script still parses', () => {
    expect(() => new Function(guidedWidgetScript)).not.toThrow()
  })
})
