// stripe-webhook — the only thing in the system allowed to say a seat is paid.
//
// The browser never reports its own success: it is redirected to /thank-you
// and waits for the database to change. That change happens here, and only
// after Stripe's signature over the exact bytes of the request has been
// verified, so a forged POST cannot activate a seat.
//
// Deploy with JWT verification OFF — Stripe does not send a Supabase token.

const SUPABASE_URL   = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY    = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const SIGNING_SECRET = Deno.env.get("STRIPE_WEBHOOK_SECRET") ?? "";
const TOLERANCE_S    = 300;

// A seat is 10,000 CHF, once. The webhook sits on the Stripe account shared
// with rotabo.app, which also sells 100–750 CHF products through Payment
// Links that accept a client_reference_id — so a signed, genuinely-paid
// session for one of those, carrying a gift company's id, was enough to flip
// a 10,000 CHF seat to active for a fraction of the price. The price and
// currency of the seat are the gate: nothing short of a full CHF seat
// payment activates one. Env-overridable so a change of price is one
// setting, not a redeploy.
const SEAT_MIN_AMOUNT = Number(Deno.env.get("SEAT_MIN_AMOUNT") ?? "1000000"); // rappen
const SEAT_CURRENCY   = (Deno.env.get("SEAT_CURRENCY") ?? "chf").toLowerCase();

const enc = new TextEncoder();

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Stripe-Signature looks like: t=1699999999,v1=abc...,v1=def...
async function verify(raw: string, header: string | null): Promise<boolean> {
  if (!SIGNING_SECRET || !header) return false;
  let ts = "";
  const sigs: string[] = [];
  for (const part of header.split(",")) {
    const [k, v] = part.split("=", 2).map((s) => s?.trim() ?? "");
    if (k === "t") ts = v;
    else if (k === "v1") sigs.push(v);
  }
  if (!ts || !sigs.length) return false;

  // A signature that is valid but hours old is a replay, not a delivery.
  const age = Math.abs(Math.floor(Date.now() / 1000) - Number(ts));
  if (!Number.isFinite(age) || age > TOLERANCE_S) return false;

  const expected = await hmacHex(SIGNING_SECRET, `${ts}.${raw}`);
  return sigs.some((s) => timingSafeEqual(s, expected));
}

