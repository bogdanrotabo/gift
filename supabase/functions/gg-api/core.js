// gg-api core — the whole group-gift API as one runtime-neutral module.
//
// It uses only Web-standard globals (Request, Response, crypto.subtle), takes
// its database as `db.query(sql, params) -> { rows }` and its payment provider
// as an object, so the very same file runs:
//   * in Supabase (Deno) behind index.ts, on Postgres;
//   * in the local preview and the tests (Node) on PGlite, with a simulated
//     Stripe that signs its webhooks exactly like the real one.
//
// Access is by token only. A token is 32 random bytes; the database stores its
// SHA-256. Tokens travel in the Authorization header and live in URL fragments
// on the client, so they never reach a server log, a Referer or a preview bot.

export const PRICES = {
  reveal: { amount: 2900, currency: "chf", name: "gift.ceo — The Reveal" },
  pack: { amount: 19900, currency: "chf", name: "gift.ceo — Company Pack (10 Reveals)", credits: 10 }
};

// Stripe Checkout's own language list. Anything else falls back to English and
// the client is told, so the page can say so before the visitor leaves.
const STRIPE_LOCALES = new Set(["bg", "cs", "da", "de", "el", "en", "es", "et", "fi", "fr", "hr", "hu", "id", "it", "ja",
  "ko", "lt", "lv", "ms", "mt", "nl", "pl", "pt", "ro", "ru", "sk", "sl", "sv", "th", "tr", "vi", "zh"]);
export function checkoutLocale(lang) {
  return STRIPE_LOCALES.has(lang) ? { locale: lang, fallback: false } : { locale: "en", fallback: true };
}

const GIFT = "*, to_char(event_date, 'YYYY-MM-DD') as event_day";
const LIMITS = { contributions: 300, photoBytes: 1_500_000, body: 2_400_000, order: 300 };
// Abuse limits. There are no accounts, so the database protects itself: one
// person must not be able to fill it and take all of gift.ceo down with it.
// Generous for real use (a retirement album is tens of memories, not
// thousands), and every refusal says so rather than failing silently.
export const CAPS = {
  giftsPerHour: 60,            // across the whole site
  packsPerHour: 30,            // unpaid pack rows created by "Buy" clicks
  contributionsPerHour: 600,   // across the whole site
  photosPerGift: 80,           // memories + reveal photo
  bytesPerGift: 40_000_000,    // ~40 MB per album
  photoBytesTotal: 250_000_000 // ~250 MB for all group-gift photos together
};
const enc = new TextEncoder();

const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
export async function sha256(text) {
  return hex(await crypto.subtle.digest("SHA-256", enc.encode(text)));
}
export function newToken(prefix) {
  const raw = crypto.getRandomValues(new Uint8Array(32));
  let s = "";
  for (const b of raw) s += String.fromCharCode(b);
  return prefix + "_" + btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// A gift's invite and recipient tokens are HMACs of the organiser token, so
// the server can re-derive them for the organiser on any device without ever
// storing them. Bumping the nonce is what "replace link" means.
export async function deriveToken(kind, organizerToken, nonce) {
  const key = await crypto.subtle.importKey("raw", enc.encode(organizerToken), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(kind + ":" + nonce)));
  let str = "";
  for (const b of sig) str += String.fromCharCode(b);
  return kind[0] + "_" + btoa(str).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function hmacHex(secret, payload) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, enc.encode(payload)));
}
function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
// Stripe's scheme: header "t=<unix>,v1=<hex>", signed payload "<t>.<body>".
export async function signStripe(secret, body, t = Math.floor(Date.now() / 1000)) {
  return `t=${t},v1=${await hmacHex(secret, `${t}.${body}`)}`;
}
export async function verifyStripe(secret, body, header, now = Date.now(), toleranceSec = 300) {
  if (!secret || !header) return false;
  const parts = Object.create(null);
  for (const kv of header.split(",")) {
    const i = kv.indexOf("=");
    if (i > 0) (parts[kv.slice(0, i).trim()] ||= []).push(kv.slice(i + 1).trim());
  }
  const t = Number(parts.t && parts.t[0]);
  if (!Number.isFinite(t) || Math.abs(now / 1000 - t) > toleranceSec) return false;
  const want = await hmacHex(secret, `${t}.${body}`);
  return (parts.v1 || []).some(sig => safeEqual(sig, want));
}

