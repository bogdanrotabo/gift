// admin-overview — everything the owner of the register can see, in one call.
//
// The gate is here and nowhere else. admin.html checks the signed-in address
// too, but only so it can show a polite refusal instead of an empty page: that
// check is decoration, trivially edited by anyone with a browser console. The
// real one is below, against the JWT Supabase verified, and it runs before a
// single row is read.
//
// Everything is read with the service role, because none of it is reachable
// otherwise: auth.users is not exposed through the API at all, and page_views
// has RLS on with no policy. That makes this function the only door, which is
// why it does nothing else.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY  = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY     = Deno.env.get("SUPABASE_ANON_KEY")!;
const SITE_URL     = Deno.env.get("SITE_URL") ?? "https://gift.ceo";

// Comma-separated, so a second administrator is a secret change and not a
// deploy. The default is the address that owns the project.
const ADMINS = (Deno.env.get("ADMIN_EMAILS") ?? "bogdan.tanase.ch@gmail.com")
  .split(",").map(s => s.trim().toLowerCase()).filter(Boolean);

const CORS = {
  "Access-Control-Allow-Origin": SITE_URL,
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });

// Views are aggregated in this function rather than in SQL. At the volumes a
// register like this sees, one pass over a bounded window is cheaper than the
// database objects the alternative needs; if the window ever fills, the cap
// below is the thing to replace with a grouped query, not the whole approach.
const VIEW_WINDOW_DAYS = 90;
const VIEW_ROW_CAP = 50000;

