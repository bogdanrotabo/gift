-- 0014 — group gifts: the database protects itself.
--
-- Group gifts have no accounts, so anyone can create a gift and anyone with
-- an invitation can upload photos. Without limits one person could fill the
-- project's database and take the whole of gift.ceo down with it, including
-- the CEO register. gg-api checks these numbers before every write; the
-- stored size column and the indexes make those checks cheap.

alter table gg_photos add column if not exists size integer generated always as (octet_length(bytes)) stored;

create index if not exists gg_photos_gift        on gg_photos (gift_id);
create index if not exists gg_photos_created     on gg_photos (created_at);
create index if not exists gg_gifts_created      on gg_gifts (created_at);
create index if not exists gg_contributions_created on gg_contributions (created_at);
create index if not exists gg_packs_created      on gg_packs (created_at);
create index if not exists gg_checkouts_gift     on gg_checkouts (gift_id);
