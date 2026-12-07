import { describe, it, expect, vi } from 'vitest'
import {
  extractAssetUrls,
  imageKind,
  captureScreenshot,
  completeListingAssets,
  slugify,
  c0mputeScreenshot,
  screenshotProviders,
  publicStorageUrl,
} from '../../supabase/functions/_shared/listingAssets'
import { publicStorageUrl as appPublicStorageUrl } from '../../src/lib/publicStorageUrl'

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(3000).fill(0)])
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(3000).fill(0)])

describe('extractAssetUrls', () => {
  const html = `<!doctype html><html><head>
    <link rel="icon" href="/favicon.ico">
    <link rel="icon" type="image/png" sizes="32x32" href="/icon-32.png">
    <link rel="apple-touch-icon" sizes="180x180" href="/apple.png">
    <meta property="og:image" content="https://cdn.example.com/og.jpg?v=2&amp;w=1200">
    </head><body>
    <header><nav>
      <a href="/">Home</a><a href="/pricing">Pricing</a><a href="/docs/">Docs</a>
      <a href="https://twitter.com/acme">Twitter</a><a href="#top">Top</a><a href="/pricing">Pricing again</a>
      <a href="mailto:x@y.z">Mail</a><a href="/blog">Blog</a><a href="/about">About</a>
    </nav></header></body></html>`

  it('prefers the largest bitmap icon and resolves relative URLs', () => {
    const a = extractAssetUrls(html, 'https://acme.example/')
    expect(a.favicon).toBe('https://acme.example/apple.png')
    expect(a.ogImage).toBe('https://cdn.example.com/og.jpg?v=2&w=1200')
  })

  it('collects same-origin nav links, de-duplicated, homepage and anchors excluded, capped', () => {
    const a = extractAssetUrls(html, 'https://acme.example/', 3)
    expect(a.navLinks).toEqual([
      { text: 'Pricing', href: 'https://acme.example/pricing' },
      { text: 'Docs', href: 'https://acme.example/docs/' },
      { text: 'Blog', href: 'https://acme.example/blog' },
    ])
  })

  it('keeps a pricing page ahead of other links when a free listing has a small page cap', () => {
    const html = '<nav><a href="/about">About</a><a href="/docs">Docs</a><a href="/pricing">Pricing</a></nav>'
    expect(extractAssetUrls(html, 'https://acme.example/', 1).navLinks).toEqual([
      { text: 'Pricing', href: 'https://acme.example/pricing' },
    ])
  })

  it('falls back to /favicon.ico and no og:image', () => {
    const a = extractAssetUrls('<html><body>hi</body></html>', 'https://plain.example/app')
    expect(a.favicon).toBe('https://plain.example/favicon.ico')
    expect(a.ogImage).toBeNull()
    expect(a.navLinks).toEqual([])
  })

  it('accepts twitter:image when there is no og:image', () => {
    const a = extractAssetUrls('<meta name="twitter:image" content="/t.png">', 'https://x.example/')
    expect(a.ogImage).toBe('https://x.example/t.png')
  })
})

