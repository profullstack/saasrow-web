import type { Metadata } from 'next'
import BulkSubmit from '@/views/BulkSubmit'

export const metadata: Metadata = {
  title: 'Bulk Submit',
  description:
    'Paste a list of domains and each one is checked, scanned, described, and screenshotted on its own, then listed on SaaSRow once it carries the SaaSRow badge.',
  alternates: { canonical: '/submit/bulk' },
}

export default function Page() {
  return <BulkSubmit />
}
