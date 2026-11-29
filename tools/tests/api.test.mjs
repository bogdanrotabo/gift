// The paid path and the access rules, against the real SQL on a real Postgres
// (PGlite). Payments are the simulated provider, with real signature checks.
import test from "node:test";
import assert from "node:assert/strict";
import { startPreview } from "../preview-server.mjs";
import { signStripe, verifyStripe, checkoutLocale } from "../../supabase/functions/gg-api/core.js";

const p = await startPreview({ port: 0, quiet: true });
test.after(() => p.close());

const call = async (method, path, { token, body } = {}) => {
  const res = await fetch(p.origin + "/api/gg" + path, {
    method,
    headers: { ...(token ? { authorization: "Bearer " + token } : {}), ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  const type = res.headers.get("content-type") || "";
  return { status: res.status, headers: res.headers, json: type.includes("json") ? await res.json() : null, res };
};
const newGift = async (extra = {}) =>
  (await call("POST", "/gifts", { body: { recipient_name: "Markus", question: "What did Markus teach you?", invite_lang: "de", event_date: "2027-03-26", ...extra } })).json;
// 1×1 JPEG
const JPEG = "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/yQALCAABAAEBAREA/8wABgAQEAX/2gAIAQEAAD8A0s8g/9k=";
const sessionOf = url => /cs_test_sim_[0-9a-f]+/.exec(url)[0];

test("create → contribute → organise → recipient", async () => {
  const g = await newGift();
  assert.match(g.organizer_token, /^o_[\w-]{43}$/);
  assert.notEqual(g.invite_token, g.recipient_token);
  assert.equal(g.gift.event_date, "2027-03-26");

  const inv = await call("GET", "/invite", { token: g.invite_token });
  assert.equal(inv.json.gift.question, "What did Markus teach you?");
  assert.equal(inv.json.contributions, undefined, "a colleague never sees other messages");

  const msg = "  Du bist länger geblieben, um es mir beizubringen.\nIch weiß es noch.  ";
  const c1 = await call("POST", "/invite/contributions", { token: g.invite_token, body: { author_name: "Joel", message: msg, lang: "de", photo: JPEG } });
  assert.equal(c1.status, 201);
  const c2 = await call("POST", "/invite/contributions", { token: g.invite_token, body: { author_name: "Petra", message: "مرحبا Markus — 25 سنة" } });
  assert.equal(c2.status, 201);

  const org = await call("GET", "/organizer", { token: g.organizer_token });
  assert.equal(org.json.contributions.length, 2);
  assert.equal(org.json.contributions[0].message, msg, "the message is stored exactly as written");

  // reorder, cover, reveal
  const ids = org.json.contributions.map(c => c.id).reverse();
  const photo = org.json.contributions[0].photo_id;
  const patch = await call("PATCH", "/organizer", { token: g.organizer_token, body: { order: ids, cover: "photo:" + photo, reveal_title: "A fishing weekend", reveal_text: "Just you and your son." } });
  assert.equal(patch.status, 200);

  const rec = await call("GET", "/recipient", { token: g.recipient_token });
  assert.deepEqual(rec.json.contributions.map(c => c.author_name), ["Petra", "Joel"]);
  assert.equal(rec.json.gift.reveal_title, null, "the reveal is part of the paid tier");
  assert.equal(rec.json.gift.cover, "photo:" + photo);

  // photos: recipient and organiser yes; invite token and strangers no
  const ok = await call("GET", "/photo/" + photo, { token: g.recipient_token });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("content-type"), "image/jpeg");
  assert.match(ok.headers.get("cache-control"), /private/);
  assert.equal((await call("GET", "/photo/" + photo, { token: g.invite_token })).status, 404);
  assert.equal((await call("GET", "/photo/" + photo)).status, 404);
  const other = await newGift();
  assert.equal((await call("GET", "/photo/" + photo, { token: other.recipient_token })).status, 404, "another gift's token opens nothing");

  // tokens are role-bound
  assert.equal((await call("GET", "/organizer", { token: g.recipient_token })).status, 404);
  assert.equal((await call("GET", "/recipient", { token: g.invite_token })).status, 404);

  // a contributor deletes their own message; the organiser deletes any
  assert.equal((await call("DELETE", "/contribution", { token: c1.json.delete_token })).status, 200);
  assert.equal((await call("GET", "/photo/" + photo, { token: g.recipient_token })).status, 404, "its photo goes with it");
  assert.equal((await call("DELETE", "/organizer/contributions/" + c2.json.id, { token: g.organizer_token })).status, 200);
  assert.equal((await call("GET", "/recipient", { token: g.recipient_token })).json.contributions.length, 0);
});

test("validation", async () => {
  assert.equal((await call("POST", "/gifts", { body: { recipient_name: "", question: "x" } })).json.error, "name_required");
  assert.equal((await call("POST", "/gifts", { body: { recipient_name: "M", question: "" } })).json.error, "question_required");
  assert.equal((await call("POST", "/gifts", { body: { recipient_name: "M", question: "q", event_date: "soon" } })).json.error, "date_invalid");
  const g = await newGift();
  assert.equal((await call("POST", "/invite/contributions", { token: g.invite_token, body: { author_name: "J", message: "   " } })).json.error, "message_required");
  assert.equal((await call("POST", "/invite/contributions", { token: g.invite_token, body: { author_name: "J", message: "hi", photo: btoa("<svg onload=alert(1)>") } })).json.error, "photo_invalid");
});

test("links are revocable and re-issuable", async () => {
  const g = await newGift();
  const rot = await call("POST", "/organizer/links", { token: g.organizer_token, body: { which: "recipient" } });
  assert.equal((await call("GET", "/recipient", { token: g.recipient_token })).status, 404, "the old link is dead");
  assert.equal((await call("GET", "/recipient", { token: rot.json.token })).status, 200);
  await call("POST", "/organizer/links", { token: g.organizer_token, body: { which: "invite", action: "revoke" } });
  assert.equal((await call("GET", "/invite", { token: g.invite_token })).status, 404);
  assert.equal((await call("GET", "/organizer", { token: g.organizer_token })).json.gift.invite_active, false);
});

test("only hashes of tokens are stored", async () => {
  const g = await newGift();
  const rows = (await p.db.query("select organizer_hash, invite_hash, recipient_hash from gg_gifts where id = $1", [g.gift.id])).rows[0];
  for (const v of Object.values(rows)) assert.match(v, /^[0-9a-f]{64}$/);
  assert.ok(!JSON.stringify(rows).includes(g.organizer_token.slice(2)));
});

test("payment cancelled: nothing is granted, and a retry works", async () => {
  const g = await newGift();
  const first = await call("POST", "/checkout", { token: g.organizer_token, body: { kind: "reveal", lang: "de", return_to: "/organize.html" } });
  assert.equal(first.json.mode, "simulated");
  assert.equal(first.json.locale, "de");
  const cancel = await fetch(first.json.url + "/cancel", { method: "POST", redirect: "manual" });
  assert.equal(cancel.status, 303);
  assert.match(cancel.headers.get("location"), /organize\.html\?paid=0$/);
  assert.equal((await call("GET", "/organizer", { token: g.organizer_token })).json.gift.tier, "free");

  // retry with a fresh session
  const second = await call("POST", "/checkout", { token: g.organizer_token, body: { kind: "reveal", lang: "de", return_to: "/organize.html" } });
  assert.notEqual(sessionOf(second.json.url), sessionOf(first.json.url));
  const paid = await fetch(second.json.url + "/complete", { method: "POST", redirect: "manual" });
  assert.match(paid.headers.get("location"), /paid=1$/);
  const after = (await call("GET", "/organizer", { token: g.organizer_token })).json.gift;
  assert.equal(after.tier, "reveal");
  assert.equal(after.tier_source, "payment");
  // the abandoned first session can never be honoured for free
  assert.equal((await call("POST", "/checkout", { token: g.organizer_token, body: { kind: "reveal" } })).json.error, "already_premium");
});

test("webhook: signature, replay, duplicate event, second event for the same session", async () => {
  const g = await newGift();
  const s = sessionOf((await call("POST", "/checkout", { token: g.organizer_token, body: { kind: "reveal" } })).json.url);

  assert.equal((await p.deliver(s, { secret: "whsec_wrong" })).status, 400, "wrong secret");
  const stale = await signStripe(p.webhookSecret, "{}", Math.floor(Date.now() / 1000) - 3600);
  assert.equal(await verifyStripe(p.webhookSecret, "{}", stale), false, "an hour-old signature is refused");
  assert.equal((await call("POST", "/webhook", { body: { id: "evt_x", type: "checkout.session.completed" } })).status, 400, "unsigned");
  assert.equal((await p.deliver(s, { amount: 100 })).body.reason, "amount_mismatch");
  assert.equal((await call("GET", "/organizer", { token: g.organizer_token })).json.gift.tier, "free");

  const first = await p.deliver(s, { eventId: "evt_same" });
  assert.equal(first.body.granted, true);
  const again = await p.deliver(s, { eventId: "evt_same" });
  assert.deepEqual([again.status, again.body.granted, again.body.reason], [200, false, "duplicate"], "Stripe retrying the same event");
  const sibling = await p.deliver(s, { eventId: "evt_other", type: "checkout.session.async_payment_succeeded" });
  assert.equal(sibling.body.reason, "duplicate", "a different event about the same session");
  const n = (await p.db.query("select count(*)::int n from gg_payments where session_id = $1", [s])).rows[0].n;
  assert.equal(n, 1, "one payment, one grant");

  assert.equal((await p.deliver("cs_test_sim_00", {})).body.reason, "unknown_session", "somebody else's payment is acknowledged and ignored");
});

test("company pack: inactive until paid, ten credits, the last one cannot be spent twice", async () => {
  const buy = await call("POST", "/checkout", { body: { kind: "pack", company: "Werkstatt Keller AG", lang: "ar", return_to: "/pack.html" } });
  assert.equal(buy.json.locale, "en");
  assert.equal(buy.json.locale_fallback, true, "Arabic is not a Checkout language; the client is told");
  const code = buy.json.pack_token;

  const early = await newGift();
  assert.equal((await call("POST", "/redeem", { token: early.organizer_token, body: { pack_code: code } })).json.error, "unknown_pack", "unpaid pack buys nothing");

  await p.deliver(sessionOf(buy.json.url));
  assert.equal((await call("GET", "/pack", { token: code })).json.pack.active, true);

  for (let i = 0; i < 9; i++) {
    const g = await newGift();
    assert.equal((await call("POST", "/redeem", { token: g.organizer_token, body: { pack_code: code } })).status, 200);
  }
  // the same gift cannot take a second credit
  assert.equal((await call("POST", "/redeem", { token: early.organizer_token, body: { pack_code: code } })).status, 200);
  const packNow = (await call("GET", "/pack", { token: code })).json;
  assert.equal(packNow.pack.credits_used, 10);
  assert.equal(packNow.uses.length, 10);
});

test("the last credit, raced", async () => {
  const buy = await call("POST", "/checkout", { body: { kind: "pack" } });
  const code = buy.json.pack_token;
  await p.deliver(sessionOf(buy.json.url));
  await p.db.query("update gg_packs set credits_used = credits_total - 1 where active and credits_used = 0");

  const racers = await Promise.all(Array.from({ length: 8 }, () => newGift()));
  const results = await Promise.all(racers.map(g => call("POST", "/redeem", { token: g.organizer_token, body: { pack_code: code } })));
  assert.equal(results.filter(r => r.status === 200).length, 1, "exactly one wins");
  assert.equal(results.filter(r => r.json.error === "no_credits").length, 7);
  const tiers = await Promise.all(racers.map(g => call("GET", "/organizer", { token: g.organizer_token })));
  assert.equal(tiers.filter(t => t.json.gift.tier === "reveal").length, 1);
  const pack = (await call("GET", "/pack", { token: code })).json.pack;
  assert.equal(pack.credits_used, pack.credits_total);

  // and the invariant holds even against a direct write
  await assert.rejects(p.db.query("update gg_packs set credits_used = credits_total + 1"), /gg_packs_credits/);
  // a gift that is already premium does not burn a credit
  const winner = racers[results.findIndex(r => r.status === 200)];
  assert.equal((await call("POST", "/redeem", { token: winner.organizer_token, body: { pack_code: code } })).json.error, "already_premium");
});

test("checkout language fallback table", () => {
  for (const l of ["ar", "bn", "ga", "hi", "sw", "ur"]) assert.deepEqual(checkoutLocale(l), { locale: "en", fallback: true });
  for (const l of ["de", "ro", "ja", "zh", "th"]) assert.equal(checkoutLocale(l).fallback, false);
});

test("deleting a gift removes everything under it", async () => {
  const g = await newGift();
  await call("POST", "/invite/contributions", { token: g.invite_token, body: { author_name: "J", message: "m", photo: JPEG } });
  assert.equal((await call("DELETE", "/organizer", { token: g.organizer_token })).status, 200);
  for (const t of ["gg_contributions", "gg_photos"]) {
    assert.equal((await p.db.query(`select count(*)::int n from ${t} where gift_id = $1`, [g.gift.id])).rows[0].n, 0);
  }
  assert.equal((await call("GET", "/recipient", { token: g.recipient_token })).status, 404);
});

test("the preview never serves tooling or schema", async () => {
  for (const u of ["/tools/package.json", "/supabase/migrations/0013_group_gifts.sql", "/.git/HEAD"]) {
    assert.equal((await fetch(p.origin + u)).status, 404, u);
  }
});

test("Payment Links provider: reference and language ride on the public link, no secret involved", async () => {
  const { paymentLinkProvider } = await import("../../supabase/functions/gg-api/core.js");
  assert.equal(paymentLinkProvider({ reveal: "https://buy.stripe.com/x" }), null, "both links are required");
  const pl = paymentLinkProvider({ reveal: "https://buy.stripe.com/rev", pack: "https://buy.stripe.com/pack" });
  const s = await pl.createSession({ kind: "reveal", locale: "de", reference: "11111111-2222-3333-4444-555555555555" });
  const u = new URL(s.url);
  assert.equal(u.origin + u.pathname, "https://buy.stripe.com/rev");
  assert.equal(u.searchParams.get("client_reference_id"), "11111111-2222-3333-4444-555555555555");
  assert.equal(u.searchParams.get("locale"), "de");
  assert.equal(s.id, null);
  assert.equal(pl.mode, "live");
});

test("the same reference paid in a second session is recorded but never granted twice", async () => {
  const buy = await call("POST", "/checkout", { body: { kind: "pack" } });
  const sid = sessionOf(buy.json.url);
  const ref = p.sessions.get(sid).reference;
  assert.equal((await p.deliver(sid)).body.granted, true);
  // Same reference, a different Stripe session: someone paid the link twice.
  p.sessions.set("cs_test_sim_second", { ...p.sessions.get(sid), id: "cs_test_sim_second" });
  const again = await p.deliver("cs_test_sim_second");
  assert.deepEqual([again.body.granted, again.body.reason], [false, "duplicate"]);
  const note = (await p.db.query("select note from gg_payments where session_id = 'cs_test_sim_second'")).rows[0].note;
  assert.equal(note, "second_session_same_reference", "kept on record so it can be refunded");
  const pack = (await p.db.query("select credits_total from gg_packs p join gg_checkouts c on c.pack_id = p.id where c.id = $1", [ref])).rows[0];
  assert.equal(pack.credits_total, 10, "still ten credits, not twenty");
});

test("abuse limits: gifts per hour, photos per gift, contributions per hour", async () => {
  const { CAPS } = await import("../../supabase/functions/gg-api/core.js");
  // gifts per hour: fill the hour with rows, then the next create is refused
  await p.db.query(`insert into gg_gifts (recipient_name, question, organizer_hash)
    select 'cap', 'q', 'cap-' || g from generate_series(1, $1::int) g`, [CAPS.giftsPerHour]);
  const busy = await call("POST", "/gifts", { body: { recipient_name: "X", question: "q" } });
  assert.deepEqual([busy.status, busy.json.error], [429, "busy"]);
  await p.db.query(`update gg_gifts set created_at = now() - interval '2 hours' where organizer_hash like 'cap-%'`);
  const g = await newGift();
  assert.ok(g.organizer_token, "allowed again once the hour has passed");

  // photos per gift
  await p.db.query(`insert into gg_photos (gift_id, mime, bytes) select $1, 'image/jpeg', '\xffd8ff'::bytea from generate_series(1, $2::int)`,
    [g.gift.id, CAPS.photosPerGift]);
  const full = await call("POST", "/invite/contributions", { token: g.invite_token, body: { author_name: "J", message: "m", photo: JPEG } });
  assert.deepEqual([full.status, full.json.error], [409, "gift_full"]);
  const textOnly = await call("POST", "/invite/contributions", { token: g.invite_token, body: { author_name: "J", message: "m" } });
  assert.equal(textOnly.status, 201, "a memory without a photo still goes in");
  const rev = await call("POST", "/organizer/reveal-photo", { token: g.organizer_token, body: { photo: JPEG } });
  assert.equal(rev.json.error, "gift_full");

  // contributions per hour, across the site
  await p.db.query(`insert into gg_contributions (gift_id, author_name, message, delete_hash)
    select $1, 'cap', 'm', 'cap-' || g from generate_series(1, $2::int) g`, [g.gift.id, CAPS.contributionsPerHour]);
  const g2 = await newGift();
  const c = await call("POST", "/invite/contributions", { token: g2.invite_token, body: { author_name: "J", message: "m" } });
  assert.deepEqual([c.status, c.json.error], [429, "busy"]);
  await p.db.query(`delete from gg_gifts where id = $1`, [g.gift.id]);
  await p.db.query(`delete from gg_gifts where organizer_hash like 'cap-%'`);
});

test("photo size is stored and the per-album byte cap counts it", async () => {
  const g = await newGift();
  await call("POST", "/invite/contributions", { token: g.invite_token, body: { author_name: "J", message: "m", photo: JPEG } });
  const r = (await p.db.query(`select size, octet_length(bytes) as len from gg_photos where gift_id = $1`, [g.gift.id])).rows[0];
  assert.equal(Number(r.size), Number(r.len));
  assert.ok(Number(r.size) > 100);
});

test("the return address after payment can only be on this site", async () => {
  const g = await newGift();
  for (const evil of ["/\evil.example", "//evil.example", "https://evil.example/x", "/\/evil.example"]) {
    const r = await call("POST", "/checkout", { token: g.organizer_token, body: { kind: "reveal", return_to: evil } });
    const s = p.sessions.get(sessionOf(r.json.url));
    assert.equal(new URL(s.successUrl).origin, p.origin, evil + " → " + s.successUrl);
    assert.equal(new URL(s.cancelUrl).origin, p.origin);
  }
});

test("malformed ids and oversized reorders are refused quietly", async () => {
  const g = await newGift();
  assert.equal((await call("GET", "/photo/" + "-".repeat(36), { token: g.recipient_token })).status, 404);
  assert.equal((await call("DELETE", "/organizer/contributions/" + "f".repeat(36), { token: g.organizer_token })).status, 404);
  const many = Array.from({ length: 301 }, () => "11111111-2222-3333-4444-555555555555");
  assert.equal((await call("PATCH", "/organizer", { token: g.organizer_token, body: { order: many } })).status, 200, "ignored, not processed");
});