describe('imageKind', () => {
  it('sniffs bytes rather than trusting the header', () => {
    expect(imageKind(PNG, 'text/html')).toBe('png')
    expect(imageKind(JPG)).toBe('jpg')
    expect(imageKind(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBe('svg')
    expect(imageKind(new TextEncoder().encode('<html>not found</html>'), 'image/png')).toBeNull()
  })
})

describe('captureScreenshot', () => {
  it('walks the chain until a provider returns a real image', async () => {
    const log = vi.fn()
    const shot = await captureScreenshot('https://acme.example', {}, {
      log,
      providers: [
        ['dead', async () => null],
        ['html-not-image', async () => ({ bytes: new TextEncoder().encode('<html>oops</html>'), contentType: 'image/png' })],
        ['thrower', async () => { throw new Error('boom') }],
        ['good', async () => ({ bytes: JPG, contentType: 'application/octet-stream' })],
      ],
    })
    expect(shot?.provider).toBe('good')
    expect(shot?.contentType).toBe('image/jpeg')
    expect(log).toHaveBeenCalledTimes(3)
  })

  it('returns null when every provider fails', async () => {
    const shot = await captureScreenshot('https://acme.example', {}, { providers: [['dead', async () => null]] })
    expect(shot).toBeNull()
  })

  it('sends adult pages only through c0mpute and marks the request adult', async () => {
    const other = vi.fn(async () => ({ bytes: JPG, contentType: 'image/jpeg' }))
    const c0mpute = vi.fn(async (_url: string, _fetch: typeof fetch, options?: { adult: boolean }) => {
      expect(options?.adult).toBe(true)
      return { bytes: JPG, contentType: 'image/jpeg' }
    })
    const shot = await captureScreenshot('https://adult.example/', {}, {
      adult: true,
      providers: [['c0mpute', c0mpute], ['other', other]],
    })
    expect(shot?.provider).toBe('c0mpute')
    expect(c0mpute).toHaveBeenCalledOnce()
    expect(other).not.toHaveBeenCalled()
  })

  it('puts keyed providers first and keyless ones last', async () => {
    const { screenshotProviders } = await import('../../supabase/functions/_shared/listingAssets')
    expect(screenshotProviders({}).map(([n]) => n)).toEqual(['microlink', 'thum.io'])
    expect(screenshotProviders({ SCREENSHOT_API_KEY: 'k', GETSCREENSHOT_API_KEY: 'r' }).map(([n]) => n)).toEqual([
      'screenshotone',
      'rasterwise',
      'microlink',
      'thum.io',
    ])
  })
})

describe('completeListingAssets', () => {
  function fakeDb(existingShots = 0, existingPages: string[] = []) {
    const uploads: Array<{ bucket: string; name: string; contentType: string }> = []
    const inserts: unknown[] = []
    const updates: Record<string, unknown>[] = []
    const db = {
      storage: {
        from: (bucket: string) => ({
          upload: async (name: string, _bytes: Uint8Array, opts: { contentType: string }) => {
            uploads.push({ bucket, name, contentType: opts.contentType })
            return { error: null }
          },
          getPublicUrl: (name: string) => ({ data: { publicUrl: `https://cdn.test/${bucket}/${name}` } }),
        }),
      },
      from: (table: string) => {
        if (table === 'submission_screenshots') {
          return {
            select: () => ({ eq: async () => ({ count: existingShots, data: existingPages.map((page_url) => ({ page_url })) }) }),
            insert: async (row: unknown) => {
              inserts.push(row)
              return { error: null }
            },
          }
        }
        return {
          update: (patch: Record<string, unknown>) => ({
            eq: async () => {
              updates.push(patch)
              return { error: null }
            },
          }),
        }
      },
    }
    return { db, uploads, inserts, updates }
  }

  const fetchFn = (async (input: string | URL | Request) => {
    const u = String(input)
    if (u === 'https://acme.example') {
      return new Response('<link rel="icon" type="image/png" href="/i.png"><meta property="og:image" content="/og.jpg">', {
        headers: { 'content-type': 'text/html' },
      })
    }
    if (u.endsWith('/i.png')) return new Response(PNG, { headers: { 'content-type': 'image/png' } })
    if (u.endsWith('/og.jpg')) return new Response(JPG, { headers: { 'content-type': 'image/jpeg' } })
    return new Response('nope', { status: 404 })
  }) as unknown as typeof fetch

  const row = { id: 'l1', url: 'https://acme.example', title: 'Acme', tier: 'free', logo: null, image: null, status: 'approved' }

  it('adds logo, og:image and a homepage screenshot for a free listing', async () => {
    const { db, uploads, inserts, updates } = fakeDb()
    const result = await completeListingAssets(db, row, {
      fetchFn,
      screenshot: async () => ({ bytes: PNG, contentType: 'image/png', provider: 'test' }),
    })
    expect(result).toMatchObject({ logo: 'added', image: 'added', screenshots: 1, provider: 'test' })
    expect(uploads.map((u) => u.bucket)).toEqual(['software-logos', 'software-images', 'submission-screenshots'])
    expect(inserts).toHaveLength(1)
    expect(updates[0]).toMatchObject({ logo: expect.stringMatching(/\.png$/), image: expect.stringMatching(/\.jpg$/) })
    expect(updates[0].assets_checked_at).toBeTruthy()
  })

  it('adds a linked pricing-page screenshot when a free listing already has its homepage', async () => {
    const { db, inserts } = fakeDb(1, ['https://acme.example'])
    const pricingHtml = (async (input: string | URL | Request) =>
      String(input) === 'https://acme.example'
        ? new Response('<nav><a href="/pricing">Pricing</a></nav>', { headers: { 'content-type': 'text/html' } })
        : new Response('', { status: 404 })) as unknown as typeof fetch
    const screenshot = vi.fn(async () => ({ bytes: JPG, contentType: 'image/jpeg', provider: 'c0mpute' }))
    const result = await completeListingAssets(db, {
      ...row,
      logo: 'logo.png',
      image: 'image.jpg',
      pricing_screenshot_checked_at: null,
    }, { fetchFn: pricingHtml, screenshot })
    expect(result.screenshots).toBe(1)
    expect(screenshot).toHaveBeenCalledWith('https://acme.example/pricing', { adult: false })
    expect(inserts).toHaveLength(1)
    expect(inserts[0]).toMatchObject({ page_url: 'https://acme.example/pricing', page_title: 'Pricing' })
  })

  it('stores adult screenshots privately and never publishes adult site images', async () => {
    const { db, uploads, inserts } = fakeDb()
    const screenshot = vi.fn(async (_url: string, options: { adult: boolean }) => {
      expect(options.adult).toBe(true)
      return { bytes: JPG, contentType: 'image/jpeg', provider: 'c0mpute' }
    })
    const result = await completeListingAssets(db, { ...row, status: 'adult' }, { fetchFn, screenshot })
    expect(result.screenshots).toBe(1)
    expect(uploads.map((u) => u.bucket)).toEqual(['adult-submission-screenshots'])
    expect(inserts[0]).toMatchObject({ screenshot_url: '', page_url: 'https://acme.example' })
  })

  it('uses the homepage screenshot as the image when there is no og:image', async () => {
    const { db, uploads } = fakeDb()
    const noOg = (async (input: string | URL | Request) =>
      String(input) === 'https://acme.example'
        ? new Response('<html></html>', { headers: { 'content-type': 'text/html' } })
        : new Response('', { status: 404 })) as unknown as typeof fetch
    const result = await completeListingAssets(db, row, {
      fetchFn: noOg,
      screenshot: async () => ({ bytes: PNG, contentType: 'image/png', provider: 'test' }),
    })
    expect(result.image).toBe('from-screenshot')
    // No icon anywhere → a generated monogram, never an empty logo.
    expect(result.logo).toBe('added')
    expect(result.notes).toContain('logo from monogram')
    expect(uploads.find((u) => u.bucket === 'software-logos')?.contentType).toBe('image/svg+xml')
    expect(uploads.filter((u) => u.bucket === 'software-images')).toHaveLength(1)
  })

  it('stores the screenshot link on the public Supabase host, not the internal gateway', async () => {
    const { db, inserts } = fakeDb()
    db.storage.from = ((bucket: string) => ({
      upload: async () => ({ error: null }),
      getPublicUrl: (name: string) => ({ data: { publicUrl: `http://api-gw:8000/storage/v1/object/public/${bucket}/${name}` } }),
    })) as typeof db.storage.from
    await completeListingAssets(db, row, {
      fetchFn,
      publicUrl: 'https://saasrow-supabase.pwa.pit.world/',
      screenshot: async () => ({ bytes: JPG, contentType: 'image/jpeg', provider: 'c0mpute' }),
    })
    const url = (inserts[0] as { screenshot_url: string }).screenshot_url
    expect(url).toMatch(/^https:\/\/saasrow-supabase\.pwa\.pit\.world\/storage\/v1\/object\/public\/submission-screenshots\/l1\/\d+-home\.jpg$/)
  })

  it('does nothing but stamp the check when everything exists', async () => {
    const { db, uploads, updates } = fakeDb(2, ['https://acme.example'])
    const screenshot = vi.fn()
    const result = await completeListingAssets(db, { ...row, logo: 'x.png', image: 'y.png', pricing_screenshot_checked_at: new Date().toISOString() }, { fetchFn, screenshot })
    expect(result.notes).toEqual(['nothing missing'])
    expect(uploads).toHaveLength(0)
    expect(screenshot).not.toHaveBeenCalled()
    expect(Object.keys(updates[0])).toEqual(['assets_checked_at'])
  })

  it('still stamps the check when the page is down, so it is not retried every sweep', async () => {
    const { db, updates } = fakeDb()
    const down = (async () => new Response('', { status: 503 })) as unknown as typeof fetch
    const result = await completeListingAssets(db, row, { fetchFn: down, screenshot: async () => null })
    expect(result.screenshots).toBe(0)
    expect(result.notes).toContain('page did not return HTML')
    expect(updates[0].assets_checked_at).toBeTruthy()
  })
})

describe('logo discovery', () => {
  it('orders candidates: declared, subpath, well-known, then the favicon services', async () => {
    const { logoCandidates } = await import('../../supabase/functions/_shared/listingAssets')
    const c = logoCandidates('https://x.github.io/app/icon.png', 'https://x.github.io/app/')
    expect(c[0]).toEqual({ url: 'https://x.github.io/app/icon.png', source: 'page' })
    expect(c[1]).toEqual({ url: 'https://x.github.io/app/favicon.ico', source: 'subpath' })
    expect(c.find((x) => x.source === 'well-known')?.url).toBe('https://x.github.io/favicon.ico')
    expect(c.at(-2)).toEqual({ url: 'https://icons.duckduckgo.com/ip3/x.github.io.ico', source: 'duckduckgo' })
    expect(c.at(-1)?.source).toBe('google')
    expect(new Set(c.map((x) => x.url)).size).toBe(c.length)
  })

  it('keeps a data: URI icon as a candidate', () => {
    const a = extractAssetUrls('<link rel="icon" href="data:image/png;base64,iVBORw0KGgo=">', 'https://d.example/')
    expect(a.favicon).toMatch(/^data:image\/png/)
  })

  it('falls through failed candidates and rejects the Google placeholder', async () => {
    const { findLogo } = await import('../../supabase/functions/_shared/listingAssets')
    const placeholder = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(200).fill(7)])
    const tried: string[] = []
    const fetchFn = (async (input: string | URL | Request) => {
      const u = String(input)
      tried.push(u)
      if (u.startsWith('https://www.google.com/s2/favicons')) return new Response(placeholder, { headers: { 'content-type': 'image/png' } })
      return new Response('', { status: 404 })
    }) as unknown as typeof fetch
    const none = await findLogo('https://n.example/favicon.ico', 'https://n.example/', fetchFn)
    expect(none).toBeNull()
    expect(tried.some((u) => u.includes('duckduckgo'))).toBe(true)

    const real = (async (input: string | URL | Request) => {
      const u = String(input)
      if (u.includes('duckduckgo')) return new Response(PNG, { headers: { 'content-type': 'image/x-icon' } })
      return new Response('', { status: 404 })
    }) as unknown as typeof fetch
    const found = await findLogo(null, 'https://r.example/', real)
    expect(found?.source).toBe('duckduckgo')
    expect(found?.kind).toBe('png')
  })
})

