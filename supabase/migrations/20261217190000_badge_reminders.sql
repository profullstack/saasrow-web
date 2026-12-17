/*
  # Badge reminders

  The owner of a free listing that is waiting for its badge ('unverified' or
  'badge_required') is told once by badge-emails. This reminds them until the
  badge is found, the listing is paid or waived, or they unsubscribe:

    day 1, day 7, then the wait doubles: 14 days, 28, 56, 112, ...

  One email per owner, however many listings they have. The edge function
  `badge-reminders` sends; pg_cron calls it every ten minutes.

  Never mailed: anyone who unsubscribed from these, from the weekly digest or
  from the newsletter, and any address that bounced or complained.

  `badge_reminders` is one row per owner (schedule + unsubscribe token),
  `badge_reminder_sends` one row per email sent (for the bounce sweep).
*/

CREATE TABLE IF NOT EXISTS public.badge_reminders (
  email         text PRIMARY KEY CHECK (email = lower(email)),
  token         text NOT NULL UNIQUE DEFAULT encode(gen_random_bytes(24), 'hex'),
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'unsubscribed', 'suppressed')),
  status_reason text,
  status_at     timestamptz,
  sent_count    integer NOT NULL DEFAULT 0,
  last_sent_at  timestamptz,
  next_at       timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.badge_reminder_sends (
  id         bigserial PRIMARY KEY,
  email      text NOT NULL REFERENCES public.badge_reminders(email) ON DELETE CASCADE,
  step       integer NOT NULL,
  listings   integer NOT NULL,
  resend_id  text,
  error      text,
  last_event text,
  checked_at timestamptz,
  sent_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS badge_reminder_sends_unchecked_idx
  ON public.badge_reminder_sends (sent_at) WHERE checked_at IS NULL AND resend_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS badge_reminder_sends_email_idx ON public.badge_reminder_sends (email);

ALTER TABLE public.badge_reminders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.badge_reminder_sends ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.badge_reminders, public.badge_reminder_sends FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.badge_reminders, public.badge_reminder_sends TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.badge_reminder_sends_id_seq TO service_role;

-- The wait after the nth reminder: 6 days (day 1 -> day 7), then 14, 28, 56...
CREATE OR REPLACE FUNCTION public.badge_reminder_wait(p_sent integer)
RETURNS interval
LANGUAGE sql IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_sent <= 0 THEN interval '1 day'
    WHEN p_sent = 1 THEN interval '6 days'
    ELSE interval '14 days' * (2 ^ least(p_sent - 2, 8))
  END
$$;

-- Every owner with a listing waiting for its badge, and where they stand.
-- `step` is how many reminders this round has had. A round starts over when
-- everything the owner is waiting on was submitted after the last reminder.
CREATE OR REPLACE FUNCTION public.badge_reminder_queue()
RETURNS TABLE (email text, listings integer, step integer, last_sent_at timestamptz, due_at timestamptz, state text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  WITH owed AS (
    SELECT lower(trim(c.email)) AS email, count(*)::int AS listings, min(s.badge_email_at) AS told_at
    FROM software_submissions s
    JOIN submission_contacts c ON c.submission_id = s.id
    WHERE s.status IN ('unverified', 'badge_required')
      AND coalesce(s.tier, 'free') NOT IN ('featured', 'premium')
      AND NOT s.badge_exempt
      AND s.badge_verified_at IS NULL
      AND s.badge_email_state IN ('submitted', 'required')
      AND s.badge_email_at IS NOT NULL
    GROUP BY 1
  )
  SELECT o.email, o.listings,
    CASE WHEN f.fresh THEN 0 ELSE r.sent_count END,
    r.last_sent_at,
    CASE WHEN f.fresh THEN o.told_at + badge_reminder_wait(0) ELSE r.next_at END,
    CASE
      WHEN split_part(o.email, '@', 2) IN ('profullstack.com', 'saasrow.com') THEN 'ours'
      WHEN r.status = 'suppressed' OR d.status = 'suppressed' THEN 'suppressed'
      WHEN r.status = 'unsubscribed' THEN 'unsubscribed'
      -- Someone who asked for these again after leaving the digest gets them.
      WHEN r.status_reason = 'resubscribed' THEN 'active'
      WHEN d.status = 'unsubscribed'
        OR EXISTS (SELECT 1 FROM newsletter_subscriptions n WHERE lower(trim(n.email)) = o.email AND NOT n.is_active)
        THEN 'unsubscribed'
      ELSE 'active'
    END
  FROM owed o
  LEFT JOIN badge_reminders r ON r.email = o.email
  LEFT JOIN digest_subscribers d ON d.email = o.email
  CROSS JOIN LATERAL (
    SELECT r.email IS NULL OR r.next_at IS NULL OR coalesce(o.told_at > r.last_sent_at, false) AS fresh
  ) f
$$;

-- Take the next owners who are due. The schedule moves on here, before the
-- email goes out, so a crash or a second caller sends nothing twice.
CREATE OR REPLACE FUNCTION public.badge_reminders_claim(p_limit integer DEFAULT 40)
RETURNS TABLE (email text, token text, step integer, listings jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
#variable_conflict use_column
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('badge_reminders_claim'));
  RETURN QUERY
  WITH due AS (
    SELECT q.email, q.step + 1 AS step
    FROM badge_reminder_queue() q
    WHERE q.state = 'active' AND q.due_at <= now()
    ORDER BY q.due_at, q.email
    LIMIT greatest(1, least(p_limit, 100))
  ), claimed AS (
    INSERT INTO badge_reminders AS r (email, sent_count, last_sent_at, next_at)
    SELECT due.email, due.step, now(), now() + badge_reminder_wait(due.step) FROM due
    ON CONFLICT ON CONSTRAINT badge_reminders_pkey DO UPDATE
      SET sent_count = excluded.sent_count, last_sent_at = excluded.last_sent_at, next_at = excluded.next_at
    RETURNING r.email, r.token, r.sent_count
  )
  SELECT k.email, k.token, k.sent_count, (
    SELECT jsonb_agg(jsonb_build_object(
      'id', s.id, 'title', s.title, 'url', s.url, 'status', s.status,
      'management_token', s.management_token, 'badge_checked_at', s.badge_checked_at
    ) ORDER BY s.created_at DESC)
    FROM submission_contacts c
    JOIN software_submissions s ON s.id = c.submission_id
    WHERE lower(trim(c.email)) = k.email
      AND s.status IN ('unverified', 'badge_required')
      AND coalesce(s.tier, 'free') NOT IN ('featured', 'premium')
      AND NOT s.badge_exempt
      AND s.badge_verified_at IS NULL
  )
  FROM claimed k;
END $$;

-- What the admin page shows. One jsonb value, so no row cap cuts it short.
CREATE OR REPLACE FUNCTION public.badge_reminder_overview()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'owners', coalesce(jsonb_agg(jsonb_build_object(
      'email', q.email, 'state', q.state, 'step', q.step, 'last_sent_at', q.last_sent_at, 'due_at', q.due_at
    )), '[]'::jsonb),
    'sent_7d', (SELECT count(*) FROM badge_reminder_sends WHERE error IS NULL AND sent_at > now() - interval '7 days')
  )
  FROM badge_reminder_queue() q
$$;

REVOKE ALL ON FUNCTION public.badge_reminder_queue() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.badge_reminders_claim(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.badge_reminder_overview() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.badge_reminder_queue() TO service_role;
GRANT EXECUTE ON FUNCTION public.badge_reminders_claim(integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.badge_reminder_overview() TO service_role;

-- Scheduled per deployment, because the URL is the project's own:
--
--   SELECT cron.schedule('badge-reminders', '*/10 * * * *', $job$
--     SELECT net.http_post(
--       url := '<SUPABASE_URL>/functions/v1/badge-reminders',
--       headers := '{"Content-Type": "application/json"}'::jsonb,
--       body := '{}'::jsonb,
--       timeout_milliseconds := 140000
--     )
--   $job$);

NOTIFY pgrst, 'reload schema';
