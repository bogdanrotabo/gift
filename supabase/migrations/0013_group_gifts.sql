-- 0013 — group gifts. Applied to production on 29 November 2026.
--
-- Everything here is new and prefixed gg_. Nothing in the CEO register
-- (companies, ceos, gifts, profiles, founding_*) is read, altered or renamed,
-- so the 10,000 CHF seats, their records and their rights are untouched.
--
-- Access model: there are no accounts. A gift is reached with one of three
-- unguessable tokens (organiser / invite / recipient). Only SHA-256 hashes of
-- them are stored, so a database leak hands nobody a working link, and
-- revoking a link is setting its hash to null or to a new value.
--
-- Every table has RLS enabled and NO policy: the browser can read nothing
-- through PostgREST. The only door is the gg-api edge function, which
-- connects with the service connection string and checks a token first.

create table if not exists gg_gifts (
  id              uuid primary key default gen_random_uuid(),
  recipient_name  text not null check (char_length(recipient_name) between 1 and 80),
  organizer_name  text check (organizer_name is null or char_length(organizer_name) <= 80),
  occasion        text not null default 'retirement',
  event_date      date,
  invite_lang     text not null default 'en' check (invite_lang ~ '^[a-z]{2}$'),
  question        text not null check (char_length(question) between 1 and 200),
  cover           text not null default 'album',
  reveal_title    text check (reveal_title is null or char_length(reveal_title) <= 120),
  reveal_text     text check (reveal_text is null or char_length(reveal_text) <= 600),
  reveal_photo    uuid,
  tier            text not null default 'free' check (tier in ('free', 'reveal')),
  tier_source     text check (tier_source in ('payment', 'pack')),
  organizer_hash  text not null unique,
  invite_hash     text unique,
  recipient_hash  text unique,
  -- The invite and recipient tokens are derived from the organiser token and
  -- these counters (HMAC), so the organiser can always be shown both links
  -- again while the database still holds nothing that opens anything.
  invite_nonce    integer not null default 1,
  recipient_nonce integer not null default 1,
  created_at      timestamptz not null default now()
);

create table if not exists gg_photos (
  id         uuid primary key default gen_random_uuid(),
  gift_id    uuid not null references gg_gifts(id) on delete cascade,
  mime       text not null check (mime in ('image/jpeg', 'image/webp', 'image/png')),
  bytes      bytea not null,
  created_at timestamptz not null default now()
);

create table if not exists gg_contributions (
  id          uuid primary key default gen_random_uuid(),
  gift_id     uuid not null references gg_gifts(id) on delete cascade,
  author_name text not null check (char_length(author_name) between 1 and 60),
  -- Stored exactly as the colleague wrote it. Never translated, never edited.
  message     text not null check (char_length(message) between 1 and 1500),
  lang        text,
  photo_id    uuid references gg_photos(id) on delete set null,
  position    integer not null default 0,
  delete_hash text not null unique,
  created_at  timestamptz not null default now()
);
create index if not exists gg_contributions_gift on gg_contributions (gift_id, position, created_at);

create table if not exists gg_packs (
  id            uuid primary key default gen_random_uuid(),
  token_hash    text not null unique,
  company       text check (company is null or char_length(company) <= 120),
  active        boolean not null default false,
  credits_total integer not null default 10 check (credits_total > 0),
  credits_used  integer not null default 0,
  created_at    timestamptz not null default now(),
  -- The invariant the whole pack rests on. Even a bug elsewhere cannot spend
  -- an eleventh credit: the row refuses to hold it.
  constraint gg_packs_credits check (credits_used >= 0 and credits_used <= credits_total)
);

create table if not exists gg_pack_uses (
  pack_id uuid not null references gg_packs(id) on delete cascade,
  gift_id uuid not null unique references gg_gifts(id) on delete cascade,
  used_at timestamptz not null default now(),
  primary key (pack_id, gift_id)
);

create table if not exists gg_checkouts (
  -- id is the client_reference_id handed to Stripe. session_id is only known
  -- once a Payment Link has been paid, so it is filled by the webhook.
  id         uuid primary key default gen_random_uuid(),
  session_id text unique,
  kind       text not null check (kind in ('reveal', 'pack')),
  gift_id    uuid references gg_gifts(id) on delete set null,
  pack_id    uuid references gg_packs(id) on delete set null,
  amount     integer not null,
  currency   text not null default 'chf',
  status     text not null default 'open' check (status in ('open', 'paid')),
  created_at timestamptz not null default now(),
  paid_at    timestamptz
);

-- One row per payment that was honoured. event_id stops a re-delivered
-- webhook; session_id stops two different events about the same Checkout
-- (completed + async_payment_succeeded) from granting twice.
create table if not exists gg_payments (
  event_id   text primary key,
  session_id text not null unique,
  kind       text not null,
  gift_id    uuid,
  pack_id    uuid,
  amount     integer not null,
  currency   text not null,
  granted    boolean not null,
  note       text,
  created_at timestamptz not null default now()
);

