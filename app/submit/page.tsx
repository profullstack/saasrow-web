import type { Metadata } from 'next'
import Submit from '@/views/Submit'
import GuidedSubmit from '@/views/GuidedSubmit'

export const metadata: Metadata = {
  title: 'Submit Software',
  description:
    'Submit your software for free to the SaaSRow directory: paste your URL, we check it, take a screenshot and write the listing, you review it and it goes live.',
}

export default function Page() {
  // The guided flow is server rendered and handed to the (client) submit view.
  return <Submit guided={<GuidedSubmit />} />
}
