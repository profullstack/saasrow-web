import { describe, it, expect, vi } from 'vitest'
import { createBulkSubmit, memoryStore, type ListingRecord } from '@profullstack/bulk-submit'

vi.mock('server-only', () => ({}))

const {
  BULK_CATEGORIES,
  BULK_LIMITS,
  bulkClientIp,
  createSaasrowAdapter,
  guidedBadgeHtml,
  guidedBatches,
  listingFieldsFromRecord,
  listingUrlFor,
  sniffImage,
  storagePathFromUrl,
  urlVariants,
  withMemberCap,
} = await import('@/lib/bulk')

const SITE = 'https://saasrow.pwa.pit.world'
const STORAGE = 'https://saasrow-supabase.pwa.pit.world/storage/v1/object/public'
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(100).fill(1)])

/** Just enough of supabase-js for the adapter: listings by url, inserts, storage. */
function fakeDb(listings: { id: string; url: string; status?: string }[] = []) {
  const rows = listings.map((l) => ({ status: 'approved', ...l }))
  const inserts: Record<string, Record<string, unknown>[]> = {}
  const uploads: { bucket: string; path: string; mime: string }[] = []
  const db = {
    inserts,
    uploads,
    rows,
    from(table: string) {
      let filter: (r: { url: string }) => boolean = () => true
      const q = {
        select: () => q,
        in: (_col: string, values: string[]) => ((filter = (r) => values.includes(r.url)), q),
        ilike: (_col: string, pattern: string) => {
          const prefix = pattern.replace(/%$/, '')
          filter = (r) => r.url.startsWith(prefix)
          return q
        },
        limit: async () => ({ data: table === 'software_submissions' ? rows.filter(filter) : [], error: null }),
        insert: (row: Record<string, unknown>) => {
          ;(inserts[table] ??= []).push(row)
          if (table === 'software_submissions') {
            if (rows.some((r) => r.url === row.url)) {
              return { select: () => ({ single: async () => ({ data: null, error: { code: '23505', message: 'duplicate' } }) }) }
            }
            const id = `id-${rows.length + 1}`
            rows.push({ id, url: String(row.url), status: String(row.status) })
            return { select: () => ({ single: async () => ({ data: { id }, error: null }) }) }
          }
          return Promise.resolve({ error: null })
        },
      }
      return q
    },
    storage: {
      from(bucket: string) {
        return {
          upload: async (path: string, _bytes: Uint8Array, opts: { contentType: string }) => {
            uploads.push({ bucket, path, mime: opts.contentType })
            return { error: null }
          },
          getPublicUrl: (path: string) => ({ data: { publicUrl: `${STORAGE}/${bucket}/${path}` } }),
        }
      },
    },
  }
  return db
}

function record(over: Partial<ListingRecord> = {}): ListingRecord {
  return {
    origin: 'https://acme.app',
    url: 'https://acme.app/',
    host: 'acme.app',
    submitted: 'acme.app',
    name: 'Acme',
    title: 'Acme - invoices',
    shortDescription: 'Acme sends invoices.',
    longDescription: 'Acme sends invoices for freelancers and tracks who has paid.',
    category: 'Productivity',
    tags: ['Invoicing', 'freelance tools', 'invoicing'],
    quality: 70,
    qualityReason: null,
    image: null,
    favicon: 'https://acme.app/favicon.png',
    themeColor: null,
    language: 'en',
    manifest: null,
    isPwa: false,
    hasServiceWorker: false,
    feeds: [],
    social: {},
    tech: [],
    screenshots: {
      desktop: { url: `${STORAGE}/submission-screenshots/bulk/acme.app/1-screenshot.png`, width: 1280, height: 900, via: 'tronbrowser', mime: 'image/png' },
      og: null,
    },
    reputation: null,
    adult: false,
    flags: [],
    ai: { provider: 'c0mpute', model: 'qwen3:4b' },
    batchId: 'b_test',
    submittedBy: { account: null, ip: '203.0.113.9' },
    submittedAt: new Date(0).toISOString(),
    ...over,
  }
}