// Only a seat that is not yet active is touched. Stripe delivers an event at
// least once, and a retried or duplicate delivery used to overwrite paid_at and
// stripe_session_id of a seat that was already paid.
async function patchCompany(id: string, patch: Record<string, unknown>) {
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/companies?id=eq.${encodeURIComponent(id)}&seat_status=neq.active`,
    {
      method: "PATCH",
      headers: {
        "apikey": SERVICE_KEY,
        "Authorization": `Bearer ${SERVICE_KEY}`,
        "Content-Type": "application/json",
        "Prefer": "return=minimal",
      },
      body: JSON.stringify(patch),
    },
  );
  if (!res.ok) throw new Error(`db ${res.status}: ${await res.text()}`);
}

Deno.serve(async (req) => {
  // A plain GET is how a person checks the function is alive. It says whether
  // a signing secret is configured, and nothing else: knowing one exists is
  // not knowing what it is, and without this the only symptom of a missing
  // secret is every delivery silently failing.
  if (req.method === "GET") {
    return new Response(
      JSON.stringify({ ok: true, signing_secret_configured: SIGNING_SECRET.length > 0 }),
      { headers: { "Content-Type": "application/json" } },
    );
  }
  if (req.method !== "POST") return new Response("POST only", { status: 405 });

  const raw = await req.text();
  if (!await verify(raw, req.headers.get("Stripe-Signature"))) {
    return new Response("bad signature", { status: 400 });
  }

  let event: Record<string, any>;
  try { event = JSON.parse(raw); } catch { return new Response("bad json", { status: 400 }); }

  try {
    if (event.type === "checkout.session.completed" ||
        event.type === "checkout.session.async_payment_succeeded") {
      const s = event.data?.object ?? {};

      // Group gifts. Their two Payment Links carry metadata.gg_kind, which
      // Stripe copies onto the session, and the client_reference_id of a
      // gg_checkouts row. gg_apply_payment checks the amount against that row
      // and grants at most once per event and per session. This branch never
      // touches a company or a seat, and a seat payment never reaches it.
      if (s.metadata?.gg_kind) {
        if (s.payment_status !== "paid") {
          return new Response(JSON.stringify({ received: true, gg: "not_paid_yet" }), { headers: { "Content-Type": "application/json" } });
        }
        const ref = String(s.client_reference_id ?? "");
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ref)) {
          console.warn(`stripe-webhook: gift payment ${s.id} has no usable client_reference_id; not granting`);
          return new Response(JSON.stringify({ received: true, gg: "no_reference" }), { headers: { "Content-Type": "application/json" } });
        }
        // With Adaptive Pricing the customer may pay in their own currency;
        // the price we set (CHF) is then in currency_conversion.
        const conv = s.currency_conversion;
        const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/gg_apply_payment`, {
          method: "POST",
          headers: { "apikey": SERVICE_KEY, "Authorization": `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            p_event: event.id, p_reference: ref, p_session: s.id,
            p_amount: Number(conv ? conv.amount_total : s.amount_total),
            p_currency: String(conv ? conv.source_currency : s.currency ?? ""),
          }),
        });
        if (!res.ok) throw new Error(`gg db ${res.status}: ${await res.text()}`);
        const gg = await res.json();
        if (!gg.granted) console.warn(`stripe-webhook: gift payment ${s.id} not granted: ${JSON.stringify(gg)}`);
        return new Response(JSON.stringify({ received: true, gg }), { headers: { "Content-Type": "application/json" } });
      }

      const companyId = s.metadata?.company_id ?? s.client_reference_id ?? null;

      // Paid, and paid for a seat: the full seat price, in the seat's
      // currency. A smaller amount is a payment for something else on the
      // shared account that happens to name a company — acknowledged (200,
      // so Stripe stops retrying) but never activating a seat. Logged so a
      // genuine mismatch is visible rather than silent.
      // With Adaptive Pricing a buyer may pay in their own currency; the price
      // set on the link (CHF) is then in currency_conversion, exactly as in
      // the group-gift branch above. Without this a seat paid in EUR or USD
      // was refused as "not a seat".
      const seatConv = s.currency_conversion;
      const amount = Number(seatConv ? seatConv.amount_total : s.amount_total);
      const currency = String((seatConv ? seatConv.source_currency : s.currency) ?? "").toLowerCase();
      const paidForSeat = s.payment_status === "paid"
        && Number.isFinite(amount) && amount >= SEAT_MIN_AMOUNT
        && currency === SEAT_CURRENCY;

      if (companyId && s.payment_status === "paid" && !paidForSeat) {
        console.warn(
          `stripe-webhook: paid session ${s.id} for company ${companyId} is not a seat ` +
          `(amount=${amount} ${currency}, need >=${SEAT_MIN_AMOUNT} ${SEAT_CURRENCY}); not activating`,
        );
      }

      // A company id is a uuid. Anything else is another product's reference
      // on the shared account; sent to PostgREST it would fail with 400, the
      // function would answer 500 and Stripe would retry it for three days.
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
        .test(String(companyId ?? ""));
      if (companyId && paidForSeat && !isUuid) {
        console.warn(`stripe-webhook: paid session ${s.id} names "${companyId}", not a company id; not activating`);
      }

      if (companyId && paidForSeat && isUuid) {
        // A paid takeover carries the id of a ceo_takeovers intent instead of
        // a company id. apply_ceo_takeover() answers 'none' for anything that
        // is not an intent, and the seat is then activated as before.
        const tk = await fetch(`${SUPABASE_URL}/rest/v1/rpc/apply_ceo_takeover`, {
          method: "POST",
          headers: {
            "apikey": SERVICE_KEY,
            "Authorization": `Bearer ${SERVICE_KEY}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ p_id: companyId, p_session: s.id ?? null }),
        });
        if (!tk.ok) throw new Error(`takeover db ${tk.status}: ${await tk.text()}`);
        const outcome = await tk.json();
        if (outcome !== "none") {
          console.log(`stripe-webhook: takeover ${companyId} -> ${outcome}`);
          return new Response(JSON.stringify({ received: true, takeover: outcome }), {
            headers: { "Content-Type": "application/json" },
          });
        }

        // seat_number and activated_at are set by the trigger on the way in,
        // so the number reflects the order money actually landed.
        await patchCompany(companyId, {
          seat_status: "active",
          paid_at: new Date().toISOString(),
          stripe_session_id: s.id ?? null,
        });
      }
    }
  } catch (e) {
    // 500 asks Stripe to retry, which is what we want if the database blinked.
    console.error("stripe-webhook:", (e as Error).message);
    return new Response("retry", { status: 500 });
  }

  return new Response(JSON.stringify({ received: true }), {
    headers: { "Content-Type": "application/json" },
  });
});
