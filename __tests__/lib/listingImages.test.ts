import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  LISTING_IMAGE_RULES,
  checkListingImage,
  decodeBase64Image,
  listingImageUrl,
  sniffImageType,
} from '@/lib/listingImageRules'
import { uploadListingFile } from '@/lib/uploadClient'

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0])
const GIF = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')
const ID = '11111111-2222-3333-4444-555555555555'

describe('listing image rules', () => {
  it('reads the type from the bytes', () => {
    expect(sniffImageType(PNG)?.ext).toBe('png')
    expect(sniffImageType(JPG)?.ext).toBe('jpg')
    expect(sniffImageType(GIF)?.ext).toBe('gif')
    expect(sniffImageType(WEBP)?.ext).toBe('webp')
    expect(sniffImageType(SVG)).toBeNull()
    expect(sniffImageType(new Uint8Array([1, 2, 3]))).toBeNull()
  })

  it('accepts an image within the limit', () => {
    expect(checkListingImage('logo', PNG)).toEqual({ ok: true, contentType: 'image/png', ext: 'png' })
  })

  it('rejects an empty file, a wrong type and an oversized file, each with a reason', () => {
    expect(checkListingImage('logo', new Uint8Array())).toMatchObject({ ok: false, status: 400 })
    const wrong = checkListingImage('image', SVG)
    expect(wrong).toMatchObject({ ok: false, status: 400 })
    expect(!wrong.ok && wrong.error).toMatch(/PNG, JPEG, WebP or GIF/)

    const big = new Uint8Array(LISTING_IMAGE_RULES.logo.maxBytes + 1)
    big.set(PNG)
    const tooBig = checkListingImage('logo', big)
    expect(tooBig).toMatchObject({ ok: false, status: 413 })
    expect(!tooBig.ok && tooBig.error).toMatch(/limit is 2 MB/)
    // The same bytes fit the cover image limit.
    expect(checkListingImage('image', big).ok).toBe(true)
  })

  it('decodes base64 and data URLs, and refuses anything else', () => {
    const b64 = Buffer.from(PNG).toString('base64')
    expect(Array.from(decodeBase64Image(b64) ?? [])).toEqual(Array.from(PNG))
    expect(Array.from(decodeBase64Image(`data:image/png;base64,${b64}`) ?? [])).toEqual(Array.from(PNG))
    expect(decodeBase64Image('not base64!')).toBeNull()
    expect(decodeBase64Image(42)).toBeNull()
    expect(decodeBase64Image('')).toBeNull()
  })

  it('builds the public storage URL and passes full URLs through', () => {
    expect(listingImageUrl('logo', 'a.png', 'https://storage.test/')).toBe(
      'https://storage.test/storage/v1/object/public/software-logos/a.png',
    )
    expect(listingImageUrl('image', 'https://cdn.test/x.jpg', 'https://storage.test')).toBe('https://cdn.test/x.jpg')
  })
})

describe('uploadListingFile (submit form)', () => {
  it('returns the name the server stored the file under, not a name made in the browser', async () => {
    const fetchFn = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const form = init?.body as FormData
      expect(form.get('bucket')).toBe('software-logos')
      // No client-chosen path is sent any more.
      expect(form.get('path')).toBeNull()
      return new Response(JSON.stringify({ data: { path: '1789230113304-f248bf38.png' } }), { status: 200 })
    })
    const result = await uploadListingFile('software-logos', new Blob([PNG]), fetchFn as unknown as typeof fetch)
    expect(result).toEqual({ ok: true, path: '1789230113304-f248bf38.png' })
  })

  it('reports the server error text', async () => {
    const fetchFn = async () => new Response(JSON.stringify({ error: 'File too large (max 5MB)' }), { status: 400 })
    expect(await uploadListingFile('software-images', new Blob([JPG]), fetchFn as unknown as typeof fetch)).toEqual({
      ok: false,
      error: 'File too large (max 5MB)',
    })
  })

  it('fails when the server gives no stored name, so nothing unknown is saved', async () => {
    const fetchFn = async () => new Response(JSON.stringify({ data: {} }), { status: 200 })
    const result = await uploadListingFile('software-logos', new Blob([PNG]), fetchFn as unknown as typeof fetch)
    expect(result.ok).toBe(false)
  })
})

