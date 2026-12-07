import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { isInternalUrl, publicStorageUrl } from '../../supabase/functions/_shared/listingAssets'

const root = join(__dirname, '..', '..')

describe('internal storage hosts (issue #101)', () => {
  it('spots hosts no browser can reach', () => {
    for (const url of [
      'http://api-gw:8000/storage/v1/object/public/b/x.png',
      'https://api-gw:8000/storage/v1/object/public/b/x.png',
      'http://kong:8000/x',
      'http://localhost:54321/x',
      'http://127.0.0.1/x',
      'http://10.0.0.5/x',
      'http://172.18.0.4:8000/x',
      'http://192.168.1.2/x',
      'not a url',
      '',
    ]) {
      expect(isInternalUrl(url), url).toBe(true)
    }
    expect(isInternalUrl('https://storage.example.com/storage/v1/object/public/b/x.png')).toBe(false)
  })

  it('a rebased link is public; without a public base it stays internal and is caught', () => {
    const internal = 'http://api-gw:8000/storage/v1/object/public/b/x.png'
    expect(isInternalUrl(publicStorageUrl(internal, 'https://storage.example.com'))).toBe(false)
    expect(isInternalUrl(publicStorageUrl(internal, null))).toBe(true)
  })

  it('every edge function that asks storage for a public URL rebases it and checks it', () => {
    const dir = join(root, 'supabase/functions')
    const offenders: string[] = []
    for (const name of readdirSync(dir)) {
      for (const file of [join(dir, name, 'index.ts'), ...(name === '_shared' ? readdirSync(join(dir, name)).map((f) => join(dir, name, f)) : [])]) {
        if (!existsSync(file) || !file.endsWith('.ts')) continue
        const src = readFileSync(file, 'utf8')
        if (src.includes('getPublicUrl(') && !(src.includes('publicStorageUrl(') && src.includes('isInternalUrl('))) {
          offenders.push(file.slice(dir.length + 1))
        }
      }
    }
    expect(offenders).toEqual([])
  })
})
