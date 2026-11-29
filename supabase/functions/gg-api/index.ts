// gg-api — Supabase (Deno) adapter for core.js: the group-gift API.
//
// Deploy with JWT verification OFF: there are no accounts. Every route checks
// its own unguessable token (see core.js), and payments are confirmed only by
// the signed Stripe webhook (stripe-webhook, branch "Group gifts").
//
// Payments use two public Stripe Payment Links on the rotabo.app account, so
// no Stripe secret key exists in this function. Their URLs are public by
// design; GG_LINK_REVEAL / GG_LINK_PACK override them without a redeploy.
//
// Reads SUPABASE_DB_URL, which the platform provides to every function.

import postgres from "https://deno.land/x/postgresjs@v3.4.5/mod.js";
import { createApi, paymentLinkProvider } from "./core.js";

const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 4 });
const db = { query: async (text: string, params: unknown[] = []) => ({ rows: await sql.unsafe(text, params as never[]) }) };

const handle = createApi({
  db,
  stripe: paymentLinkProvider({
    reveal: Deno.env.get("GG_LINK_REVEAL") ?? "https://buy.stripe.com/6oUcMY6sS9R31ee3G40co0x",
    pack: Deno.env.get("GG_LINK_PACK") ?? "https://buy.stripe.com/aFa6oAaJ8e7j4qq2C00co0y",
  }, { mode: "live" }),
  // This function's own /webhook route is not registered with Stripe; the
  // existing stripe-webhook function confirms gift payments. Left without a
  // secret, the route refuses every delivery.
  webhookSecret: "",
  siteOrigin: Deno.env.get("GG_SITE_ORIGIN") ?? "https://gift.ceo",
  allowOrigins: ["https://www.gift.ceo", ...(Deno.env.get("GG_ALLOW_ORIGINS") ?? "").split(",").filter(Boolean)],
});

Deno.serve((req) => {
  const path = new URL(req.url).pathname.replace(/^.*\/gg-api/, "") || "/";
  return handle(req, path);
});