// --- the owner upload behind POST /api/v1/listings/{id}/images --------------

const uploads: Array<{ bucket: string; name: string; size: number; contentType: string }> = []
const rowUpdates: Array<Record<string, unknown>> = []
let owned: Record<string, unknown> | null = null
let uploadError: { message: string } | null = null

function query(result: () => unknown) {
  const q: Record<string, unknown> = {}
  for (const m of ['select', 'eq', 'in', 'is', 'order', 'limit', 'neq']) q[m] = () => q
  q.maybeSingle = async () => ({ data: result(), error: null })
  q.single = async () => ({ data: result(), error: null })
  q.then = (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null })
  return q
}

vi.mock('@/lib/supabaseAdmin', () => ({
  getSupabaseAdmin: () => ({
    from: (table: string) => ({
      select: () => query(() => (table === 'software_submissions' ? owned : null)),
      update: (patch: Record<string, unknown>) => {
        if (table === 'software_submissions' && ('logo' in patch || 'image' in patch)) {
          rowUpdates.push(patch)
          owned = { ...(owned ?? {}), ...patch }
        }
        return query(() => owned)
      },
    }),
    storage: {
      from: (bucket: string) => ({
        upload: async (name: string, bytes: Uint8Array, opts: { contentType: string }) => {
          if (uploadError) return { error: uploadError }
          uploads.push({ bucket, name, size: bytes.length, contentType: opts.contentType })
          return { error: null }
        },
      }),
    },
  }),
}))
vi.mock('@/lib/edgeProxy', () => ({ callEdgeFunction: vi.fn() }))

const principal = { userId: 'u1', email: 'owner@example.com', keyId: null, via: 'management_token' as const }

describe('setOwnedListingImages', () => {
  beforeEach(() => {
    uploads.length = 0
    rowUpdates.length = 0
    uploadError = null
    owned = { id: ID, title: 'Acme', url: 'https://acme.example', description: 'd', status: 'approved', tier: 'free', logo: 'old.png', image: null }
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://storage.test'
  })

  it('stores the file under a server-made name and points the listing at exactly that name', async () => {
    const { setOwnedListingImages } = await import('@/lib/listings')
    const result = await setOwnedListingImages(principal, ID, { logo: PNG, image: JPG })

    expect(uploads.map((u) => u.bucket)).toEqual(['software-logos', 'software-images'])
    expect(uploads[0].name).toMatch(/^\d{13}-[0-9a-f-]{36}\.png$/)
    expect(uploads[0].contentType).toBe('image/png')
    expect(uploads[1].name).toMatch(/^\d{13}-[0-9a-f-]{36}\.jpg$/)
    expect(rowUpdates).toEqual([{ logo: uploads[0].name, image: uploads[1].name }])
    expect(result.logo_url).toContain(uploads[0].name)
    expect(result.image_url).toContain(uploads[1].name)
  })

  it('changes only the image that was sent', async () => {
    const { setOwnedListingImages } = await import('@/lib/listings')
    await setOwnedListingImages(principal, ID, { image: WEBP })
    expect(uploads).toHaveLength(1)
    expect(Object.keys(rowUpdates[0])).toEqual(['image'])
  })

  it('rejects a bad file before anything is stored or written', async () => {
    const { setOwnedListingImages } = await import('@/lib/listings')
    await expect(setOwnedListingImages(principal, ID, { logo: PNG, image: SVG })).rejects.toMatchObject({ status: 400 })
    await expect(setOwnedListingImages(principal, ID, {})).rejects.toMatchObject({ status: 400 })
    expect(uploads).toHaveLength(0)
    expect(rowUpdates).toHaveLength(0)
  })

  it('answers 404 for a listing the caller does not own, and stores nothing', async () => {
    owned = null
    const { setOwnedListingImages } = await import('@/lib/listings')
    await expect(setOwnedListingImages(principal, ID, { logo: PNG })).rejects.toMatchObject({ status: 404 })
    expect(uploads).toHaveLength(0)
  })

  it('leaves the listing alone when storage refuses the file', async () => {
    uploadError = { message: 'disk full' }
    const { setOwnedListingImages } = await import('@/lib/listings')
    await expect(setOwnedListingImages(principal, ID, { logo: PNG })).rejects.toThrow(/upload failed/)
    expect(rowUpdates).toHaveLength(0)
  })
})