describe('pure helpers', () => {
  it('urlVariants covers scheme, www and trailing slash', () => {
    const v = urlVariants('https://www.Acme.app')
    expect(v).toContain('https://acme.app')
    expect(v).toContain('https://www.acme.app/')
    expect(v).toContain('http://acme.app')
    expect(v).toHaveLength(8)
    expect(urlVariants('not a url')).toEqual([])
  })

  it('listingUrlFor stores the final origin without a path', () => {
    expect(listingUrlFor({ url: 'https://www.acme.app/en/', origin: 'https://acme.app' })).toBe('https://www.acme.app')
    expect(listingUrlFor({ url: '', origin: 'https://acme.app' })).toBe('https://acme.app')
  })

  it('storagePathFromUrl reads the path inside one bucket only', () => {
    expect(storagePathFromUrl(`${STORAGE}/submission-screenshots/bulk/a.app/1.png`, 'submission-screenshots')).toBe('bulk/a.app/1.png')
    expect(storagePathFromUrl(`${STORAGE}/software-images/x.png`, 'submission-screenshots')).toBeNull()
    expect(storagePathFromUrl('data:image/png;base64,AA', 'submission-screenshots')).toBeNull()
    expect(storagePathFromUrl(null, 'submission-screenshots')).toBeNull()
  })

  it('sniffImage trusts bytes, not names, and only what the logo bucket takes', () => {
    expect(sniffImage(PNG)?.mime).toBe('image/png')
    expect(sniffImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))?.ext).toBe('jpg')
    expect(sniffImage(new Uint8Array([0, 0, 1, 0, 1, 0]))?.ext).toBe('ico')
    expect(sniffImage(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull()
    expect(sniffImage(new TextEncoder().encode('GIF89a'))).toBeNull()
  })

  it('bulkClientIp prefers the proxy-set X-Real-IP and never returns nothing', () => {
    const req = (h: Record<string, string>) => new Request('https://x/api/submit/bulk', { headers: h })
    expect(bulkClientIp(req({ 'x-real-ip': '198.51.100.7', 'cf-connecting-ip': '1.2.3.4' }))).toBe('198.51.100.7')
    expect(bulkClientIp(req({ 'x-forwarded-for': '1.2.3.4, 198.51.100.8' }))).toBe('198.51.100.8')
    expect(bulkClientIp(req({}))).toBe('unknown')
  })
})

describe('listingFieldsFromRecord', () => {
  it('keeps one of the eight categories and normalises tags', () => {
    const f = listingFieldsFromRecord(record())
    expect(f.title).toBe('Acme')
    expect(f.url).toBe('https://acme.app')
    expect(f.category).toBe('Productivity')
    expect(f.tags).toEqual(['invoicing', 'freelance-tools'])
    expect(f.description).toMatch(/freelancers/)
  })

  it('falls back to Software for a category outside the list', () => {
    expect(listingFieldsFromRecord(record({ category: 'Games' })).category).toBe('Software')
  })

  it('puts an adult-flagged site in the members-only Adult category', () => {
    expect(listingFieldsFromRecord(record({ adult: true })).category).toBe('Adult')
    expect(listingFieldsFromRecord(record({ flags: ['adult'] })).category).toBe('Adult')
  })

  it('offers the model exactly the eight site categories', () => {
    expect([...BULK_CATEGORIES]).toEqual(['Software', 'Security', 'Productivity', 'Development', 'Design', 'Marketing', 'Analytics', 'Communication'])
  })
})

