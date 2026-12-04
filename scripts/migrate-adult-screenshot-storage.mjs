#!/usr/bin/env node
// Move legacy adult screenshots out of the public bucket. Back up every source
// object before the first storage mutation, verify the private copy, then
// remove the public copy and blank the public URL stored on the row.
import { mkdir, readFile, writeFile, chmod } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import path from 'node:path'

const args = process.argv.slice(2)
const apply = args.includes('--apply')
const backupAt = args.indexOf('--backup-dir')
const backupDir = backupAt >= 0 ? args[backupAt + 1] : null
const url = process.env.SUPABASE_URL
const key = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!url || !key) throw new Error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY')
if (apply && !backupDir) throw new Error('--apply requires --backup-dir')

const base = url.replace(/\/$/, '')
const auth = { apikey: key, authorization: `Bearer ${key}` }
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')

async function allRows(table, params) {
  const rows = []
  for (let from = 0; ; from += 1000) {
    const query = new URLSearchParams({ ...params, limit: '1000' })
    const response = await fetch(`${base}/rest/v1/${table}?${query}`, {
      headers: { ...auth, range: `${from}-${from + 999}` },
    })
    if (!response.ok) throw new Error(`${table} read failed: HTTP ${response.status}`)
    const data = await response.json()
    rows.push(...data)
    if (data.length < 1000) return rows
  }
}

const adults = await allRows('software_submissions', { select: 'id', status: 'eq.adult' })
const adultIds = adults.map((row) => row.id)
const rows = adultIds.length
  ? await allRows('submission_screenshots', {
      select: 'id,submission_id,screenshot_url,page_url,page_title,storage_path',
      submission_id: `in.(${adultIds.join(',')})`,
      screenshot_url: 'neq.',
    })
  : []

console.log(`legacy adult screenshots: ${rows.length}`)
if (!apply) {
  console.log('dry run; pass --apply --backup-dir <private-directory> to move them')
  process.exit(0)
}

await mkdir(backupDir, { recursive: true, mode: 0o700 })
await chmod(backupDir, 0o700)
const staged = []
const storageUrl = (bucket, keyPath) => `${base}/storage/v1/object/${bucket}/${keyPath.split('/').map(encodeURIComponent).join('/')}`
for (const row of rows) {
  if (!row.storage_path) throw new Error(`Screenshot ${row.id} has no storage path`)
  const response = await fetch(storageUrl('submission-screenshots', row.storage_path), { headers: auth })
  if (!response.ok) throw new Error(`Could not back up screenshot ${row.id}: HTTP ${response.status}`)
  const contentType = response.headers.get('content-type') || 'image/png'
  const bytes = Buffer.from(await response.arrayBuffer())
  const hash = digest(bytes)
  const ext = contentType === 'image/jpeg' ? 'jpg' : contentType === 'image/webp' ? 'webp' : 'png'
  const file = `${row.submission_id}-${row.id}.${ext}`
  const output = path.join(backupDir, file)
  try {
    await writeFile(output, bytes, { mode: 0o600, flag: 'wx' })
  } catch (cause) {
    if (cause.code !== 'EEXIST') throw cause
    const previous = await readFile(output)
    if (digest(previous) !== hash) throw new Error(`Existing backup differs for screenshot ${row.id}`)
  }
  staged.push({ row, file, hash, contentType, size: bytes.length })
}

const manifest = {
  created_at: new Date().toISOString(),
  project: url,
  screenshots: staged.map(({ row, file, hash, contentType, size }) => ({
    id: row.id,
    submission_id: row.submission_id,
    page_url: row.page_url,
    page_title: row.page_title,
    storage_path: row.storage_path,
    screenshot_url: row.screenshot_url,
    file,
    sha256: hash,
    content_type: contentType,
    size,
  })),
}
const manifestPath = path.join(backupDir, 'manifest.json')
await writeFile(manifestPath, JSON.stringify(manifest, null, 2), { mode: 0o600, flag: 'wx' }).catch(async (cause) => {
  if (cause.code !== 'EEXIST') throw cause
  const existing = JSON.parse(await readFile(manifestPath, 'utf8'))
  if (JSON.stringify(existing.screenshots.map((item) => [item.id, item.sha256])) !== JSON.stringify(manifest.screenshots.map((item) => [item.id, item.sha256]))) {
    throw new Error('Existing backup manifest differs from the current screenshots')
  }
})
await chmod(manifestPath, 0o600)

let moved = 0
for (const item of staged) {
  const { row, hash, contentType } = item
  const bytes = await readFile(path.join(backupDir, item.file))
  const upload = await fetch(storageUrl('adult-submission-screenshots', row.storage_path), {
    method: 'POST',
    headers: { ...auth, 'content-type': contentType, 'x-upsert': 'true' },
    body: bytes,
  })
  if (!upload.ok) throw new Error(`Private upload failed for screenshot ${row.id}: HTTP ${upload.status}`)
  const privateCopy = await fetch(storageUrl('adult-submission-screenshots', row.storage_path), { headers: auth })
  if (!privateCopy.ok || digest(Buffer.from(await privateCopy.arrayBuffer())) !== hash) {
    throw new Error(`Private copy verification failed for screenshot ${row.id}`)
  }
  const remove = await fetch(storageUrl('submission-screenshots', row.storage_path), { method: 'DELETE', headers: auth })
  if (!remove.ok) throw new Error(`Public object removal failed for screenshot ${row.id}: HTTP ${remove.status}`)
  const update = await fetch(`${base}/rest/v1/submission_screenshots?id=eq.${encodeURIComponent(row.id)}`, {
    method: 'PATCH',
    headers: { ...auth, 'content-type': 'application/json', prefer: 'return=minimal' },
    body: JSON.stringify({ screenshot_url: '' }),
  })
  if (!update.ok) throw new Error(`Screenshot row update failed for ${row.id}: HTTP ${update.status}`)
  moved += 1
}

console.log(`moved_private=${moved}\nbackup=${backupDir}`)
