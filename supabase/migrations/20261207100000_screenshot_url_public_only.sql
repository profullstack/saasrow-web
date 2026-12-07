/*
  # Screenshot links must be public https URLs

  Self-hosted edge functions once stored screenshot links with the
  Docker-internal gateway host (http://api-gw:8000/...), which no browser can
  open (2,017 rows, repaired on 2026-12-04). The writers now rebase every link
  onto the public storage host and refuse to store an internal one. This
  constraint is the last line: a link with an internal host, a port, or plain
  http cannot be saved at all, whatever code wrote it.

  The empty string stays allowed: adult listings keep their screenshots in a
  private bucket and have no public link.
*/

ALTER TABLE submission_screenshots
  DROP CONSTRAINT IF EXISTS submission_screenshots_public_url;

ALTER TABLE submission_screenshots
  ADD CONSTRAINT submission_screenshots_public_url
  CHECK (screenshot_url = '' OR screenshot_url ~ '^https://[a-z0-9-]+(\.[a-z0-9-]+)+/');

NOTIFY pgrst, 'reload schema';