const toHex = bytes => { let s = ""; for (const b of bytes) s += b.toString(16).padStart(2, "0"); return s; };

// Production provider: Stripe Payment Links. A link URL is public by design, so
// no secret key exists anywhere in this function. Each purchase is told apart
// by client_reference_id (the gg_checkouts row id), which Stripe echoes back
// on the signed checkout.session.completed event. The amount is fixed on the
// link and checked again on the way in.
export function paymentLinkProvider(links, { mode = "live" } = {}) {
  if (!links || !links.reveal || !links.pack) return null;
  return {
    mode,
    async createSession({ kind, locale, reference }) {
      const u = new URL(links[kind]);
      u.searchParams.set("client_reference_id", reference);
      u.searchParams.set("locale", locale);
      return { id: null, url: u.toString() };
    }
  };
}

// The Checkout Sessions provider, for a deployment that holds a secret key.
// Refuses a live key unless the deployment explicitly allows it.
export function stripeProvider(secretKey, { allowLive = false } = {}) {
  if (!secretKey) return null;
  if (!secretKey.startsWith("sk_test_") && !allowLive) {
    throw new Error("gg-api: a live Stripe key is configured but GG_ALLOW_LIVE is not set");
  }
  return {
    mode: secretKey.startsWith("sk_test_") ? "test" : "live",
    async createSession({ kind, amount, currency, name, locale, successUrl, cancelUrl, reference }) {
      const f = new URLSearchParams();
      f.set("mode", "payment");
      f.set("locale", locale);
      f.set("success_url", successUrl);
      f.set("cancel_url", cancelUrl);
      f.set("client_reference_id", reference);
      f.set("metadata[gg_kind]", kind);
      f.set("line_items[0][quantity]", "1");
      f.set("line_items[0][price_data][currency]", currency);
      f.set("line_items[0][price_data][unit_amount]", String(amount));
      f.set("line_items[0][price_data][product_data][name]", name);
      if (kind === "pack") {
        // One invoice for the ten activations, with the company's details.
        f.set("invoice_creation[enabled]", "true");
        f.set("billing_address_collection", "required");
        f.set("tax_id_collection[enabled]", "true");
      }
      const res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
        method: "POST",
        headers: { authorization: `Bearer ${secretKey}`, "content-type": "application/x-www-form-urlencoded" },
        body: f
      });
      const j = await res.json();
      if (!res.ok) throw new Error("stripe: " + (j.error && j.error.message || res.status));
      return { id: j.id, url: j.url };
    }
  };
}

function sniff(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[8] === 0x57 && bytes[9] === 0x45) return "image/webp";
  return null;
}
function decodePhoto(data) {
  if (typeof data !== "string" || data.length > LIMITS.photoBytes * 1.4) return null;
  let bin;
  try { bin = atob(data.replace(/^data:[^,]*,/, "")); } catch { return null; }
  if (bin.length > LIMITS.photoBytes) return null;
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const mime = sniff(bytes);
  return mime ? { bytes, mime } : null;
}

const clean = (v, max) => (typeof v === "string" ? v.replace(/\u0000/g, "").trim().slice(0, max) : "");
const isUuid = v => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const isDate = v => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));

