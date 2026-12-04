/**
 * Rebase a Supabase storage URL onto the public Supabase URL.
 *
 * Mirrors `publicStorageUrl` in supabase/functions/_shared/listingAssets.ts.
 * Self-hosted edge functions sign storage URLs with the Docker-internal
 * gateway (`http://api-gw:8000`), which no browser can reach; rows written
 * that way before 2026-12-04 are served with the public host instead.
 * Non-storage URLs pass through unchanged.
 */
export function publicStorageUrl(url: string, publicBase: string | null | undefined): string {
  if (!publicBase || typeof url !== 'string') return url
  const at = url.indexOf('/storage/v1/')
  if (at < 0) return url
  return publicBase.replace(/\/+$/, '') + url.slice(at)
}
