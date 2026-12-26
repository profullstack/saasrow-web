// Images on c0mpute (https://c0mpute.com). A worker draws one in minutes, longer
// than one edge request may live, so callers start a job and poll it.
const c0mputeUrl = () => (Deno.env.get('C0MPUTE_URL') || 'https://infernetprotocol.com').replace(/\/+$/, '')

function c0mputeHeaders(): Record<string, string> {
  const key = Deno.env.get('C0MPUTE_API_KEY')
  return key ? { authorization: `Bearer ${key}` } : {}
}

/** Queue one image. Returns the job id. */
export async function startC0mputeImage(
  prompt: string,
  size: 'landscape' | 'square' | 'portrait' = 'landscape',
  fetchFn: typeof fetch = fetch,
): Promise<string> {
  const res = await fetchFn(`${c0mputeUrl()}/api/chat/image`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json', ...c0mputeHeaders() },
    body: JSON.stringify({ prompt, size }),
    signal: AbortSignal.timeout(20_000),
  })
  const job = await res.json().catch(() => ({}))
  if (res.status !== 202 || typeof job?.id !== 'string') {
    throw new Error(`c0mpute image: ${typeof job?.error === 'string' ? job.error : `HTTP ${res.status}`}`)
  }
  return job.id
}

export type C0mputeImagePoll =
  | { state: 'done'; bytes: Uint8Array; type: string }
  | { state: 'pending' }
  | { state: 'failed'; error: string }

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp']

/** Is the image ready? One quick look, no waiting. */
export async function pollC0mputeImage(jobId: string, fetchFn: typeof fetch = fetch): Promise<C0mputeImagePoll> {
  if (!/^[0-9a-f-]{36}$/i.test(jobId)) return { state: 'failed', error: 'bad job id' }
  let res: Response
  try {
    res = await fetchFn(`${c0mputeUrl()}/api/chat/image/${jobId}`, {
      headers: c0mputeHeaders(),
      signal: AbortSignal.timeout(20_000),
    })
  } catch {
    return { state: 'pending' } // a dropped connection says nothing about the job
  }
  const type = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
  if (res.status === 200 && IMAGE_TYPES.includes(type)) {
    return { state: 'done', bytes: new Uint8Array(await res.arrayBuffer()), type }
  }
  const body = type.includes('json') ? await res.json().catch(() => ({})) : (await res.body?.cancel(), null)
  // 202 = still drawing; an HTML 5xx = Infernet restarting, the job lives on.
  if (res.status === 202 || (res.status >= 500 && !body)) return { state: 'pending' }
  return { state: 'failed', error: typeof body?.error === 'string' ? body.error : `HTTP ${res.status}` }
}
