-- Enable the adult screenshot sweep only after the edge functions that store
-- adult screenshots in private storage have been deployed.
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
  WHERE ss.status IN ('approved', 'adult')
    AND (ss.assets_checked_at IS NULL OR ss.assets_checked_at < now() - CASE
      WHEN ss.status = 'adult' THEN interval '1 day'
      ELSE cooldown
    END)
    AND (
      (ss.status = 'approved' AND (
        ss.logo IS NULL OR ss.logo = ''
        OR ss.image IS NULL OR ss.image = ''
        OR NOT EXISTS (SELECT 1 FROM submission_screenshots s WHERE s.submission_id = ss.id)
        OR ss.pricing_screenshot_checked_at IS NULL
        OR ss.pricing_screenshot_checked_at < now() - cooldown
      ))
      OR (ss.status = 'adult' AND NOT EXISTS (
        SELECT 1 FROM submission_screenshots s WHERE s.submission_id = ss.id
      ))
    )
  ORDER BY (ss.status = 'adult') DESC, ss.assets_checked_at NULLS FIRST, ss.updated_at DESC
  LIMIT greatest(1, least(max_rows, 1000))
$$;

REVOKE ALL ON FUNCTION public.listings_needing_assets(integer, interval) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.listings_needing_assets(integer, interval) TO service_role;