describe('createSaasrowAdapter', () => {
  const deps = (db: ReturnType<typeof fakeDb>) => ({ db, site: SITE, fetchImage: async () => PNG, now: () => 1000, log: () => {} })

  it('exists() matches www, scheme and trailing-slash variants and deeper URLs', async () => {
    const db = fakeDb([
      { id: 'a', url: 'https://www.acme.app/' },
      { id: 'b', url: 'https://tool.dev/app' },
    ])
    const adapter = createSaasrowAdapter(deps(db))
    expect(await adapter.exists('https://acme.app')).toBe(true)
    expect(await adapter.exists('https://tool.dev')).toBe(true)
    expect(await adapter.exists('https://other.app')).toBe(false)
  })

  it('upsert publishes approved, not badge-exempt, marked bulk, with logo, image and screenshot', async () => {
    const db = fakeDb()
    const adapter = createSaasrowAdapter(deps(db))
    const r = await adapter.upsert(record())
    expect(r.url).toBe(`${SITE}/software/id-1`)
    const row = db.inserts.software_submissions[0]
    expect(row).toMatchObject({
      url: 'https://acme.app',
      title: 'Acme',
      category: 'Productivity',
      status: 'approved',
      tier: 'free',
      badge_exempt: false,
      source: 'bulk',
      bulk_batch_id: 'b_test',
      image: 'bulk/acme.app/1-screenshot.png',
      logo: 'bulk-acme.app-1000.png',
    })
    expect(row.user_id).toBeUndefined()
    expect(row.assets_checked_at).toBeTruthy()
    expect(typeof row.management_token).toBe('string')
    expect(db.uploads).toContainEqual({ bucket: 'software-logos', path: 'bulk-acme.app-1000.png', mime: 'image/png' })
    expect(db.inserts.submission_screenshots[0]).toMatchObject({
      submission_id: 'id-1',
      storage_path: 'bulk/acme.app/1-screenshot.png',
      page_url: 'https://acme.app',
    })
  })

  it('upsert leaves the gaps for the complete-listing sweep when there is no screenshot or logo', async () => {
    const db = fakeDb()
    const adapter = createSaasrowAdapter({ ...deps(db), fetchImage: async () => null })
    await adapter.upsert(record({ screenshots: { desktop: null, og: null } }))
    const row = db.inserts.software_submissions[0]
    expect(row.logo).toBeNull()
    expect(row.image).toBeNull()
    expect(row.assets_checked_at).toBeNull()
    expect(db.inserts.submission_screenshots).toBeUndefined()
  })

  it('upsert never overwrites a listing that is already there', async () => {
    const db = fakeDb([{ id: 'human', url: 'https://acme.app' }])
    const adapter = createSaasrowAdapter(deps(db))
    expect((await adapter.upsert(record())).url).toBe(`${SITE}/software/human`)
    expect(db.inserts.software_submissions).toBeUndefined()
  })

  it('saveImage puts a desktop shot in the gallery bucket and, same path, the listing-image bucket', async () => {
    const db = fakeDb()
    const adapter = createSaasrowAdapter(deps(db))
    const url = await adapter.saveImage!({ origin: 'https://acme.app', kind: 'screenshot', bytes: PNG, mime: 'image/png', width: 1280, height: 900 })
    expect(url).toBe(`${STORAGE}/submission-screenshots/bulk/acme.app/1000-screenshot.png`)
    expect(db.uploads.map((u) => u.bucket)).toEqual(['submission-screenshots', 'software-images'])
    expect(new Set(db.uploads.map((u) => u.path)).size).toBe(1)
  })

  it('upsert records a badge the guided flow found, through the site checker, and only then', async () => {
    const db = fakeDb()
    const verifyBadge = vi.fn(async () => ({}))
    const adapter = createSaasrowAdapter({ ...deps(db), verifyBadge, isGuided: async () => true })
    await adapter.upsert(record())
    expect(verifyBadge).not.toHaveBeenCalled()
    await adapter.upsert(record({ origin: 'https://badged.app', url: 'https://badged.app/', host: 'badged.app', badgeVerified: true }))
    expect(verifyBadge).toHaveBeenCalledWith({ id: 'id-2', url: 'https://badged.app' })
    expect(db.inserts.software_submissions[1]).toMatchObject({ status: 'approved', badge_exempt: false, badge_verified_at: new Date(1000).toISOString() })
  })

  it('a guided listing follows the free tier: not exempt, so the trigger holds it until the badge is found', async () => {
    const db = fakeDb()
    const isGuided = vi.fn(async (id: string) => id === 'guided-batch')
    const adapter = createSaasrowAdapter({ ...deps(db), isGuided })
    await adapter.upsert(record({ batchId: 'guided-batch' }))
    await adapter.upsert(record({ origin: 'https://pasted.app', url: 'https://pasted.app/', host: 'pasted.app', batchId: 'paste-batch' }))
    expect(isGuided).toHaveBeenCalledWith('guided-batch')
    expect(db.inserts.software_submissions[0]).toMatchObject({ status: 'approved', badge_exempt: false })
    expect(db.inserts.software_submissions[0]).not.toHaveProperty('badge_verified_at')
    // A pasted list follows the same rule.
    expect(db.inserts.software_submissions[1]).toMatchObject({ status: 'approved', badge_exempt: false })
  })

  it('only an admin import is exempt from the badge', async () => {
    const db = fakeDb()
    const adapter = createSaasrowAdapter(deps(db))
    await adapter.upsert(record({ submittedBy: { account: 'admin:staff@example.com', ip: null } }))
    await adapter.upsert(record({ origin: 'https://member.app', url: 'https://member.app/', host: 'member.app', submittedBy: { account: 'user-1', ip: null } }))
    expect(db.inserts.software_submissions.map((r: { badge_exempt: boolean }) => r.badge_exempt)).toEqual([true, false])
  })

  it('a pasted record that somehow carries badgeVerified gets no verified date from us', async () => {
    const db = fakeDb()
    await createSaasrowAdapter(deps(db)).upsert(record({ badgeVerified: true }))
    expect(db.inserts.software_submissions[0]).toMatchObject({ badge_exempt: false })
    expect(db.inserts.software_submissions[0]).not.toHaveProperty('badge_verified_at')
  })

  it('a queue lookup that fails never waives the badge, nor loses the listing', async () => {
    const db = fakeDb()
    const adapter = createSaasrowAdapter({ ...deps(db), isGuided: async () => Promise.reject(new Error('db down')) })
    expect((await adapter.upsert(record())).url).toBe(`${SITE}/software/id-1`)
    expect(db.inserts.software_submissions[0]).toMatchObject({ badge_exempt: false })
  })

  it('a badge check that fails never loses the listing', async () => {
    const db = fakeDb()
    const adapter = createSaasrowAdapter({ ...deps(db), verifyBadge: async () => Promise.reject(new Error('site down')) })
    expect((await adapter.upsert(record({ badgeVerified: true }))).url).toBe(`${SITE}/software/id-1`)
  })

  it('badgeVerified() records a badge found after the listing went live', async () => {
    const db = fakeDb([{ id: 'live', url: 'https://acme.app' }])
    const verifyBadge = vi.fn(async () => ({}))
    const adapter = createSaasrowAdapter({ ...deps(db), verifyBadge })
    await adapter.badgeVerified!({ origin: 'https://acme.app', url: `${SITE}/software/live`, record: record() })
    expect(verifyBadge).toHaveBeenCalledWith({ id: 'live', url: 'https://acme.app' })
    await adapter.badgeVerified!({ origin: 'https://gone.app', url: null, record: record({ origin: 'https://gone.app', url: 'https://gone.app/' }) })
    expect(verifyBadge).toHaveBeenCalledTimes(1)
  })

  it('flags adult sites instead of rejecting them', () => {
    expect(createSaasrowAdapter(deps(fakeDb())).policy?.adult).toBe('flag')
  })
})

