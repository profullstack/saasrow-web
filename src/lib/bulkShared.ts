// Bulk submit constants shared by the page (client-safe) and src/lib/bulk.ts.

/** The only categories the model may pick. Adult is set from the scan, never by the model. */
export const BULK_CATEGORIES = [
  'Software',
  'Security',
  'Productivity',
  'Development',
  'Design',
  'Marketing',
  'Analytics',
  'Communication',
] as const

/** Daily allowances. Anonymous callers are counted per IP, everyone else per account; admins have none. */
export const BULK_LIMITS = {
  anonymousPerIpPerDay: 50,
  memberPerDay: 1000,
  maxPerSubmit: 1000,
} as const

/** IndexNow key; the same value is served at /<key>.txt from public/. */
export const INDEXNOW_KEY = 'b09d146811aeca22a098ad783531e8a6' // gitleaks:allow (public by design: IndexNow reads it from /<key>.txt)
