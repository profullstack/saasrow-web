/*
  Adult listings need screenshots for members, but their page URLs and images
  must not be exposed by the public screenshot table or public storage bucket.
  The asset sweep therefore stores them in a private bucket and only issues
  short lived signed URLs after the adult membership check.
*/

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'adult-submission-screenshots',
  'adult-submission-screenshots',
  false,
  10485760,
  ARRAY['image/png', 'image/jpeg', 'image/jpg', 'image/webp']::text[]
)
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

ALTER TABLE software_submissions
  ADD COLUMN IF NOT EXISTS pricing_screenshot_checked_at timestamptz;

-- Existing listings already got their homepage screenshot pass. Only listings
-- created after this migration need the new pricing-page discovery by default.
UPDATE software_submissions
SET pricing_screenshot_checked_at = now()
WHERE status = 'approved'
  AND pricing_screenshot_checked_at IS NULL;

CREATE INDEX IF NOT EXISTS software_submissions_pricing_assets_checked_idx
  ON software_submissions (pricing_screenshot_checked_at NULLS FIRST)
  WHERE status = 'approved';

CREATE OR REPLACE FUNCTION public.screenshot_listing_is_public(listing_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM software_submissions s
    WHERE s.id = listing_id AND s.status = 'approved'
  )
$$;

REVOKE ALL ON FUNCTION public.screenshot_listing_is_public(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.screenshot_listing_is_public(uuid) TO anon, authenticated, service_role;

DROP POLICY IF EXISTS "Anyone can view screenshots" ON public.submission_screenshots;
CREATE POLICY "Public can view approved listing screenshots"
  ON public.submission_screenshots FOR SELECT
  TO anon, authenticated
  USING (public.screenshot_listing_is_public(submission_id));

CREATE INDEX IF NOT EXISTS software_submissions_adult_assets_checked_idx
  ON software_submissions (assets_checked_at NULLS FIRST)
  WHERE status = 'adult';

CREATE OR REPLACE FUNCTION public.listings_needing_assets(
  max_rows integer DEFAULT 5,
  cooldown interval DEFAULT interval '14 days'
)
RETURNS SETOF software_submissions
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT ss.*
  FROM software_submissions ss
  WHERE ss.status = 'approved'
    AND (ss.assets_checked_at IS NULL OR ss.assets_checked_at < now() - cooldown)
    AND (
      ss.logo IS NULL OR ss.logo = ''
      OR ss.image IS NULL OR ss.image = ''
      OR NOT EXISTS (SELECT 1 FROM submission_screenshots s WHERE s.submission_id = ss.id)
      OR ss.pricing_screenshot_checked_at IS NULL
      OR ss.pricing_screenshot_checked_at < now() - cooldown
    )
  ORDER BY ss.assets_checked_at NULLS FIRST, ss.updated_at DESC
  LIMIT greatest(1, least(max_rows, 1000))
$$;

REVOKE ALL ON FUNCTION public.listings_needing_assets(integer, interval) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.listings_needing_assets(integer, interval) TO service_role;
