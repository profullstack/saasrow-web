-- Listing management tokens were readable by anyone holding the public anon key:
-- GET /rest/v1/software_submissions?select=management_token returned every approved
-- listing's token, and the public /software/{id} page shipped it in its RSC payload.
-- The token alone opens /manage/{token} and authenticates the write API
-- (X-Management-Token), so it is a credential.
--
-- Fix: anon and authenticated lose table-wide SELECT and get every column back
-- except the secret ones. Server code that needs the token uses the service role.
--
-- NOTE for future migrations: a column added to software_submissions is NOT
-- readable by anon/authenticated until it is granted here-style:
--   grant select (new_col) on public.software_submissions to anon, authenticated;
do $$
declare cols text;
begin
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into cols
  from information_schema.columns
  where table_schema = 'public' and table_name = 'software_submissions'
    and column_name not in ('management_token', 'stripe_payment_id', 'payment_id');

  execute 'revoke select on public.software_submissions from anon, authenticated';
  execute format('grant select (%s) on public.software_submissions to anon, authenticated', cols);
end $$;

-- Every token issued so far was exposed (a full anon dump of approved listings was
-- seen on 2026-12-23), so issue new ones. Old /manage links stop working; owners get
-- current links from sign-in, badge reminders and the weekly digest.
update public.software_submissions
set management_token = gen_random_uuid()::text
where management_token is not null;

notify pgrst, 'reload schema';
