import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const ID = 'b1bc9fc5-23f2-491c-a9bc-84734c67e837'
const answer = (status: number, type: string, body: BodyInit) =>
  (async () => new Response(body, { status, headers: { 'content-type': type } })) as unknown as typeof fetch

describe('edge functions run AI on c0mpute only', () => {
  it('no function names a paid AI vendor', () => {
    const root = join(__dirname, '../../supabase/functions')
    for (const file of readdirSync(root, { recursive: true }) as string[]) {
      if (!file.endsWith('.ts')) continue
      expect(readFileSync(join(root, file), 'utf8'), file).not.toMatch(/api\.openai\.com|npm:openai|generativelanguage|api\.anthropic|(OPENAI|GEMINI|ANTHROPIC)_API_KEY/)
    }
  })
})

describe('c0mpute images', () => {
  beforeEach(() => vi.stubGlobal('Deno', { env: { get: () => undefined, toObject: () => ({}) } }))
  afterEach(() => vi.unstubAllGlobals())
  const load = () => import('../../supabase/functions/_shared/c0mputeImage')

  it('starts a job, and gives the reason when it cannot', async () => {
    const { startC0mputeImage } = await load()
    expect(await startC0mputeImage('x', 'landscape', answer(202, 'application/json', JSON.stringify({ id: ID })))).toBe(ID)
    await expect(startC0mputeImage('x', 'landscape', answer(429, 'application/json', '{"error":"daily limit"}'))).rejects.toThrow('daily limit')
  })

  it('tells pending, restarting, done and failed apart', async () => {
    const { pollC0mputeImage } = await load()
    expect((await pollC0mputeImage(ID, answer(202, 'application/json', '{}'))).state).toBe('pending')
    expect((await pollC0mputeImage(ID, answer(503, 'text/html', '<html>'))).state).toBe('pending')
    expect(await pollC0mputeImage(ID, answer(200, 'image/png', 'png'))).toMatchObject({ state: 'done', type: 'image/png' })
    expect(await pollC0mputeImage(ID, answer(500, 'application/json', '{"error":"no worker"}'))).toEqual({ state: 'failed', error: 'no worker' })
    expect((await pollC0mputeImage('../x')).state).toBe('failed')
  })
})