describe('monogramLogo', () => {
  it('uses the first letter of the title on a colour fixed by the domain', async () => {
    const { monogramLogo } = await import('../../supabase/functions/_shared/listingAssets')
    const a = monogramLogo('acme analytics', 'https://www.acme.example/app')
    const svg = new TextDecoder().decode(a.bytes)
    expect(a.kind).toBe('svg')
    expect(svg).toContain('>A</text>')
    expect(svg).toMatch(/fill="#[0-9A-F]{6}"/)
    // Same domain, same colour; different domain, usually different.
    const b = monogramLogo('Other', 'https://acme.example/')
    expect(svg.match(/rect[^>]*fill="(#[0-9A-F]{6})"/)?.[1]).toBe(new TextDecoder().decode(b.bytes).match(/rect[^>]*fill="(#[0-9A-F]{6})"/)?.[1])
  })

  it('skips leading punctuation, falls back to the host, and escapes', async () => {
    const { monogramLogo } = await import('../../supabase/functions/_shared/listingAssets')
    expect(new TextDecoder().decode(monogramLogo('— dash first', 'https://z.example/').bytes)).toContain('>D</text>')
    expect(new TextDecoder().decode(monogramLogo('', 'https://zeta.example/').bytes)).toContain('>Z</text>')
    // Markup-looking punctuation is stripped rather than escaped into the SVG.
    expect(new TextDecoder().decode(monogramLogo('<b>', 'https://q.example/').bytes)).toContain('>B</text>')
    expect(new TextDecoder().decode(monogramLogo('<b>', 'https://q.example/').bytes)).not.toContain('<b>')
    expect(new TextDecoder().decode(monogramLogo('미니게임', 'https://k.example/').bytes)).toContain('>미</text>')
  })
})

