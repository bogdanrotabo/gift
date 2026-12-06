-- Taking over a company's seat costs the seat price (owner's call, 2026-12-06:
-- "the CEO seat is taken with 10,000 francs donated").
--
-- Until now claim-seat swapped the current CEO the moment anyone on the
-- company's domain asked. A takeover is now an intent (ceo_takeovers) that
-- claim-seat records and sends to the same Stripe Payment Link as a new seat;
-- the swap happens only in apply_ceo_takeover(), which the Stripe webhook calls
-- once the full seat price has been paid.

create table if not exists public.ceo_takeovers (
  id                uuid primary key,
  company_id        uuid not null references public.companies(id) on delete cascade,
  user_id           uuid not null,
  display_name      text not null,
  linkedin_url      text,
  created_at        timestamptz not null default now(),
  paid_at           timestamptz,
  stripe_session_id text
);

create index if not exists ceo_takeovers_company_idx on public.ceo_takeovers (company_id);
create index if not exists ceo_takeovers_user_idx    on public.ceo_takeovers (user_id);

-- Server only: no client role reads or writes intents.
alter table public.ceo_takeovers enable row level security;
revoke all on public.ceo_takeovers from anon, authenticated;

-- The insert trigger checked the caller's own domain (current_hd(), from
-- auth.uid()). The webhook runs as service_role, which has no auth.uid(), so a
-- paid takeover could never be written. For service_role only, the domain is
-- read from the profile of the person being made CEO; the rule itself (that
-- person must belong to the company's domain) is unchanged.
create or replace function public.ceos_before_insert()
returns trigger
language plpgsql
security definer
set search_path to public
as $$
declare
  caller_hd      text := public.current_hd();
  company_domain text;
begin
  if caller_hd is null and auth.role() = 'service_role' then
    select hd into caller_hd from public.profiles where user_id = new.user_id;
  end if;

  select domain into company_domain from public.companies where id = new.company_id;
  if company_domain is null then raise exception 'Unknown company.'; end if;
  if caller_hd is null or caller_hd <> company_domain then
    raise exception 'You can only sign for the company your Google Workspace account belongs to.';
  end if;

  new.started_at := now();
  new.ended_at   := null;
  return new;
end;
$$;

-- Applies a paid takeover once. Returns 'applied', 'already' (this intent was
-- applied before: a repeated Stripe delivery), 'already_ceo', or 'none' (the
-- id is not a takeover intent -- the caller then treats it as a company id).
create or replace function public.apply_ceo_takeover(p_id uuid, p_session text)
returns text
language plpgsql
security definer
set search_path to public
as $$
declare
  t public.ceo_takeovers%rowtype;
begin
  select * into t from public.ceo_takeovers where id = p_id for update;
  if not found then return 'none'; end if;
  if t.paid_at is not null then return 'already'; end if;

  if exists (select 1 from public.ceos
              where company_id = t.company_id and user_id = t.user_id and is_current) then
    update public.ceo_takeovers set paid_at = now(), stripe_session_id = p_session where id = p_id;
    return 'already_ceo';
  end if;

  update public.ceos set is_current = false, ended_at = now()
   where company_id = t.company_id and is_current;

  insert into public.ceos (id, user_id, company_id, display_name, linkedin_url,
                           is_current, ceo_declared_at, terms_accepted_at)
  values (gen_random_uuid(), t.user_id, t.company_id, t.display_name, t.linkedin_url,
          true, t.created_at, t.created_at);

  update public.ceo_takeovers set paid_at = now(), stripe_session_id = p_session where id = p_id;
  return 'applied';
end;
$$;

revoke all on function public.apply_ceo_takeover(uuid, text) from public, anon, authenticated;
grant execute on function public.apply_ceo_takeover(uuid, text) to service_role;
