/*
  # Bulk submit (@profullstack/bulk-submit)

  Anyone can paste a list of domains at /submit/bulk (or POST it to
  /api/submit/bulk, or call the MCP tool submit_domains). Each domain is
  validated, scanned, described and screenshotted by the package's worker,
  which runs inside the Next app, and published with no human review.

  ## Listings

  A bulk listing is an ordinary row in software_submissions, inserted as
  status 'approved', tier 'free', badge_exempt = true (the site is somebody
  else's and cannot carry our badge, so it is treated like a staff import),
  with no user_id and no submission_contacts row (the submitter is not the
  owner). These two columns say where it came from:

    - source         'bulk' for these; null for everything before
    - bulk_batch_id  the batch it arrived in (bulk_submit_items.batch_id)

  ## The queue

  The package keeps its own queue in two tables, bulk_submit_batches and
  bulk_submit_items, which it creates on first use. They live in their own
  schema, owned by a login role the app connects as directly
  (BULK_DATABASE_URL), so PostgREST never exposes them and the role can touch
  nothing else. The role's password is set by hand on the box:

    ALTER ROLE saasrow_bulk PASSWORD '...';

  and the URL goes in the logicsrc vault saasrow-web--prod as BULK_DATABASE_URL.
*/

ALTER TABLE software_submissions
  ADD COLUMN IF NOT EXISTS source text,
  ADD COLUMN IF NOT EXISTS bulk_batch_id text;

CREATE INDEX IF NOT EXISTS idx_submissions_source
  ON software_submissions (source, created_at DESC)
  WHERE source IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'saasrow_bulk') THEN
    CREATE ROLE saasrow_bulk LOGIN NOINHERIT;
  END IF;
END $$;

CREATE SCHEMA IF NOT EXISTS bulk_submit AUTHORIZATION saasrow_bulk;
REVOKE ALL ON SCHEMA bulk_submit FROM PUBLIC;
ALTER ROLE saasrow_bulk SET search_path = bulk_submit;

NOTIFY pgrst, 'reload schema';