function tally(rows: Array<Record<string, any>>, key: string, limit = 12) {
  const counts = new Map<string, number>();
  for (const r of rows) {
    const v = r[key];
    if (!v) continue;
    counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([name, n]) => ({ name, n }));
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const auth = req.headers.get("Authorization") ?? "";
  if (!auth.startsWith("Bearer ")) return json({ error: "Sign in first." }, 401);

  const asUser = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: auth } },
    auth: { persistSession: false },
  });

  const { data: { user }, error: userErr } = await asUser.auth.getUser();
  if (userErr || !user) return json({ error: "Sign in first." }, 401);

  const email = (user.email ?? "").toLowerCase();
  if (!ADMINS.includes(email)) {
    // Deliberately not 404: the page exists, and pretending otherwise to the
    // one person who might legitimately be locked out helps nobody.
    console.error("admin-overview: refused", email);
    return json({ error: "This account is not an administrator." }, 403);
  }

  // Google only (owner's call, 2026-12-06: "only me, with my Gmail login").
  // The register's other sign-in is a magic link; the administrator's address
  // signed in that way is refused, so the way in is his Google account alone.
  //
  // Which providers the *account* has linked says nothing about how *this
  // session* was opened: the administrator's account has a Google identity,
  // so a magic link to the same address passed the old test. The session's
  // own record is the amr claim of the access token (already verified above
  // by getUser and by verify_jwt): an OAuth sign-in carries method "oauth".
  const providers = (user.app_metadata?.providers ?? []) as string[];
  const hasGoogle = providers.includes("google") ||
    (user.identities ?? []).some((i) => i.provider === "google");
  let amr: Array<{ method?: string }> = [];
  try {
    const part = auth.slice(7).split(".")[1] ?? "";
    const b64 = part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "=");
    amr = JSON.parse(atob(b64)).amr ?? [];
  } catch { amr = []; }
  const viaGoogle = hasGoogle && Array.isArray(amr) && amr.some((a) => a?.method === "oauth");
  if (!viaGoogle) {
    console.error("admin-overview: refused, not a Google sign-in");
    return json({ error: "Sign in with Google to open the admin." }, 403);
  }

  const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

  // ---------------------------------------------------------------- sign-ins
  // auth.users is the only place last_sign_in_at lives; profiles mirrors the
  // rest of it but is written on signup and never updated on return visits.
  // Paged through rather than taking the first 200: the page is meant to answer
  // "who has signed in", and a silently truncated list answers it wrongly and
  // looks right. The ceiling is there so a runaway cannot hang the request.
  const PAGE = 200, MAX_PAGES = 10;
  const accounts: Array<Record<string, any>> = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const { data, error: listErr } =
      await admin.auth.admin.listUsers({ page, perPage: PAGE });
    if (listErr) return json({ error: listErr.message }, 500);
    const batch = data?.users ?? [];
    accounts.push(...batch);
    if (batch.length < PAGE) break;
  }

  const people = accounts.map(u => ({
    email: u.email ?? null,
    name: u.user_metadata?.full_name ?? null,
    hd: u.user_metadata?.hd ?? u.user_metadata?.custom_claims?.hd ?? null,
    provider: u.app_metadata?.provider ?? null,
    created_at: u.created_at ?? null,
    last_sign_in_at: u.last_sign_in_at ?? null,
  })).sort((a, b) =>
    String(b.last_sign_in_at ?? "").localeCompare(String(a.last_sign_in_at ?? "")));

  // ----------------------------------------------------------------- seats
  const { data: companies } = await admin
    .from("companies")
    .select("id,name,domain,country,seat_status,seat_number,paid_at,stripe_session_id,created_at")
    .order("created_at", { ascending: false });

  const { data: ceos } = await admin
    .from("ceos")
    .select("company_id,display_name,is_current,ceo_declared_at")
    .eq("is_current", true);

  const { count: giftCount } = await admin
    .from("gifts").select("id", { count: "exact", head: true });

  // ---------------------------------------------------------------- accounts
  // Everyone in auth.users, with what each one has. Signing in creates an
  // account (and the owner gets a "new sign-up" email), but leaves no row in
  // companies, ceos or gifts until the person does something; the Accounts
  // tab is where those people show up (owner's report on rotabo, 2026-12-06).
  // Read in pages so db.max_rows cannot silently cut a table short.
  async function all(table: string, cols: string, order: string) {
    const out: Array<Record<string, any>> = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await admin.from(table).select(cols)
        .order(order, { ascending: true }).range(from, from + 999);
      if (error) throw new Error(`${table}: ${error.message}`);
      out.push(...((data ?? []) as Array<Record<string, any>>));
      if (!data || data.length < 1000) break;
    }
    return out;
  }
  let profiles: Array<Record<string, any>>, allCeos: Array<Record<string, any>>,
      allGifts: Array<Record<string, any>>;
  try {
    [profiles, allCeos, allGifts] = await Promise.all([
      all("profiles", "user_id,hd,full_name", "user_id"),
      all("ceos", "id,user_id,company_id,is_current", "id"),
      all("gifts", "id,ceo_id", "id"),
    ]);
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
  const profileOf = new Map(profiles.map(p => [p.user_id, p]));
  const companyByDomain = new Map((companies ?? [])
    .filter(c => c.domain).map(c => [String(c.domain).toLowerCase(), c]));
  const companyById = new Map((companies ?? []).map(c => [c.id, c]));
  const giftsByCeo = new Map<string, number>();
  for (const g of allGifts) {
    if (g.ceo_id) giftsByCeo.set(g.ceo_id, (giftsByCeo.get(g.ceo_id) ?? 0) + 1);
  }

  const accountRows = accounts.map(u => {
    const meta = u.user_metadata ?? {};
    const prof = profileOf.get(u.id);
    const domain = String(prof?.hd ?? meta.hd ?? meta.custom_claims?.hd ?? "").toLowerCase() || null;
    const company = domain ? companyByDomain.get(domain) : undefined;
    const mine = allCeos.filter(c => c.user_id === u.id);
    const current = mine.find(c => c.is_current);
    const providers = (u.app_metadata?.providers ??
      [u.app_metadata?.provider].filter(Boolean)) as string[];
    return {
      id: u.id,
      email: u.email ?? null,
      name: meta.full_name ?? meta.name ?? prof?.full_name ?? null,
      providers,
      domain,
      created_at: u.created_at ?? null,
      last_sign_in_at: u.last_sign_in_at ?? null,
      // The seat belongs to the domain, not the person: a colleague's seat
      // shows here too, which is what this person can act on.
      company: company ? { name: company.name, seat_status: company.seat_status } : null,
      ceo_of: current ? (companyById.get(current.company_id)?.name ?? "—") : null,
      gifts: mine.reduce((n, c) => n + (giftsByCeo.get(c.id) ?? 0), 0),
      ceo_ever: mine.length > 0,
    };
  }).sort((a, b) => String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")));

  const weekAgo = Date.now() - 7 * 864e5;
  const nothingYet = (a: typeof accountRows[number]) => !a.company && !a.ceo_ever && !a.gifts;

  // ----------------------------------------------------------------- traffic
  const since = new Date(Date.now() - VIEW_WINDOW_DAYS * 864e5).toISOString();
  const { data: views } = await admin
    .from("page_views")
    .select("path,ref_host,country,tz,created_at")
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(VIEW_ROW_CAP);

  const rows = views ?? [];
  const byDay = new Map<string, number>();
  for (const r of rows) {
    const d = String(r.created_at).slice(0, 10);
    byDay.set(d, (byDay.get(d) ?? 0) + 1);
  }

  // Compared as instants, not as strings. PostgREST renders a timestamptz as
  // "...T10:55:13.607889+00:00" while Date.toISOString() gives
  // "...T10:55:13.607Z": same moment, different spelling, and lexically the
  // first sorts *before* the second because '8' < 'Z'. Rows landing in the
  // same second as the cutoff were being dropped.
  const day = (n: number) => {
    const cutoff = Date.now() - n * 864e5;
    return rows.filter(r => Date.parse(r.created_at) >= cutoff).length;
  };

  return json({
    as_of: new Date().toISOString(),
    people,
    // Group gifts (gg_*) are made without an account, so they cannot be
    // counted per person and are not part of "what they have".
    accounts: accountRows,
    accounts_stats: {
      total: accountRows.length,
      nothing_yet: accountRows.filter(nothingYet).length,
      with_seat: accountRows.filter(a => a.company).length,
      ceos: accountRows.filter(a => a.ceo_of).length,
      last_7_days: accountRows.filter(a =>
        a.created_at && Date.parse(a.created_at) > weekAgo).length,
    },
    seats: {
      companies: companies ?? [],
      ceos: ceos ?? [],
      gifts: giftCount ?? 0,
      paid: (companies ?? []).filter(c => c.paid_at).length,
      active: (companies ?? []).filter(c => c.seat_status === "active").length,
    },
    traffic: {
      window_days: VIEW_WINDOW_DAYS,
      capped: rows.length >= VIEW_ROW_CAP,
      total: rows.length,
      today: day(1),
      last_7: day(7),
      last_30: day(30),
      by_day: [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([d, n]) => ({ d, n })),
      paths: tally(rows, "path"),
      // Two different questions. A time zone is where somebody is; a browser
      // region is what language they have set, which is often somewhere else
      // entirely. The panel labels them apart rather than blending them.
      zones: tally(rows, "tz"),
      countries: tally(rows, "country"),
      referrers: tally(rows, "ref_host"),
      // The most recent views one by one, for the Visits tab (owner's call,
      // 2026-12-06: who came, when and from where). Already newest first.
      recent: rows.slice(0, 300).map(r => ({
        at: r.created_at, path: r.path, country: r.country, tz: r.tz, ref: r.ref_host,
      })),
    },
  });
});