alter table gg_gifts         enable row level security;
alter table gg_photos        enable row level security;
alter table gg_contributions enable row level security;
alter table gg_packs         enable row level security;
alter table gg_pack_uses     enable row level security;
alter table gg_checkouts     enable row level security;
alter table gg_payments      enable row level security;

-- Called by the webhook, after the signature has been verified.
-- Idempotent: the second call for the same event or the same session returns
-- granted=false, reason=duplicate, and changes nothing.
create or replace function gg_apply_payment(p_event text, p_reference uuid, p_session text, p_amount integer, p_currency text)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  c gg_checkouts%rowtype;
  n integer;
  did boolean := false;
  why text := null;
begin
  select * into c from gg_checkouts where id = p_reference for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'unknown_session');
  end if;
  -- One checkout, one session: a second, different session naming the same
  -- reference (the same link paid twice) is never granted again.
  if c.session_id is not null and c.session_id <> p_session then
    insert into gg_payments (event_id, session_id, kind, gift_id, pack_id, amount, currency, granted, note)
    values (p_event, p_session, c.kind, c.gift_id, c.pack_id, coalesce(p_amount, 0), lower(coalesce(p_currency, '')), false, 'second_session_same_reference')
    on conflict do nothing;
    return jsonb_build_object('ok', true, 'granted', false, 'reason', 'duplicate');
  end if;
  if p_amount is distinct from c.amount or lower(p_currency) is distinct from c.currency then
    return jsonb_build_object('ok', false, 'reason', 'amount_mismatch');
  end if;

  insert into gg_payments (event_id, session_id, kind, gift_id, pack_id, amount, currency, granted)
  values (p_event, p_session, c.kind, c.gift_id, c.pack_id, p_amount, lower(p_currency), false)
  on conflict do nothing;
  get diagnostics n = row_count;
  if n = 0 then
    return jsonb_build_object('ok', true, 'granted', false, 'reason', 'duplicate');
  end if;

  if c.kind = 'reveal' then
    update gg_gifts set tier = 'reveal', tier_source = 'payment' where id = c.gift_id and tier = 'free';
    get diagnostics n = row_count;
    did := n = 1;
    if not did then why := 'already_premium_or_gone'; end if;
  else
    update gg_packs set active = true where id = c.pack_id and not active;
    get diagnostics n = row_count;
    did := n = 1;
    if not did then why := 'pack_already_active_or_gone'; end if;
  end if;

  update gg_payments set granted = did, note = why where event_id = p_event;
  update gg_checkouts set status = 'paid', paid_at = now(), session_id = p_session where id = c.id;
  return jsonb_build_object('ok', true, 'granted', did, 'reason', why, 'kind', c.kind);
end;
$$;

-- Spend one company credit on one gift. One statement decides: the UPDATE
-- only matches while credits_used < credits_total, and Postgres serialises
-- concurrent UPDATEs of the same row, so the last credit can be taken once.
create or replace function gg_consume_credit(p_pack_hash text, p_gift uuid)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  g gg_gifts%rowtype;
  pid uuid;
begin
  select * into g from gg_gifts where id = p_gift for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'unknown_gift');
  end if;
  if g.tier = 'reveal' then
    return jsonb_build_object('ok', false, 'reason', 'already_premium');
  end if;

  update gg_packs set credits_used = credits_used + 1
   where token_hash = p_pack_hash and active and credits_used < credits_total
  returning id into pid;
  if pid is null then
    if exists (select 1 from gg_packs where token_hash = p_pack_hash and active) then
      return jsonb_build_object('ok', false, 'reason', 'no_credits');
    end if;
    return jsonb_build_object('ok', false, 'reason', 'unknown_pack');
  end if;

  insert into gg_pack_uses (pack_id, gift_id) values (pid, p_gift);
  update gg_gifts set tier = 'reveal', tier_source = 'pack' where id = p_gift;
  return jsonb_build_object('ok', true);
end;
$$;

-- Supabase only: keep the API roles away from the functions as well. Wrapped
-- so the same file runs on a plain Postgres (the local preview and the tests).
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on function gg_apply_payment(text, uuid, text, integer, text) from public, anon, authenticated;
    -- RLS with no policy already returns nothing; this removes the grants too,
    -- so the tables are not even visible through the public API.
    revoke all on gg_gifts, gg_photos, gg_contributions, gg_packs, gg_pack_uses, gg_checkouts, gg_payments from anon, authenticated;
    revoke all on function gg_consume_credit(text, uuid) from public, anon, authenticated;
    -- stripe-webhook calls gg_apply_payment through PostgREST as service_role.
    grant execute on function gg_apply_payment(text, uuid, text, integer, text) to service_role;
  end if;
end;
$$;
