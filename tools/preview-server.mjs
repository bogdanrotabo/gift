// Local preview for the group-gift branch: the static site + the real gg-api
// core on a real Postgres (PGlite, in WebAssembly) + a SIMULATED Stripe.
//
//   node tools/preview-server.mjs            → http://localhost:4173
//
// The simulated Stripe is honest about what it is: its checkout page says
// "simulation", it moves no money, and it exists so the whole paid path
// (cancel, pay, webhook, duplicate webhook) can be exercised without any key.
// Its webhooks are signed with the same HMAC scheme as Stripe's and go through
// the same verification as real ones.
//
// Set GG_STRIPE_SECRET_KEY=sk_test_… (and GG_STRIPE_WEBHOOK_SECRET) in the
// environment to use the real Stripe test mode instead.

import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { createApi, stripeProvider, signStripe } from "../supabase/functions/gg-api/core.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");

const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png",
  ".jpg": "image/jpeg", ".webp": "image/webp", ".avif": "image/avif", ".woff2": "font/woff2", ".mp4": "video/mp4",
  ".vtt": "text/vtt; charset=utf-8", ".pdf": "application/pdf", ".txt": "text/plain; charset=utf-8", ".xml": "application/xml"
};
// Never served, even in preview: tooling, schema, git.
const PRIVATE = /^\/(tools|supabase|\.git|\.github|node_modules)(\/|$)/;

