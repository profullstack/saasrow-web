'use client'

import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { Header } from '../components/Header'
import { Footer } from '../components/Footer'

type Status = 'subscribed' | 'unsubscribed' | 'suppressed'

/**
 * Weekly digest preferences, reached from the digest footer. `?unsubscribe=1`
 * (the footer's Unsubscribe link) unsubscribes on load, so it is one click for
 * a person; link scanners that fetch without running scripts change nothing.
 */
export default function DigestPreferences() {
  const params = useSearchParams()
  const token = params.get('t') ?? ''
  const wantsOut = params.get('unsubscribe') === '1'
  const [email, setEmail] = useState('')
  const [status, setStatus] = useState<Status | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const ran = useRef(false)

  const save = async (subscribed: boolean) => {
    setBusy(true)
    setError('')
    try {
      const res = await fetch('/api/digest/preferences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ t: token, subscribed }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Could not save')
      setStatus(data.status)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    if (ran.current) return
    ran.current = true
    if (!token) {
      setError('This link is missing its token. Use the link at the bottom of a digest email.')
      return
    }
    ;(async () => {
      const res = await fetch(`/api/digest/preferences?t=${encodeURIComponent(token)}`)
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data.error || 'Unknown link')
        return
      }
      setEmail(data.email)
      setStatus(data.status)
      if (wantsOut && data.status === 'subscribed') await save(false)
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token])

  const on = status === 'subscribed'

  return (
    <div className="min-h-screen bg-neutral-800 relative">
      <div className="relative z-10">
        <Header />
        <main className="w-full max-w-2xl mx-auto px-4 py-12 sm:py-24">
          <div className="bg-[#3a3a3a] rounded-2xl p-8 sm:p-12 text-center">
            <h1 className="text-white text-3xl sm:text-4xl font-bold font-ubuntu mb-4">Weekly digest</h1>
            <p className="text-white/70 font-ubuntu mb-8">
              The top 10 listings of the week on SaaSRow, plus how your own listings did. One email a week.
            </p>
            {error && <p className="text-red-400 font-ubuntu mb-6">{error}</p>}
            {status && (
              <>
                {email && <p className="text-white/60 font-ubuntu mb-4">{email}</p>}
                <p className={`text-xl font-ubuntu font-bold mb-6 ${on ? 'text-[#4FFFE3]' : 'text-white'}`}>
                  {on
                    ? 'You are subscribed.'
                    : status === 'suppressed'
                      ? 'Paused: our last email to this address bounced.'
                      : 'You are unsubscribed. No more weekly digests.'}
                </p>
                <button
                  type="button"
                  role="switch"
                  aria-checked={on}
                  disabled={busy}
                  onClick={() => save(!on)}
                  className="w-full py-3 rounded-full bg-gradient-to-b from-[#E0FF04] to-[#4FFFE3] text-neutral-800 font-ubuntu font-bold text-lg hover:opacity-90 disabled:opacity-50"
                >
                  {busy ? 'Saving...' : on ? 'Unsubscribe' : 'Subscribe again'}
                </button>
              </>
            )}
          </div>
        </main>
        <Footer />
      </div>
    </div>
  )
}
