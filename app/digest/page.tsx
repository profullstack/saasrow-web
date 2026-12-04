import type { Metadata } from 'next'
import { Suspense } from 'react'
import DigestPreferences from '@/views/DigestPreferences'

export const metadata: Metadata = {
  title: 'Weekly digest preferences',
  robots: { index: false, follow: false },
}

export default function Page() {
  return (
    <Suspense fallback={null}>
      <DigestPreferences />
    </Suspense>
  )
}