export async function startPreview({ port = 4173, dataDir = null, quiet = false } = {}) {
  const db = dataDir ? new PGlite(dataDir) : new PGlite();
  for (const m of ["0013_group_gifts.sql", "0014_group_gifts_limits.sql"]) await db.exec(await fs.readFile(path.join(root, "supabase/migrations", m), "utf8"));

  let origin = `http://localhost:${port}`;
  const sessions = new Map();
  const realKey = process.env.GG_STRIPE_SECRET_KEY || "";
  const webhookSecret = process.env.GG_STRIPE_WEBHOOK_SECRET || "whsec_sim_" + randomBytes(24).toString("hex");

  const simulated = {
    mode: "simulated",
    async createSession(s) {
      const id = "cs_test_sim_" + randomBytes(16).toString("hex");
      sessions.set(id, { ...s, id });
      return { id, url: `${origin}/__stripe/pay/${id}` };
    }
  };
  const stripe = realKey ? stripeProvider(realKey) : simulated;
  let handle;
  const api = () => (handle ||= createApi({ db, stripe, webhookSecret, siteOrigin: origin }));

  // Deliver a signed checkout.session.completed, as Stripe would.
  async function deliver(sessionId, { eventId = "evt_sim_" + randomBytes(12).toString("hex"), type = "checkout.session.completed",
    amount, currency, secret = webhookSecret } = {}) {
    const s = sessions.get(sessionId) || {};
    const body = JSON.stringify({
      id: eventId, type,
      data: { object: { id: sessionId, payment_status: "paid", amount_total: amount ?? s.amount, currency: currency ?? s.currency, client_reference_id: s.reference } }
    });
    const res = await api()(new Request(origin + "/api/gg/webhook", {
      method: "POST", headers: { "stripe-signature": await signStripe(secret, body), "content-type": "application/json" }, body
    }), "/webhook");
    return { status: res.status, body: await res.json(), eventId };
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, origin);
      const p = decodeURIComponent(url.pathname);

      if (p.startsWith("/api/gg/") || p === "/api/gg") {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        const headers = new Headers();
        for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
        const r = await api()(new Request(origin + req.url, {
          method: req.method, headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : Buffer.concat(chunks)
        }), p.slice("/api/gg".length) || "/");
        res.writeHead(r.status, Object.fromEntries(r.headers));
        res.end(Buffer.from(await r.arrayBuffer()));
        return;
      }

      const pay = /^\/__stripe\/pay\/(cs_test_sim_[0-9a-f]+)(\/(complete|cancel))?$/.exec(p);
      if (pay) {
        const s = sessions.get(pay[1]);
        if (!s) { res.writeHead(404).end("unknown session"); return; }
        if (pay[3] === "cancel") { res.writeHead(303, { location: s.cancelUrl }).end(); return; }
        if (pay[3] === "complete") {
          await deliver(s.id);
          res.writeHead(303, { location: s.successUrl }).end();
          return;
        }
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
        res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>Simulated checkout</title>
<style>body{font:16px/1.5 system-ui,sans-serif;background:#f6f1e8;color:#202825;display:grid;place-items:center;min-height:100vh;margin:0}
main{background:#fff;border:1px solid #d9d2c3;border-radius:14px;padding:28px;max-width:420px;margin:16px}
.tag{display:inline-block;background:#ad8959;color:#fff;font-size:12px;letter-spacing:.08em;text-transform:uppercase;padding:3px 9px;border-radius:99px}
h1{font-size:22px;margin:14px 0 4px}.amt{font-size:34px;font-weight:700;margin:6px 0 18px}
button{font:inherit;padding:13px 18px;border-radius:10px;border:1px solid #183c33;cursor:pointer;width:100%;margin-top:10px}
.pay{background:#183c33;color:#fff}.no{background:#fff;color:#183c33}small{color:#5c655f;display:block;margin-top:16px}</style>
<main><span class="tag">Simulation · no money moves</span>
<h1>${s.name.replace(/</g, "&lt;")}</h1><div class="amt">${(s.amount / 100).toFixed(2)} ${s.currency.toUpperCase()}</div>
<form method="post" action="/__stripe/pay/${s.id}/complete"><button class="pay" id="sim-pay">Pay (simulated)</button></form>
<form method="post" action="/__stripe/pay/${s.id}/cancel"><button class="no" id="sim-cancel">Cancel and go back</button></form>
<small>This page stands in for Stripe Checkout in the local preview. Locale requested from Stripe: <b>${s.locale}</b>.
With a Stripe test key configured, the real hosted Checkout opens here instead.</small></main></html>`);
        return;
      }

      if (PRIVATE.test(p)) { res.writeHead(404).end("not found"); return; }
      let file = path.normalize(path.join(root, p));
      if (!file.startsWith(root)) { res.writeHead(400).end(); return; }
      let stat = await fs.stat(file).catch(() => null);
      if (stat && stat.isDirectory()) { file = path.join(file, "index.html"); stat = await fs.stat(file).catch(() => null); }
      let status = 200;
      if (!stat) { file = path.join(root, "404.html"); stat = await fs.stat(file); status = 404; }
      const type = MIME[path.extname(file).toLowerCase()] || "application/octet-stream";
      const headers = { "content-type": type, "cache-control": "no-cache", "accept-ranges": "bytes" };
      const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || "");
      if (range && status === 200) {
        // Range requests are what make seeking in the film work.
        const start = range[1] ? Number(range[1]) : 0;
        const end = range[2] ? Math.min(Number(range[2]), stat.size - 1) : stat.size - 1;
        const fh = await fs.open(file);
        const buf = Buffer.alloc(end - start + 1);
        await fh.read(buf, 0, buf.length, start);
        await fh.close();
        res.writeHead(206, { ...headers, "content-range": `bytes ${start}-${end}/${stat.size}`, "content-length": buf.length });
        res.end(buf);
        return;
      }
      res.writeHead(status, { ...headers, "content-length": stat.size });
      res.end(req.method === "HEAD" ? undefined : await fs.readFile(file));
    } catch (e) {
      if (!quiet) console.error(e);
      res.writeHead(500).end("error");
    }
  });

  await new Promise(r => server.listen(port, r));
  origin = `http://localhost:${server.address().port}`;
  handle = null;
  return {
    origin, db, server, deliver, sessions, webhookSecret, api: (req, p) => api()(req, p),
    close: async () => { await new Promise(r => server.close(r)); await db.close(); }
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.argv[2] || process.env.PORT || 4190);
  const p = await startPreview({ port, dataDir: path.join(here, ".preview-db") });
  console.log(`gift.ceo preview  ${p.origin}   payments: ${process.env.GG_STRIPE_SECRET_KEY ? "Stripe test mode" : "simulated"}`);
}
