// Rules for the logo and cover image an owner uploads for a listing.
// Pure, so the API route, the MCP tool, the manage page and the tests agree
// on what is accepted.

export type ListingImageKind = 'logo' | 'image'

export const LISTING_IMAGE_RULES: Record<
  ListingImageKind,
  { bucket: 'software-logos' | 'software-images'; maxBytes: number; label: string }
> = {
  logo: { bucket: 'software-logos', maxBytes: 2 * 1024 * 1024, label: 'Logo' },
  image: { bucket: 'software-images', maxBytes: 5 * 1024 * 1024, label: 'Cover image' },
}

/** What the file picker offers. The server decides from the bytes, not from this. */
export const LISTING_IMAGE_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif'

const TYPES = {
  png: { contentType: 'image/png', ext: 'png' },
  jpeg: { contentType: 'image/jpeg', ext: 'jpg' },
  webp: { contentType: 'image/webp', ext: 'webp' },
  gif: { contentType: 'image/gif', ext: 'gif' },
} as const

export type SniffedImage = (typeof TYPES)[keyof typeof TYPES]

function startsWith(bytes: Uint8Array, signature: number[], offset = 0): boolean {
  if (bytes.length < offset + signature.length) return false
  return signature.every((b, i) => bytes[offset + i] === b)
}

/** The image type the bytes really are, or null. The declared type is never trusted. */
export function sniffImageType(bytes: Uint8Array): SniffedImage | null {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return TYPES.png
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return TYPES.jpeg
  if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38])) return TYPES.gif
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return TYPES.webp
  return null
}

export function megabytes(bytes: number): string {
  return `${Math.round((bytes / (1024 * 1024)) * 10) / 10} MB`
}

export type ListingImageCheck =
  | { ok: true; contentType: string; ext: string }
  | { ok: false; status: 400 | 413; error: string }

/** Size and type check for one uploaded file. */
export function checkListingImage(kind: ListingImageKind, bytes: Uint8Array): ListingImageCheck {
  const rule = LISTING_IMAGE_RULES[kind]
  if (bytes.length === 0) return { ok: false, status: 400, error: `${rule.label}: the file is empty` }
  if (bytes.length > rule.maxBytes) {
    return {
      ok: false,
      status: 413,
      error: `${rule.label}: the file is ${megabytes(bytes.length)}, the limit is ${megabytes(rule.maxBytes)}`,
    }
  }
  const type = sniffImageType(bytes)
  if (!type) return { ok: false, status: 400, error: `${rule.label}: must be a PNG, JPEG, WebP or GIF image` }
  return { ok: true, contentType: type.contentType, ext: type.ext }
}

/** Decode a base64 string or data URL (JSON and MCP callers). Null when it is not base64. */
export function decodeBase64Image(value: unknown): Uint8Array | null {
  if (typeof value !== 'string') return null
  const raw = value.replace(/^data:[^;,]*;base64,/i, '').replace(/\s+/g, '')
  if (!raw || !/^[A-Za-z0-9+/_-]+={0,2}$/.test(raw)) return null
  try {
    return new Uint8Array(Buffer.from(raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64'))
  } catch {
    return null
  }
}

/** Public URL of a stored logo or cover image. Some older rows hold a full URL. */
export function listingImageUrl(kind: ListingImageKind, value: string, supabaseUrl: string | undefined): string {
  if (/^https?:\/\//i.test(value)) return value
  const base = (supabaseUrl ?? '').replace(/\/+$/, '')
  return `${base}/storage/v1/object/public/${LISTING_IMAGE_RULES[kind].bucket}/${value}`
}
