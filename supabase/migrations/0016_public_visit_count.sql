-- gift.ceo — one public number: how many page views the site has recorded.
--
-- page_views stays locked (RLS on, no policy; see 0007). This function hands
-- out the count and nothing else: no path, no country, no referrer, no row.
-- It is SECURITY DEFINER so it can read past the lock, which is exactly why
-- it is revoked from everyone first and granted back only to execute.
create or replace function public.public_visit_count()
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select count(*) from public.page_views;
$$;

revoke all on function public.public_visit_count() from public, anon, authenticated;
grant execute on function public.public_visit_count() to anon, authenticated;