describe('the engine with the saasrow adapter', () => {
  const html = `<!doctype html><html lang="en"><head><title>Acme | Invoices for freelancers</title>
    <meta name="description" content="Acme sends invoices for freelancers, tracks who has paid and chases who has not.">
    <link rel="icon" href="/favicon.png"></head><body><h1>Acme</h1>
    <p>${'Send invoices, track payments, chase late clients and export everything for your accountant. '.repeat(20)}</p></body></html>`

  function engine(
    db: ReturnType<typeof fakeDb>,
    over: { page?: () => string; verifyBadge?: (row: { id: string; url: string }) => Promise<unknown>; badge?: boolean } = {},
  ) {
    const store = memoryStore()
    return createBulkSubmit({
      // Wired as getBulk() wires it.
      adapter: createSaasrowAdapter({
        db,
        site: SITE,
        fetchImage: async () => PNG,
        now: () => 1000,
        log: () => {},
        verifyBadge: over.verifyBadge,
        isGuided: guidedBatches(store),
      }),
      store,
      // The same badge option getBulk() passes.
      badge: over.badge ? { url: `${SITE}/`, label: 'Listed on SaaSRow', html: (r) => guidedBadgeHtml(r, SITE), required: false } : undefined,
      fetcher: {
        check: async (u: string) => new URL(u),
        page: async (u: string) => ({ url: u, status: 200, headers: { 'content-type': 'text/html' }, text: over.page?.() ?? html, via: 'test' }),
        json: async () => null,
      },
      screenshot: {
        capture: async () => ({ desktop: { bytes: PNG, mime: 'image/png', width: 1280, height: 900, via: 'test' }, errors: [] }),
      },
      ai: {
        generateObject: async () => ({
          object: { short: 'Acme sends invoices.', long: 'Acme sends invoices for freelancers and tracks payments.', category: 'Productivity', tags: ['invoicing'], quality: 80, spam: false, reason: 'useful' },
          provider: 'test',
          model: 'test',
        }),
      },
      reputation: false,
      indexNow: false,
      limits: { perIpPerDay: BULK_LIMITS.anonymousPerIpPerDay, perAccountPerDay: Infinity },
      backoffMs: 1,
      pollMs: 5,
    })
  }

  it('takes a pasted list to published listings with no human step', async () => {
    const db = fakeDb([{ id: 'old', url: 'https://listed.app' }])
    const bulk = engine(db)
    const r = await bulk.submit('acme.app\nlisted.app\nnot a domain', { ip: '203.0.113.9' })
    expect(r.accepted).toBe(2)
    await bulk.drain({ timeoutMs: 10_000 })
    const s = await bulk.status(r.batchId)
    const byOrigin = Object.fromEntries(s!.items.map((i) => [i.origin, i]))
    expect(byOrigin['https://acme.app'].state).toBe('done')
    expect(byOrigin['https://acme.app'].url).toBe(`${SITE}/software/id-2`)
    expect(byOrigin['https://listed.app'].state).toBe('rejected')
    const row = db.inserts.software_submissions[0]
    expect(row).toMatchObject({ status: 'approved', badge_exempt: false, source: 'bulk', category: 'Productivity' })
    expect(String(row.image)).toMatch(/^bulk\/acme\.app\//)
  })

  it('caps anonymous callers per IP', async () => {
    const bulk = engine(fakeDb())
    const list = Array.from({ length: 60 }, (_, i) => `site${i}.example.com`).join('\n')
    const r = await bulk.submit(list, { ip: '203.0.113.10' })
    expect(r.accepted).toBe(50)
    expect(r.truncated).toBe(10)
    await expect(bulk.submit('one-more.example.com', { ip: '203.0.113.10' })).rejects.toThrow(/daily limit of 50/)
  })

  it('caps members per account and leaves admins uncapped', async () => {
    const bulk = withMemberCap(engine(fakeDb()), 3)
    const list = 'a1.example.com b1.example.com c1.example.com d1.example.com'
    const member = await bulk.submit(list, { account: 'user:u1', ip: '203.0.113.11' })
    expect(member.accepted).toBe(3)
    expect(member.truncated).toBe(1)
    await expect(bulk.submit('e1.example.com', { account: 'user:u1', ip: null })).rejects.toThrow(/daily limit of 3/)
    const admin = await bulk.submit(list, { account: 'admin:staff@example.com', ip: '203.0.113.11' })
    expect(admin.accepted).toBe(4)
  })

  /** Tick until the batch's one item satisfies `until`. */
  async function settle(bulk: ReturnType<typeof engine>, batchId: string, until: (item: Record<string, any>) => boolean) {
    for (let i = 0; i < 400; i++) {
      await bulk.tick()
      const s = await bulk.status(batchId)
      if (s && until(s.items[0] as Record<string, any>)) return s as Record<string, any>
      await new Promise((r) => setTimeout(r, 5))
    }
    throw new Error('did not settle')
  }

  it('guided: holds the listing for review, hands out the by-domain badge, publishes with the edits', async () => {
    const db = fakeDb()
    const verifyBadge = vi.fn(async () => ({}))
    const bulk = engine(db, { badge: true, verifyBadge })
    const { batchId } = await bulk.submit('acme.app', { ip: '203.0.113.12', review: true })
    const held = await settle(bulk, batchId, (i) => i.awaiting === 'review')
    expect(held.finished).toBe(false)
    expect(db.inserts.software_submissions).toBeUndefined()
    expect(held.guided.categories).toEqual([...BULK_CATEGORIES])
    expect(held.guided.badge).toMatchObject({ required: false, host: 'saasrow.pwa.pit.world' })
    expect(held.guided.badge.html).toContain(`href="${SITE}/for?site=acme.app"`)

    // No badge on the page: not verified. Skipping publishes it under the free
    // tier's rule (not exempt), which the database holds until the badge is found.
    expect(await bulk.verifyBadge(batchId)).toMatchObject({ verified: false })
    await bulk.review(batchId, { name: 'Acme Invoices', category: 'Marketing' })
    const done = await settle(bulk, batchId, (i) => i.state === 'done')
    expect(done.items[0].url).toBe(`${SITE}/software/id-1`)
    expect(db.inserts.software_submissions[0]).toMatchObject({ title: 'Acme Invoices', category: 'Marketing', status: 'approved', badge_exempt: false, source: 'bulk' })
    expect(db.inserts.software_submissions[0]).not.toHaveProperty('badge_verified_at')
    expect(verifyBadge).not.toHaveBeenCalled()
  })

  it('a pasted list through the same engine needs the badge too', async () => {
    const db = fakeDb()
    const bulk = engine(db, { badge: true })
    const { batchId } = await bulk.submit('acme.app', { ip: '203.0.113.14' })
    await settle(bulk, batchId, (i) => i.state === 'done')
    expect(db.inserts.software_submissions[0]).toMatchObject({ status: 'approved', badge_exempt: false })
  })

  it('guided: a badge on the homepage is verified and recorded on the new listing', async () => {
    const db = fakeDb()
    const verifyBadge = vi.fn(async () => ({}))
    const withBadge = html.replace('</body>', `${guidedBadgeHtml({ origin: 'https://acme.app', url: 'https://acme.app/' }, SITE)}</body>`)
    const bulk = engine(db, { badge: true, verifyBadge, page: () => withBadge })
    const { batchId } = await bulk.submit('acme.app', { ip: '203.0.113.13', review: true })
    await settle(bulk, batchId, (i) => i.awaiting === 'review')
    expect(await bulk.verifyBadge(batchId)).toMatchObject({ verified: true })
    await bulk.review(batchId)
    await settle(bulk, batchId, (i) => i.state === 'done')
    expect(verifyBadge).toHaveBeenCalledWith({ id: 'id-1', url: 'https://acme.app' })
    expect(db.inserts.software_submissions[0]).toMatchObject({ status: 'approved', badge_exempt: false, badge_verified_at: new Date(1000).toISOString() })
  })
})

describe('guidedBadgeHtml', () => {
  it('is the by-domain badge the site checker accepts for that listing', async () => {
    const { linksBack } = await import('@/lib/badgeShared')
    const snippet = guidedBadgeHtml({ origin: 'https://www.acme.app', url: 'https://www.acme.app/pricing' }, `${SITE}/`)
    expect(snippet).toContain(`href="${SITE}/for?site=acme.app"`)
    expect(snippet).toContain(`src="${SITE}/for.svg?site=acme.app"`)
    expect(linksBack(`<footer>${snippet}</footer>`, 'any-id', SITE, 'https://www.acme.app')).toBe(true)
    expect(linksBack(`<footer>${snippet}</footer>`, 'any-id', SITE, 'https://other.app')).toBe(false)
  })

  it('falls back to a plain link when there is no record yet', () => {
    expect(guidedBadgeHtml(null, SITE)).toBe(`<a href="${SITE}/">Listed on SaaSRow</a>`)
  })
})
