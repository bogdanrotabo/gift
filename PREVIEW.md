# gift.ceo — group gifts (preview branch)

Branch `preview/group-gifts`. **Nothing here is live.** `main` — the CEO
register, its 10,000 CHF seats, its Stripe Payment Link, its webhook and its
database — is untouched: no migration was applied, no function deployed, no
price changed, no customer moved.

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

## Before this could go to production

See the hand-over notes; in short: Stripe keys and a webhook endpoint for
`gg-api`, applying migration `0013`, deploying the function, a human review of
the translations, a decision on photo storage at scale, and the Terms/Privacy
pages for the new product.