export function createApi({ db, stripe, webhookSecret, siteOrigin, allowOrigins = [] }) {
  const cors = req => {
    const o = req.headers.get("origin");
    const ok = o && (o === siteOrigin || allowOrigins.includes(o));
    return {
      "access-control-allow-origin": ok ? o : siteOrigin,
      "access-control-allow-headers": "authorization, content-type",
      "access-control-allow-methods": "GET, POST, PATCH, DELETE, OPTIONS",
      vary: "origin"
    };
  };
  const json = (req, status, body) => new Response(JSON.stringify(body), {
    status,
    headers: { ...cors(req), "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" }
  });
  const fail = (req, status, error) => json(req, status, { error });
  const q = async (sql, params = []) => (await db.query(sql, params)).rows;
  const count = async (sql, params = []) => Number((await q(sql, params))[0].n);
  // Returns an error code when a photo would go over a cap, otherwise null.
  async function photoRoom(giftId, incoming) {
    const per = (await q(`select count(*)::int as n, coalesce(sum(size), 0)::bigint as b from gg_photos where gift_id = $1`, [giftId]))[0];
    if (Number(per.n) >= CAPS.photosPerGift || Number(per.b) + incoming > CAPS.bytesPerGift) return "gift_full";
    const all = await count(`select coalesce(sum(size), 0)::bigint as n from gg_photos`);
    if (all + incoming > CAPS.photoBytesTotal) return "busy";
    return null;
  }

  const bearer = req => {
    const m = /^Bearer\s+([a-z]_[A-Za-z0-9_-]{40,60})$/.exec(req.headers.get("authorization") || "");
    return m ? m[1] : null;
  };
  async function giftBy(req, kind) {
    const tok = bearer(req);
    if (!tok || tok[0] !== kind[0]) return null;
    const rows = await q(`select ${GIFT} from gg_gifts where ${kind}_hash = $1`, [await sha256(tok)]);
    return rows[0] || null;
  }
  // Any of a gift's three tokens may fetch its photos — nothing else may.
  async function giftByAny(req) {
    const tok = bearer(req);
    if (!tok) return null;
    const col = { o: "organizer_hash", i: "invite_hash", r: "recipient_hash" }[tok[0]];
    if (!col) return null;
    const rows = await q(`select ${GIFT} from gg_gifts where ${col} = $1`, [await sha256(tok)]);
    return rows[0] ? { gift: rows[0], role: tok[0] } : null;
  }
  async function body(req) {
    const text = await req.text();
    if (text.length > LIMITS.body) return null;
    try { return JSON.parse(text || "{}"); } catch { return null; }
  }
  const contributions = gift => q(
    `select id, author_name, message, lang, photo_id, position, created_at
       from gg_contributions where gift_id = $1 order by position, created_at`, [gift.id]);
  const publicGift = g => ({
    id: g.id, recipient_name: g.recipient_name, organizer_name: g.organizer_name, occasion: g.occasion,
    event_date: g.event_day || null,
    invite_lang: g.invite_lang, question: g.question, cover: g.cover, tier: g.tier
  });

  async function startCheckout(req, { kind, gift, pack, lang, returnTo }) {
    if (!stripe) return fail(req, 503, "payments_not_configured");
    const price = PRICES[kind];
    const { locale, fallback } = checkoutLocale(lang);
    // The checkout row comes first: its id is the client_reference_id Stripe
    // echoes back on the webhook, which is how a payment finds its gift. With
    // Payment Links there is no session id until the customer has paid.
    const reference = (await q(
      `insert into gg_checkouts (kind, gift_id, pack_id, amount, currency) values ($1,$2,$3,$4,$5) returning id`,
      [kind, gift ? gift.id : null, pack ? pack.id : null, price.amount, price.currency]))[0].id;
    // Only our own pages may be a return target, and the token itself is never
    // put in a URL we hand to the provider: the client restores it from the
    // fragment it kept.
    // "/\evil.com" parses as another host, so the result is checked, not the input.
    let back = new URL("/", siteOrigin);
    try {
      const cand = new URL(typeof returnTo === "string" && returnTo.startsWith("/") ? returnTo : "/", siteOrigin);
      if (cand.origin === new URL(siteOrigin).origin) back = cand;
    } catch { /* keep "/" */ }
    const ok = new URL(back); ok.searchParams.set("paid", "1");
    const no = new URL(back); no.searchParams.set("paid", "0");
    const s = await stripe.createSession({ kind, ...price, locale, successUrl: ok.toString(), cancelUrl: no.toString(), reference });
    if (s.id) await q(`update gg_checkouts set session_id = $2 where id = $1`, [reference, s.id]);
    return json(req, 200, { url: s.url, locale, locale_fallback: fallback, mode: stripe.mode });
  }

  return async function handle(req, path) {
    const m = req.method;
    if (m === "OPTIONS") return new Response(null, { status: 204, headers: cors(req) });
    try {
      if (path === "/config" && m === "GET") {
        return json(req, 200, {
          payments: stripe ? stripe.mode : "off",
          prices: { reveal: PRICES.reveal.amount, pack: PRICES.pack.amount, pack_credits: PRICES.pack.credits, currency: "CHF" }
        });
      }

      // ---------------------------------------------------------- create
      if (path === "/gifts" && m === "POST") {
        const b = await body(req);
        if (!b) return fail(req, 400, "bad_request");
        const name = clean(b.recipient_name, 80), question = clean(b.question, 200);
        const lang = /^[a-z]{2}$/.test(b.invite_lang || "") ? b.invite_lang : "en";
        if (!name) return fail(req, 422, "name_required");
        if (!question) return fail(req, 422, "question_required");
        if (b.event_date && !isDate(b.event_date)) return fail(req, 422, "date_invalid");
        if (await count(`select count(*)::int as n from gg_gifts where created_at > now() - interval '1 hour'`) >= CAPS.giftsPerHour) {
          return fail(req, 429, "busy");
        }
        const o = newToken("o");
        const t = { o, i: await deriveToken("invite", o, 1), r: await deriveToken("recipient", o, 1) };
        const rows = await q(
          `insert into gg_gifts (recipient_name, organizer_name, event_date, invite_lang, question, organizer_hash, invite_hash, recipient_hash)
           values ($1,$2,$3,$4,$5,$6,$7,$8) returning ${GIFT}`,
          [name, clean(b.organizer_name, 80) || null, b.event_date || null, lang, question,
            await sha256(t.o), await sha256(t.i), await sha256(t.r)]);
        // The only moment the three tokens exist in clear on the server.
        return json(req, 201, { gift: publicGift(rows[0]), organizer_token: t.o, invite_token: t.i, recipient_token: t.r });
      }

      // ------------------------------------------------------- organiser
      if (path === "/organizer") {
        const g = await giftBy(req, "organizer");
        if (!g) return fail(req, 404, "not_found");
        if (m === "GET") {
          return json(req, 200, {
            gift: { ...publicGift(g), reveal_title: g.reveal_title, reveal_text: g.reveal_text, reveal_photo: g.reveal_photo,
              tier_source: g.tier_source, invite_active: !!g.invite_hash, recipient_active: !!g.recipient_hash },
            invite_token: g.invite_hash ? await deriveToken("invite", bearer(req), g.invite_nonce) : null,
            recipient_token: g.recipient_hash ? await deriveToken("recipient", bearer(req), g.recipient_nonce) : null,
            contributions: await contributions(g)
          });
        }
        if (m === "PATCH") {
          const b = await body(req);
          if (!b) return fail(req, 400, "bad_request");
          const set = [], val = [g.id];
          const put = (col, v) => { val.push(v); set.push(`${col} = $${val.length}`); };
          if ("question" in b) { const v = clean(b.question, 200); if (!v) return fail(req, 422, "question_required"); put("question", v); }
          if ("recipient_name" in b) { const v = clean(b.recipient_name, 80); if (!v) return fail(req, 422, "name_required"); put("recipient_name", v); }
          if ("event_date" in b) { if (b.event_date && !isDate(b.event_date)) return fail(req, 422, "date_invalid"); put("event_date", b.event_date || null); }
          if ("invite_lang" in b && /^[a-z]{2}$/.test(b.invite_lang)) put("invite_lang", b.invite_lang);
          if ("reveal_title" in b) put("reveal_title", clean(b.reveal_title, 120) || null);
          if ("reveal_text" in b) put("reveal_text", clean(b.reveal_text, 600) || null);
          if ("cover" in b) {
            const ok = b.cover === "album" || (typeof b.cover === "string" && b.cover.startsWith("photo:") && isUuid(b.cover.slice(6))
              && (await q(`select 1 from gg_photos where id = $1 and gift_id = $2`, [b.cover.slice(6), g.id])).length);
            if (!ok) return fail(req, 422, "cover_invalid");
            put("cover", b.cover);
          }
          if (set.length) await q(`update gg_gifts set ${set.join(", ")} where id = $1`, val);
          if (Array.isArray(b.order) && b.order.length <= LIMITS.order && b.order.every(isUuid)) {
            for (let i = 0; i < b.order.length; i++) {
              await q(`update gg_contributions set position = $3 where id = $2 and gift_id = $1`, [g.id, b.order[i], i + 1]);
            }
          }
          return json(req, 200, { ok: true });
        }
        if (m === "DELETE") {
          await q(`delete from gg_gifts where id = $1`, [g.id]);
          return json(req, 200, { ok: true });
        }
      }

      if (path === "/organizer/links" && m === "POST") {
        const g = await giftBy(req, "organizer");
        if (!g) return fail(req, 404, "not_found");
        const b = await body(req);
        const which = b && (b.which === "invite" || b.which === "recipient") ? b.which : null;
        if (!which) return fail(req, 400, "bad_request");
        // Revoking and re-issuing are the same act: the old link dies at once.
        const nonce = g[which + "_nonce"] + 1;
        const tok = b.action === "revoke" ? null : await deriveToken(which, bearer(req), nonce);
        await q(`update gg_gifts set ${which}_hash = $2, ${which}_nonce = $3 where id = $1`, [g.id, tok ? await sha256(tok) : null, nonce]);
        return json(req, 200, { ok: true, token: tok });
      }

      if (path === "/organizer/reveal-photo" && m === "POST") {
        const g = await giftBy(req, "organizer");
        if (!g) return fail(req, 404, "not_found");
        const b = await body(req);
        const ph = b && decodePhoto(b.photo);
        if (!ph) return fail(req, 422, "photo_invalid");
        const room = await photoRoom(g.id, ph.bytes.length);
        if (room) return fail(req, room === "busy" ? 429 : 409, room);
        const rows = await q(`insert into gg_photos (gift_id, mime, bytes) values ($1,$2,decode($3, 'hex')) returning id`, [g.id, ph.mime, toHex(ph.bytes)]);
        if (g.reveal_photo) await q(`delete from gg_photos where id = $1 and gift_id = $2`, [g.reveal_photo, g.id]);
        await q(`update gg_gifts set reveal_photo = $2 where id = $1`, [g.id, rows[0].id]);
        return json(req, 201, { id: rows[0].id });
      }

      let mt = /^\/organizer\/contributions\/([0-9a-f-]{36})$/i.exec(path);
      if (mt && !isUuid(mt[1])) return fail(req, 404, "not_found");
      if (mt && m === "DELETE") {
        const g = await giftBy(req, "organizer");
        if (!g) return fail(req, 404, "not_found");
        const rows = await q(`delete from gg_contributions where id = $1 and gift_id = $2 returning photo_id`, [mt[1], g.id]);
        if (!rows.length) return fail(req, 404, "not_found");
        if (rows[0].photo_id) await q(`delete from gg_photos where id = $1`, [rows[0].photo_id]);
        return json(req, 200, { ok: true });
      }

      // ---------------------------------------------------------- invite
      if (path === "/invite" && m === "GET") {
        const g = await giftBy(req, "invite");
        if (!g) return fail(req, 404, "not_found");
        const c = await q(`select count(*)::int as n from gg_contributions where gift_id = $1`, [g.id]);
        // A colleague sees the question and how many have written — never the
        // other messages. Those are for the recipient.
        return json(req, 200, { gift: publicGift(g), count: c[0].n });
      }
      if (path === "/invite/contributions" && m === "POST") {
        const g = await giftBy(req, "invite");
        if (!g) return fail(req, 404, "not_found");
        const b = await body(req);
        if (!b) return fail(req, 400, "bad_request");
        const author = clean(b.author_name, 60);
        // The message is kept as written: no trimming of its inside, no
        // translation, no "correction". Only the length is bounded.
        const message = typeof b.message === "string" ? b.message.replace(/\u0000/g, "").slice(0, 1500) : "";
        if (!author) return fail(req, 422, "author_required");
        if (!message.trim()) return fail(req, 422, "message_required");
        const n = await q(`select count(*)::int as n from gg_contributions where gift_id = $1`, [g.id]);
        if (n[0].n >= LIMITS.contributions) return fail(req, 409, "gift_full");
        if (await count(`select count(*)::int as n from gg_contributions where created_at > now() - interval '1 hour'`) >= CAPS.contributionsPerHour) {
          return fail(req, 429, "busy");
        }
        let photoId = null;
        if (b.photo) {
          const ph = decodePhoto(b.photo);
          if (!ph) return fail(req, 422, "photo_invalid");
          const room = await photoRoom(g.id, ph.bytes.length);
          if (room) return fail(req, room === "busy" ? 429 : 409, room);
          photoId = (await q(`insert into gg_photos (gift_id, mime, bytes) values ($1,$2,decode($3, 'hex')) returning id`, [g.id, ph.mime, toHex(ph.bytes)]))[0].id;
        }
        const del = newToken("c");
        const rows = await q(
          `insert into gg_contributions (gift_id, author_name, message, lang, photo_id, position, delete_hash)
           values ($1,$2,$3,$4,$5, (select coalesce(max(position), 0) + 1 from gg_contributions where gift_id = $1), $6) returning id`,
          [g.id, author, message, /^[a-z]{2}$/.test(b.lang || "") ? b.lang : null, photoId, await sha256(del)]);
        return json(req, 201, { id: rows[0].id, delete_token: del });
      }
      if (path === "/contribution" && m === "DELETE") {
        const tok = bearer(req);
        if (!tok || tok[0] !== "c") return fail(req, 404, "not_found");
        const rows = await q(`delete from gg_contributions where delete_hash = $1 returning photo_id`, [await sha256(tok)]);
        if (!rows.length) return fail(req, 404, "not_found");
        if (rows[0].photo_id) await q(`delete from gg_photos where id = $1`, [rows[0].photo_id]);
        return json(req, 200, { ok: true });
      }

      // ------------------------------------------------------- recipient
      if (path === "/recipient" && m === "GET") {
        const g = await giftBy(req, "recipient");
        if (!g) return fail(req, 404, "not_found");
        const premium = g.tier === "reveal";
        return json(req, 200, {
          gift: { ...publicGift(g), reveal_title: premium ? g.reveal_title : null, reveal_text: premium ? g.reveal_text : null,
            reveal_photo: premium ? g.reveal_photo : null },
          // Every message has the same visibility: all of them, to the
          // recipient, in the organiser's order. There is no hidden tier.
          contributions: await contributions(g)
        });
      }

      mt = /^\/photo\/([0-9a-f-]{36})$/i.exec(path);
      if (mt && !isUuid(mt[1])) return fail(req, 404, "not_found");
      if (mt && m === "GET") {
        const a = await giftByAny(req);
        if (!a || a.role === "i") return fail(req, 404, "not_found");
        const rows = await q(`select mime, bytes from gg_photos where id = $1 and gift_id = $2`, [mt[1], a.gift.id]);
        if (!rows.length) return fail(req, 404, "not_found");
        return new Response(rows[0].bytes, {
          status: 200,
          headers: { ...cors(req), "content-type": rows[0].mime, "cache-control": "private, no-store", "x-robots-tag": "noindex, noimageindex",
            "x-content-type-options": "nosniff", "content-disposition": "inline" }
        });
      }

      // -------------------------------------------------------- payments
      if (path === "/checkout" && m === "POST") {
        const b = await body(req);
        if (!b) return fail(req, 400, "bad_request");
        if (b.kind === "reveal") {
          const g = await giftBy(req, "organizer");
          if (!g) return fail(req, 404, "not_found");
          if (g.tier === "reveal") return fail(req, 409, "already_premium");
          return startCheckout(req, { kind: "reveal", gift: g, lang: b.lang, returnTo: b.return_to });
        }
        if (b.kind === "pack") {
          if (!stripe) return fail(req, 503, "payments_not_configured");
          if (await count(`select count(*)::int as n from gg_packs where created_at > now() - interval '1 hour'`) >= CAPS.packsPerHour) {
            return fail(req, 429, "busy");
          }
          const tok = newToken("p");
          const pack = (await q(`insert into gg_packs (token_hash, company) values ($1,$2) returning id`,
            [await sha256(tok), clean(b.company, 120) || null]))[0];
          const res = await startCheckout(req, { kind: "pack", pack, lang: b.lang, returnTo: b.return_to });
          const j = await res.json();
          // The code is useless until the webhook activates the pack.
          return json(req, res.status, { ...j, pack_token: tok });
        }
        return fail(req, 400, "bad_request");
      }

      if (path === "/redeem" && m === "POST") {
        const g = await giftBy(req, "organizer");
        if (!g) return fail(req, 404, "not_found");
        const b = await body(req);
        const code = b && typeof b.pack_code === "string" ? b.pack_code.trim() : "";
        if (!/^p_[A-Za-z0-9_-]{40,60}$/.test(code)) return fail(req, 422, "unknown_pack");
        const r = (await q(`select gg_consume_credit($1, $2) as r`, [await sha256(code), g.id]))[0].r;
        return r.ok ? json(req, 200, { ok: true }) : fail(req, r.reason === "no_credits" ? 409 : 422, r.reason);
      }

      if (path === "/pack" && m === "GET") {
        const tok = bearer(req);
        if (!tok || tok[0] !== "p") return fail(req, 404, "not_found");
        const rows = await q(`select id, company, active, credits_total, credits_used, created_at from gg_packs where token_hash = $1`, [await sha256(tok)]);
        if (!rows.length) return fail(req, 404, "not_found");
        const uses = await q(`select used_at from gg_pack_uses where pack_id = $1 order by used_at`, [rows[0].id]);
        const { id, ...pack } = rows[0];
        return json(req, 200, { pack, uses });
      }

      if (path === "/webhook" && m === "POST") {
        const raw = await req.text();
        if (!(await verifyStripe(webhookSecret, raw, req.headers.get("stripe-signature")))) return fail(req, 400, "bad_signature");
        const ev = JSON.parse(raw);
        const paid = ev.type === "checkout.session.async_payment_succeeded"
          || (ev.type === "checkout.session.completed" && ev.data.object.payment_status === "paid");
        if (!paid) return json(req, 200, { received: true, ignored: ev.type });
        const s = ev.data.object;
        const ref = isUuid(s.client_reference_id) ? s.client_reference_id : null;
        if (!ref) return json(req, 200, { received: true, ok: false, reason: "unknown_session" });
        // With Adaptive Pricing the price we set (CHF) is in currency_conversion.
        const conv = s.currency_conversion;
        const r = (await q(`select gg_apply_payment($1,$2::uuid,$3,$4,$5) as r`,
          [ev.id, ref, s.id, conv ? conv.amount_total : s.amount_total, conv ? conv.source_currency : s.currency]))[0].r;
        // unknown_session is somebody else's payment on a shared Stripe
        // account (the CEO seats use the same one): acknowledge, do nothing.
        return json(req, 200, { received: true, ...r });
      }

      return fail(req, 404, "not_found");
    } catch (e) {
      console.error("gg-api", m, path, e && e.message);
      return fail(req, 500, "server_error");
    }
  };
}
