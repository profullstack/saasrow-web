-- Optional badge location per listing (Anthony 2026-12-29: "add an optional
-- override url for badge location").
--
-- Free listings must carry the SaaSRow badge; the checker used to look only at
-- the listing URL and its site root. Some makers keep every directory badge on
-- one page ("Featured on"). badge_url is that page: the checker fetches it
-- first, then the homepage as before.
--
-- The app (src/lib/badgeUrl.ts) only accepts a page on the listing's own
-- registrable domain and the checker re-validates it at check time, so a stale
-- or hand-written value pointing elsewhere is ignored. Writes go through the
-- service role (API / manage page). anon and authenticated cannot write it:
-- RLS is on and the table has no INSERT/UPDATE policy for them (the only
-- policy is "Anyone can view approved submissions", SELECT). They get column
-- SELECT on it, matching the 20261228060000 column-grant lockdown.

alter table public.software_submissions
  add column if not exists badge_url text;

alter table public.software_submissions
  drop constraint if exists software_submissions_badge_url_check;
alter table public.software_submissions
  add constraint software_submissions_badge_url_check
  check (badge_url is null or (length(badge_url) <= 2048 and badge_url ~* '^https?://[^/@\s]+(/|$)'));

-- Not secret (it is a public page on their own site): readable like the rest.
grant select (badge_url) on public.software_submissions to anon, authenticated;

-- The checker needs the override with each due row. The return type changes,
-- so the function is dropped and recreated (same body otherwise, see
-- 20261217160000_unverified_submissions.sql).
drop function if exists public.badge_checks_due(integer);
create function public.badge_checks_due(batch integer default 8)
returns table (id uuid, url text, status text, badge_verified_at timestamptz, badge_url text)
language sql stable security definer set search_path = public as $$
  select s.id, s.url, s.status, s.badge_verified_at, s.badge_url
  from software_submissions s
  where s.status in ('unverified', 'pending', 'approved', 'adult', 'badge_required')
    and coalesce(s.tier, 'free') not in ('featured', 'premium')
    and not s.badge_exempt
    and (
      s.badge_checked_at is null
      or s.badge_checked_at < now() - case
        when s.badge_verified_at is not null then interval '24 hours'
        when s.status in ('unverified', 'badge_required') and s.badge_email_at < now() - interval '30 days' then interval '7 days'
        else interval '12 hours'
      end
    )
  order by s.badge_checked_at nulls first, s.created_at
  limit greatest(1, least(batch, 50));
$$;
revoke all on function public.badge_checks_due(integer) from public, anon, authenticated;
grant execute on function public.badge_checks_due(integer) to service_role;

notify pgrst, 'reload schema';
