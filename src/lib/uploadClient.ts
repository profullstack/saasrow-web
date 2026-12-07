// Browser side of POST /api/upload (the submit form's logo and image).
//
// The server names the stored file itself and returns that name. The name it
// returns is the only one that exists in storage, so it is the one to save on
// the listing. The form used to save a name it made up in the browser, which
// left listings pointing at files that were never stored under that name
// (NoSuchKey on every hand-uploaded logo and cover image).

export type UploadBucket = 'software-logos' | 'software-images'

export type UploadResult = { ok: true; path: string } | { ok: false; error: string }

export async function uploadListingFile(
  bucket: UploadBucket,
  file: Blob,
  fetchFn: typeof fetch = fetch,
): Promise<UploadResult> {
  const form = new FormData()
  form.append('bucket', bucket)
  form.append('file', file)
  try {
    const res = await fetchFn('/api/upload', { method: 'POST', body: form })
    const json = await res.json().catch(() => null)
    if (!res.ok) return { ok: false, error: typeof json?.error === 'string' ? json.error : `upload failed (${res.status})` }
    const path = json?.data?.path
    if (typeof path !== 'string' || !path) return { ok: false, error: 'the server did not say where the file was stored' }
    return { ok: true, path }
  } catch {
    return { ok: false, error: 'could not reach the server' }
  }
}
