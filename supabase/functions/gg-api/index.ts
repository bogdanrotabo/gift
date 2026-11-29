// gg-api — Supabase (Deno) adapter for core.js. NOT deployed: this lives on the
// preview branch until the owner decides to ship the group-gift product.
//
// Secrets it reads (Supabase → Edge Functions → Secrets), none of which are
// in this repository:
//   SUPABASE_DB_URL            provided by the platform
//   GG_STRIPE_SECRET_KEY       sk_test_… while testing
//   GG_STRIPE_WEBHOOK_SECRET   signing secret of a webhook endpoint that points
//                              at …/functions/v1/gg-api/webhook
//   GG_SITE_ORIGIN             https://gift.ceo in production
//   GG_ALLOW_LIVE              "1" only on the day real charges are wanted
//
// It deliberately does not reuse STRIPE_WEBHOOK_SECRET or touch the existing
// stripe-webhook function: the 10,000 CHF seats keep their own door.

import postgres from "https://deno.land/x/postgresjs@v3.4.5/mod.js";
import { createApi, stripeProvider } from "./core.js";

const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 4 });
const db = { query: async (text: string, params: unknown[] = []) => ({ rows: await sql.unsafe(text, params as never[]) }) };

const handle = createApi({
  db,
  stripe: stripeProvider(Deno.env.get("GG_STRIPE_SECRET_KEY") ?? "", { allowLive: Deno.env.get("GG_ALLOW_LIVE") === "1" }),
  webhookSecret: Deno.env.get("GG_STRIPE_WEBHOOK_SECRET") ?? "",
  siteOrigin: Deno.env.get("GG_SITE_ORIGIN") ?? "https://gift.ceo",
  allowOrigins: (Deno.env.get("GG_ALLOW_ORIGINS") ?? "").split(",").filter(Boolean)
});

Deno.serve((req) => {
  const path = new URL(req.url).pathname.replace(/^.*\/gg-api/, "") || "/";
  return handle(req, path);
});
