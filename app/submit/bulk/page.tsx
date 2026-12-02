import type { Metadata } from 'next'
import BulkSubmit from '@/views/BulkSubmit'

export const metadata: Metadata = {
  title: 'Bulk Submit',
  description:
    'Paste a list of domains and each one is checked, scanned, described, screenshotted and listed on SaaSRow on its own. No forms, no waiting for review.',
  alternates: { canonical: '/submit/bulk' },
}

export default function Page() {
  return <BulkSubmit />
}
