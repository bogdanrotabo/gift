# gift.ceo — group gifts

**Live since 29 November 2026**, with real payments. The home page is now the
group-gift product; the CEO register moved to `register.html`, and its
10,000 CHF seats, Payment Link, records and rights are unchanged (the two
active seats were checked before and after).

What went live, and where:

| | |
|---|---|
| Database | migration `0013_group_gifts` on Supabase `gcfurwexhxqxuveojoih` — new `gg_*` tables only, RLS on, no public grants |
| API | edge function `gg-api` (JWT off; every route checks its own token) at `https://api.gift.ceo/functions/v1/gg-api` |
| Payments | two Stripe Payment Links on the rotabo.app account (live, Managed Payments, tax code `txcd_10103001`, prices tax-inclusive, invoice on): The Reveal 29 CHF `https://buy.stripe.com/6oUcMY6sS9R31ee3G40co0x`, Company Pack 199 CHF `https://buy.stripe.com/aFa6oAaJ8e7j4qq2C00co0y` |
| Confirmation | the existing `stripe-webhook` (same endpoint, same signing secret) gained a branch for sessions carrying `metadata.gg_kind`; it calls `gg_apply_payment`, which checks the CHF amount (also through Adaptive Pricing) and grants once per event and per checkout |

No Stripe secret key exists anywhere in this product: the links are public by
design and the webhook was already signed. To stop selling, deactivate the two
Payment Links in Stripe; the pages then show Stripe's inactive message.

The idea: a team's "Gift CEO" asks everyone one question about a colleague who
is retiring, and hands over one album. The demo story is Markus, 25 years a
mechanic in a Swiss workshop. He is fictional, and the pages say so.

## Run it

```bash
cd tools && npm install
node preview-server.mjs          # http://localhost:4190
```

That serves the static site, the real API (`supabase/functions/gg-api/core.js`)
on a real Postgres running in WebAssembly (PGlite, with the real migration
`0013`), and a **simulated** Stripe that signs its webhooks like the real one.
With `GG_STRIPE_SECRET_KEY=sk_test_…` and `GG_STRIPE_WEBHOOK_SECRET` in the
environment it uses Stripe's real test mode instead. A live key is refused
unless `GG_ALLOW_LIVE=1`.

## What is where

| | |
|---|---|
| `index.html` | the new landing page (the old one is now `register.html`, unchanged in content) |
| `create.html` → `organize.html#o_…` | the organiser: create, invite, order, cover, reveal, pay, hand over |
| `contribute.html#i_…` | a colleague adds a memory and a photo, no account |
| `reveal.html#r_…` | the recipient: page-turning album (paid) or plain list (free) |
| `album.html` | the album as A5 pages → "Save as PDF"; `?demo=1` is the sample; `?card=1` the printable QR card |
| `demo.html` | the sample gift, browsable |
| `pack.html` | Company Pack: buy, get the code, see credits |
| `assets/gg.js` `gg.css` `album.js` `film.js` | runtime for the new pages (38 languages, picker, API client, QR, player) |
| `locales/gg/*.json` | one file per language, 38 of them |
| `supabase/migrations/0013_group_gifts.sql` | new `gg_*` tables and two functions; touches nothing existing |
| `supabase/functions/gg-api/` | `core.js` (runs in Deno and Node) + `index.ts` (Supabase adapter) |
| `media/` | photographs (sources, AVIF/WebP/JPEG), film, subtitles, manifests, proof |
| `tools/` | build scripts and tests; never served |

## Rebuild / verify

```bash
cd tools
node build-images.mjs      # media/src → media/img + manifest
node build-fonts.mjs       # assets/gg-fonts.css
node build-pages.mjs       # <head> blocks (hreflang ×38) + print CSS
node build-languages.mjs   # /<code>/ copies of the public pages + sitemap.xml (after build-pages)
node build-video.mjs       # 4 × MP4 + posters (about 8 minutes)
node build-subs.mjs        # 38 × WebVTT
node build-manifest.mjs    # media/manifest.json
node --test --test-concurrency=1 tests/
```

## How access works

No accounts. A gift has three unguessable tokens — organiser, invitation,
recipient — and the database stores only their SHA-256. They live in the URL
fragment (never sent to a server, a log or a Referer) and travel to the API in
the `Authorization` header. The invitation and recipient tokens are HMACs of
the organiser token, so "replace link" kills the old one instantly and nothing
in the database can open anything. Photos are served only to a valid token,
`private, no-store`, and shown from blob URLs. Private pages are `noindex`,
send no Referer, and share one generic social card: no name, message or photo
can appear in a link preview.

## Security and abuse limits (29 November 2026 audit)

- No accounts, so the database protects itself (`CAPS` in `core.js`,
  migration `0014`): 60 new gifts and 600 memories per hour across the site,
  30 unpaid pack rows per hour, 80 photos and 40 MB per album, 250 MB for all
  group-gift photos together, 1.5 MB per photo. Over a cap the API answers
  429 `busy` (or 409 `gift_full`), translated in all 38 languages.
- Pages carry a Content-Security-Policy meta tag (only this site and
  `api.gift.ceo`), refuse to render inside a foreign frame, and every piece of
  user text is escaped (tested with hostile markup in `tests/e2e.test.mjs`).
- Probed in production: all `gg_*` tables and both functions answer 401 to the
  public key; forged, swapped or missing tokens get 404; SVG/script uploads,
  oversized bodies, malformed ids and unsigned webhooks are refused.
- Supabase's advisor still lists pre-existing items outside group gifts:
  `alerta_plata` callable by anon (by design: returns only a seat activated in
  the last 30 minutes), `pg_net` in `public`, leaked-password protection off
  (no passwords are used: sign-in is Google only).

## Still open

- The translations are machine translations (each locale says so in
  `meta.review`); none has been reviewed by a native speaker.
- Photos are stored in Postgres (`gg_photos.bytes`, at most ~2 MB each after
  in-browser resizing). Fine at launch scale; move to Storage if albums grow.
- Paying the same Payment Link twice for one gift is charged twice by Stripe
  but granted once; the second payment is recorded in `gg_payments` with note
  `second_session_same_reference` so it can be refunded.
- The new pages send no page-view beacon to `track` and load no Google
  Analytics, so the operator dashboard does not count them yet.
