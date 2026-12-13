// gift.ceo — every language at an address of its own.
//
// The public pages exist once per language: English at the root (/, /demo.html
// …), every other language under its code (/fr/, /fr/demo.html …). The copies
// are written by tools/build-languages.mjs with the wording already in place,
// so a search engine reads each language without running a script.
//
// Shared by both runtimes (assets/gg.js and assets/app.js), which each hand
// over their own list of language codes.

// The pages that have a copy per language. Everything else (organiser,
// contributor, recipient, album, sign-in, dashboard, admin, terms, privacy)
// lives at the root only and carries the language as ?lang= or not at all.
export const PUBLIC_PAGES = ["", "demo.html", "create.html", "pack.html", "register.html"];

// "/fr/demo.html" for French, "/demo.html" for English; "" is the home page.
export const pathFor = (code, page) => (code === "en" ? "/" : "/" + code + "/") + page;

// Which public page a path is, and in which language its address is:
// { lang: "fr", page: "demo.html" }, { lang: null, page: "" } for the English
// root, or null for anything that is not a public page.
export function pageOf(pathname, codes) {
  const m = /^\/(?:([a-z]{2})\/)?([^/]*)$/.exec(pathname);
  if (!m) return null;
  const page = m[2] === "index.html" ? "" : m[2];
  if (!PUBLIC_PAGES.includes(page)) return null;
  if (m[1] && (m[1] === "en" || !codes.has(m[1]))) return null;
  return { lang: m[1] || null, page };
}

// An old link with ?lang=xx on an English public address goes to the address
// of that language, keeping the rest of the query and the #fragment. Returns
// the target, or null when there is nothing to do.
export function legacyTarget(loc, codes) {
  const here = pageOf(loc.pathname, codes);
  if (!here || here.lang) return null;
  const q = new URLSearchParams(loc.search);
  const code = q.get("lang");
  if (!code || code === "en" || !codes.has(code)) return null;
  q.delete("lang");
  const rest = q.toString();
  return pathFor(code, here.page) + (rest ? "?" + rest : "") + loc.hash;
}

// A link to another page of the site, in language `code`: a public page goes
// to its address in that language, any other page keeps ?lang=.
export function linkIn(href, code, base, codes) {
  const u = new URL(href, base);
  if (u.origin !== new URL(base).origin) return href;
  const m = /^\/(?:([a-z]{2})\/)?([^/]*)$/.exec(u.pathname);
  const page = m && (m[2] === "index.html" ? "" : m[2]);
  if (m && (!m[1] || codes.has(m[1])) && PUBLIC_PAGES.includes(page)) {
    u.searchParams.delete("lang");
    return pathFor(code, page) + u.search + u.hash;
  }
  u.searchParams.set("lang", code);
  return u.pathname + u.search + u.hash;
}