describe('slugify', () => {
  it('makes a safe file name segment', () => {
    expect(slugify('  Pricing & Plans! ')).toBe('pricing-plans')
    expect(slugify('***')).toBe('page')
  })
})

describe('c0mpute screenshots', () => {
  const b64 = Buffer.from(JPG).toString('base64')

  it('calls crawl.screenshot on the c0mpute tools API and decodes the image', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = []
    const f = (async (url: string, init: RequestInit) => {
      calls.push({ url, init })
      return new Response(JSON.stringify({ ok: true, result: { image_base64: b64, mime: 'image/jpeg', status: 200 } }), {
        headers: { 'content-type': 'application/json' },
      })
    }) as unknown as typeof fetch
    const got = await c0mputeScreenshot('https://acme.example', 'c0k_test', { fetchFn: f, adult: true })
    expect(calls[0].url).toBe('https://c0mpute.com/v1/tools/execute')
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe('Bearer c0k_test')
    const body = JSON.parse(String(calls[0].init.body))
    expect(body).toMatchObject({ tool: 'crawl.screenshot', args: { url: 'https://acme.example', format: 'jpeg', adult: true } })
    expect(got?.contentType).toBe('image/jpeg')
    expect(Array.from(got!.bytes.slice(0, 3))).toEqual([0xff, 0xd8, 0xff])
  })

  it('throws with the server message when c0mpute refuses (402, no worker)', async () => {
    const f = (async () =>
      new Response(JSON.stringify({ ok: false, error: 'free calls used and no balance' }), { status: 402 })) as unknown as typeof fetch
    await expect(c0mputeScreenshot('https://acme.example', 'c0k_test', { fetchFn: f })).rejects.toThrow(/no balance/)
  })

  it('puts c0mpute first in the chain when the key is set, and falls back to the others', async () => {
    expect(screenshotProviders({ C0MPUTE_SCREENSHOT_KEY: 'c0k_x', GETSCREENSHOT_API_KEY: 'g' }).map(([n]) => n)).toEqual([
      'c0mpute',
      'rasterwise',
      'microlink',
      'thum.io',
    ])
    expect(screenshotProviders({}).map(([n]) => n)[0]).toBe('microlink')

    const f = (async (url: string) => {
      if (url.includes('c0mpute.com')) return new Response(JSON.stringify({ ok: false, error: 'busy' }), { status: 503 })
      if (url.includes('microlink')) return new Response(JSON.stringify({ data: { screenshot: { url: 'https://img/x.png' } } }))
      if (url === 'https://img/x.png') return new Response(PNG, { headers: { 'content-type': 'image/png' } })
      return new Response('', { status: 404 })
    }) as unknown as typeof fetch
    const shot = await captureScreenshot('https://acme.example', { C0MPUTE_SCREENSHOT_KEY: 'c0k_x' }, { fetchFn: f })
    expect(shot?.provider).toBe('microlink')
  })
})

describe('publicStorageUrl', () => {
  const internal = 'http://api-gw:8000/storage/v1/object/public/submission-screenshots/a/1-home.png'
  for (const [name, fn] of [['edge', publicStorageUrl], ['app', appPublicStorageUrl]] as const) {
    it(`${name}: rebases storage URLs and leaves others alone`, () => {
      expect(fn(internal, 'https://saasrow-supabase.pwa.pit.world')).toBe(
        'https://saasrow-supabase.pwa.pit.world/storage/v1/object/public/submission-screenshots/a/1-home.png',
      )
      expect(fn('https://supabase.saasrow.com/storage/v1/object/public/x/y.png', 'https://s.example/')).toBe(
        'https://s.example/storage/v1/object/public/x/y.png',
      )
      expect(fn('https://example.com/a.png', 'https://s.example')).toBe('https://example.com/a.png')
      expect(fn(internal, null)).toBe(internal)
    })
  }
})
