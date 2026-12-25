import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'

vi.mock('../../src/components/Header', () => ({ Header: () => null }))
vi.mock('../../src/components/Footer', () => ({ Footer: () => null }))

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const sub = (n: number, status: string) => ({
  id: uuid(n), title: `App ${n}`, url: `https://app${n}.test`, description: 'd', category: 'c', status,
  submitted_at: '2026-12-20T00:00:00Z', submission_contacts: { email: `o${n}@app.test` },
})
const listings = [sub(0, 'pending'), ...Array.from({ length: 12 }, (_, i) => sub(i + 1, 'unverified')), sub(13, 'approved')]

vi.mock('@/lib/clientApi', () => ({
  callFn: vi.fn(async (name: string, opts?: { body?: { confirm_paid?: boolean } }) => {
    if (name === 'admin-submissions') {
      return opts?.body?.confirm_paid
        ? new Response(JSON.stringify({ data: { status: 'rejected' } }))
        : new Response(JSON.stringify({ code: 'paid_listing', error: 'paid' }), { status: 409 })
    }
    return new Response(JSON.stringify(name === 'submissions' ? { data: listings } : {}))
  }),
}))

import AdminPage from '../../src/views/Admin'

/** App 1 has the badge now, App 2 is down, the rest have none. */
const calls: string[][] = []
beforeEach(() => {
  calls.length = 0
  sessionStorage.setItem('adminEmail', 'a@b.test')
  sessionStorage.setItem('adminToken', 'tok')
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url !== '/api/admin/badge-recheck') return new Response(JSON.stringify({ owners: [], sent_7d: 0 }))
    const { ids } = JSON.parse(String(init?.body))
    calls.push(ids)
    return new Response(JSON.stringify({
      results: ids.map((id: string) => {
        const verified = id === uuid(1)
        return { id, verified, reachable: id !== uuid(2), found_on: verified ? 'https://app1.test/' : null, status: verified ? 'pending' : 'unverified', verified_at: null, checked_at: '2026-12-25T00:00:00Z' }
      }),
    }))
  }))
})
afterEach(() => {
  cleanup()
  sessionStorage.clear()
  vi.unstubAllGlobals()
})

describe('admin badge queue', () => {
  it('opens on what can be reviewed: listings without a badge are in their own queue', async () => {
    render(<AdminPage />)
    await screen.findByText('App 0')
    expect(screen.queryByText('App 1')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /needs badge \(all\) \(12\)/i }))
    expect(screen.getByText('App 1')).toBeTruthy()
    expect(screen.queryByText('App 0')).toBeNull()
  })

  it('Recheck badge moves a listing that has it now to review, and leaves the others', async () => {
    render(<AdminPage />)
    await screen.findByText('App 0')
    fireEvent.click(screen.getByRole('button', { name: /needs badge \(all\)/i }))
    fireEvent.click(screen.getAllByRole('button', { name: 'Recheck badge' })[2])
    await screen.findByText(/No badge on the site/)
    expect(screen.getByText('App 3')).toBeTruthy()
    fireEvent.click(screen.getAllByRole('button', { name: 'Recheck badge' })[0])
    await waitFor(() => expect(screen.queryByText('App 1')).toBeNull())
    expect(screen.getByRole('button', { name: /has badge \(2\)/i })).toBeTruthy()
  })

  it('Recheck All walks the whole queue ten at a time', async () => {
    render(<AdminPage />)
    await screen.findByText('App 0')
    fireEvent.click(screen.getByRole('button', { name: /needs badge \(all\)/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Recheck All (12)' }))
    await screen.findByText(/Rechecked 12 of 12: 1 has the badge now/)
    expect(calls.map((c) => c.length)).toEqual([10, 2])
    expect(screen.getByText(/Could not read the site/)).toBeTruthy()
  })

  it('Reject on a paid listing asks first, and only a yes rejects it', async () => {
    render(<AdminPage />)
    await screen.findByText('App 0')
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }))
    await screen.findByText('This is a PAID listing')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByText('App 0')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm' }))
    await waitFor(() => expect(screen.queryByText('App 0')).toBeNull())
  })
})
