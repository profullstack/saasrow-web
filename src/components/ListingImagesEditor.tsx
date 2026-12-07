'use client'

import { useState, type ChangeEvent } from 'react'
import {
  LISTING_IMAGE_ACCEPT,
  LISTING_IMAGE_RULES,
  listingImageUrl,
  megabytes,
  type ListingImageKind,
} from '../lib/listingImageRules'

interface ListingImagesEditorProps {
  listing: { id: string; title: string; logo: string | null; image: string | null }
  managementToken?: string
  /** Called with the stored file names after an upload. */
  onSaved?: (patch: { logo?: string; image?: string }) => void
}

type Note = { kind: 'ok' | 'error'; text: string }

/** The file name at the end of a storage URL. */
function fileNameFromUrl(url: string | null | undefined): string | undefined {
  if (!url) return undefined
  const name = url.split('?')[0].split('/').pop()
  return name ? decodeURIComponent(name) : undefined
}

/**
 * The owner's logo and cover image for a listing: what is there now, and a
 * file picker to upload or replace each. Uploads go to this site's own API,
 * which checks size and type and stores the file.
 */
export function ListingImagesEditor({ listing, managementToken, onSaved }: ListingImagesEditorProps) {
  const [busy, setBusy] = useState<ListingImageKind | null>(null)
  const [notes, setNotes] = useState<Partial<Record<ListingImageKind, Note>>>({})
  const [broken, setBroken] = useState<Partial<Record<ListingImageKind, string>>>({})

  if (!managementToken) return null

  const upload = async (kind: ListingImageKind, e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = '' // picking the same file again still fires a change
    if (!file) return
    const rule = LISTING_IMAGE_RULES[kind]
    const say = (note: Note) => setNotes((prev) => ({ ...prev, [kind]: note }))

    if (file.size > rule.maxBytes) {
      say({ kind: 'error', text: `That file is ${megabytes(file.size)}. The limit is ${megabytes(rule.maxBytes)}.` })
      return
    }

    setBusy(kind)
    setNotes((prev) => ({ ...prev, [kind]: undefined }))
    try {
      const form = new FormData()
      form.append(kind, file)
      const res = await fetch(`/api/v1/listings/${listing.id}/images`, {
        method: 'POST',
        headers: { 'x-management-token': managementToken },
        body: form,
      })
      const body = await res.json().catch(() => null)
      if (!res.ok) {
        say({ kind: 'error', text: body?.error?.message || `Upload failed (${res.status}). Try again in a minute.` })
        return
      }
      const stored = fileNameFromUrl(kind === 'logo' ? body?.data?.logo_url : body?.data?.image_url)
      if (stored) onSaved?.({ [kind]: stored })
      say({ kind: 'ok', text: 'Uploaded. It is on your listing now.' })
    } catch {
      say({ kind: 'error', text: 'Upload failed. Check your connection and try again.' })
    } finally {
      setBusy(null)
    }
  }

  const slot = (kind: ListingImageKind) => {
    const rule = LISTING_IMAGE_RULES[kind]
    const current = kind === 'logo' ? listing.logo : listing.image
    const missing = !current || broken[kind] === current
    const note = notes[kind]
    return (
      <div className="flex-1 min-w-0">
        <div className="text-white/90 text-sm font-ubuntu font-medium mb-2">{rule.label}</div>
        <div
          className={`rounded-lg border border-white/10 bg-black/30 flex items-center justify-center overflow-hidden mb-2 ${
            kind === 'logo' ? 'w-20 h-20' : 'w-full h-32'
          }`}
        >
          {missing ? (
            <span className="text-white/50 text-xs font-ubuntu px-2 text-center">
              {current ? 'File missing. Upload a new one.' : 'None yet'}
            </span>
          ) : (
            <img
              src={listingImageUrl(kind, current, process.env.NEXT_PUBLIC_SUPABASE_URL)}
              alt={`${listing.title} ${rule.label.toLowerCase()}`}
              className={kind === 'logo' ? 'max-w-full max-h-full object-contain' : 'w-full h-full object-cover'}
              onError={() => setBroken((prev) => ({ ...prev, [kind]: current }))}
            />
          )}
        </div>
        <label className="inline-block px-4 py-2 rounded-full border border-[#4FFFE3] text-[#4FFFE3] text-sm font-ubuntu font-bold cursor-pointer hover:bg-[#4FFFE3]/10 transition-colors">
          {busy === kind ? 'Uploading...' : missing ? `Upload ${rule.label.toLowerCase()}` : `Replace ${rule.label.toLowerCase()}`}
          <input
            type="file"
            accept={LISTING_IMAGE_ACCEPT}
            className="sr-only"
            disabled={busy !== null}
            onChange={(e) => upload(kind, e)}
            aria-label={`${rule.label} file`}
          />
        </label>
        <p className="text-white/50 text-xs font-ubuntu mt-2">
          PNG, JPEG, WebP or GIF, up to {megabytes(rule.maxBytes)}.
        </p>
        {note && (
          <p role="status" className={`text-sm font-ubuntu mt-1 ${note.kind === 'ok' ? 'text-green-400' : 'text-red-400'}`}>
            {note.text}
          </p>
        )}
      </div>
    )
  }

  return (
    <div className="rounded-xl p-4 mb-4 border border-white/10 bg-black/20">
      <h3 className="text-white font-bold font-ubuntu mb-3">Logo and cover image</h3>
      <div className="flex flex-col sm:flex-row gap-6">
        {slot('logo')}
        {slot('image')}
      </div>
    </div>
  )
}
