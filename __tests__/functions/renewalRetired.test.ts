import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { RENEWAL_RETIRED_MESSAGE, renewalRetiredResponse } from '../../supabase/functions/_shared/renewalRetired'

const root = join(__dirname, '..', '..')

describe('renew-listing (issue #72)', () => {
  it('tells every caller, with any token or none, that there is nothing to renew', () => {
    const { status, body } = renewalRetiredResponse('POST')
    expect(status).toBe(410)
    expect(body).toMatchObject({ code: 'renewal_retired', renewed: false, expires_at: null })
    expect(body?.error).toBe(RENEWAL_RETIRED_MESSAGE)
    expect(RENEWAL_RETIRED_MESSAGE).toMatch(/no longer expire/)
    expect(RENEWAL_RETIRED_MESSAGE).not.toMatch(/Invalid token/i)
  })

  it('answers the CORS preflight', () => {
    expect(renewalRetiredResponse('OPTIONS')).toEqual({ status: 200, body: null })
  })

  it('the function no longer checks a token or writes an expiry', () => {
    const src = readFileSync(join(root, 'supabase/functions/renew-listing/index.ts'), 'utf8')
    expect(src).not.toMatch(/user_tokens|expires_at|Invalid token/)
  })

  it('the manage page has no renew button and shows save errors in the page', () => {
    const src = readFileSync(join(root, 'src/views/ManageListings.tsx'), 'utf8')
    expect(src).not.toMatch(/renew-listing|Renew \(Free\)|Renewal error/)
    // Save used to send PUT to a function that only answers 405.
    expect(src).not.toMatch(/method: 'PUT'/)
    expect(src).toMatch(/setAlertMessage\(\{ type: 'error'/)
  })
})
