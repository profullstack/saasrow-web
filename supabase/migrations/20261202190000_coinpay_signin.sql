-- Sign in with CoinPay (OAuth 2.1): an account is bound to the CoinPay `sub`,
-- never to the CoinPay email (CoinPay does not verify addresses; matching on it
-- would let anyone claim an account by typing its email). One sub, one account.
alter table public.users add column if not exists coinpay_sub text;
create unique index if not exists users_coinpay_sub_key on public.users (coinpay_sub) where coinpay_sub is not null;
