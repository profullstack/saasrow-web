import { ApiError, corsPreflight, errorToResponse, jsonResponse } from '@/lib/publicApi'
import { requirePrincipal } from '@/lib/apiAuth'
import { setOwnedListingImages } from '@/lib/listings'
import { LISTING_IMAGE_RULES, decodeBase64Image, type ListingImageKind } from '@/lib/listingImageRules'

// Upload or replace a listing's logo and cover image.
//
//   multipart/form-data   fields "logo" and/or "image", each one file
//   application/json      { "logo_base64": "...", "image_base64": "..." }
//
// PNG, JPEG, WebP or GIF, checked by content. Logo up to 2 MB, cover up to 5 MB.
export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ id: string }> }

// Both files at their limits plus multipart or base64 overhead.
const MAX_BODY_BYTES = 10 * 1024 * 1024

export function OPTIONS() {
  return corsPreflight()
}

async function filesFromRequest(req: Request): Promise<Partial<Record<ListingImageKind, Uint8Array>>> {
  const declared = Number(req.headers.get('content-length') ?? 0)
  if (declared > MAX_BODY_BYTES) throw new ApiError(413, 'Upload too large. Logo up to 2 MB, cover image up to 5 MB.')

  const files: Partial<Record<ListingImageKind, Uint8Array>> = {}
  const type = (req.headers.get('content-type') ?? '').toLowerCase()

  if (type.startsWith('multipart/form-data')) {
    let form: FormData
    try {
      form = await req.formData()
    } catch {
      throw new ApiError(400, 'Could not read the upload. Send multipart/form-data with a "logo" and/or "image" file.')
    }
    for (const kind of ['logo', 'image'] as const) {
      // "cover" is accepted as another name for the cover image.
      const value = form.get(kind) ?? (kind === 'image' ? form.get('cover') : null)
      if (value === null || value === '') continue
      if (typeof value === 'string') throw new ApiError(400, `${LISTING_IMAGE_RULES[kind].label}: send a file, not text`)
      files[kind] = new Uint8Array(await value.arrayBuffer())
    }
    return files
  }

  if (type.startsWith('application/json')) {
    const text = await req.text()
    if (text.length > MAX_BODY_BYTES) throw new ApiError(413, 'Upload too large. Logo up to 2 MB, cover image up to 5 MB.')
    let body: Record<string, unknown>
    try {
      body = JSON.parse(text || '{}')
    } catch {
      throw new ApiError(400, 'Invalid JSON body')
    }
    for (const kind of ['logo', 'image'] as const) {
      const value = body?.[`${kind}_base64`]
      if (value === undefined || value === null || value === '') continue
      const bytes = decodeBase64Image(value)
      if (!bytes) throw new ApiError(400, `${kind}_base64 must be a base64 string`)
      files[kind] = bytes
    }
    return files
  }

  throw new ApiError(415, 'Send multipart/form-data (fields "logo", "image") or JSON (logo_base64, image_base64)')
}

export async function POST(req: Request, ctx: Ctx) {
  try {
    const principal = await requirePrincipal(req)
    const { id } = await ctx.params
    const files = await filesFromRequest(req)
    return jsonResponse({ data: await setOwnedListingImages(principal, id, files) })
  } catch (error) {
    return errorToResponse(error, 'api/v1/listings/[id]/images')
  }
}
