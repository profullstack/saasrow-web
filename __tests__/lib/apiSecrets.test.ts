import { describe, it, expect, vi } from 'vitest'

const select = vi.fn()
vi.mock('@/lib/supabaseServer', () => ({
  createSupabaseServerClient: async () => ({
    from: () => ({
      select: (cols: string) => {
        select(cols)
        return {
          eq: () => ({
            maybeSingle: async () => ({
              data: { id: 'a', title: 'X', management_token: 'secret', payment_id: 'p', stripe_payment_id: 's' },
              error: null,
            }),
          }),
        }
      },
    }),
  }),
}))

import { getSubmissionById, stripSecrets } from '@/lib/api'

describe('listing secrets never reach the public page', () => {
  it('stripSecrets removes the management token and payment ids', () => {
    const out = stripSecrets({ id: 'a', management_token: 't', payment_id: 'p', stripe_payment_id: 's', title: 'X' })
    expect(out).toEqual({ id: 'a', title: 'X' })
  })

  it('getSubmissionById asks only for public columns and strips secrets', async () => {
    const row = await getSubmissionById('a')
    const cols = String(select.mock.calls[0][0])
    expect(cols).not.toContain('*')
    expect(cols).not.toMatch(/management_token|payment_id/)
    expect(row).toEqual({ id: 'a', title: 'X' })
  })
})
