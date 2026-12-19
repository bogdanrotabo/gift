#!/usr/bin/env node
/*
 * Every language at an address of its own.
 *
 *   node tools/build-languages.mjs           writes /<code>/*.html, the root hreflang and sitemap.xml
 *   node tools/build-languages.mjs --check   exits 1 if any of them is stale
 *
 * The site carries 38 dictionaries, but until 13 December 2026 they were
 * applied only in the browser, behind ?lang=xx, under a canonical that always
 * named the English address. The hreflang tags pointed at ?lang= addresses
 * the canonical disowned, so a search engine indexed English and nothing else.
 *
 * This writes the five public pages -- home, sample gift, create, Company
 * Pack and the CEO register -- into each language other than English:
 *
 *   /fr/  /fr/demo.html  /fr/create.html  /fr/pack.html  /fr/register.html   ... x 37
 *
 * Each copy is the root page with its dictionary already applied, the way
 * the browser applies it (data-i18n as text, data-i18n-attr, data-i18n-vars,
 * data-i18n-content; data-i18n-placeholder and data-i18n-label on the
 * register), with <html lang dir>, its own title, description, og:title,
 * og:description, og:locale, canonical and og:url, and links to the other
 * public pages kept in the language. English stays at the root, and is the
 * x-default. hreflang (every language plus x-default) is in the <head> of
 * every public page, root and copies alike, and in sitemap.xml; both name the
 * same addresses. The browser side (path language wins, picker moves between
 * addresses, ?lang=xx redirects) is assets/langpath.js.
 *
 * Terms and privacy are English only (English is the binding text), so they
 * have no copies. Private pages (organiser, contributor, recipient, album,
 * sign-in, dashboard, admin) never get copies and keep ?lang=.
 *
 * Order, after changing a public page, its script or a dictionary:
 *   cd tools
 *   node build-pages.mjs        # the shared <head> block of the group-gift pages
 *   node build-languages.mjs    # then the copies, made from the root pages as they are on disk
 * Never edit a copy under /<code>/: it is overwritten.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { CODES, RTL, PAGES, address, hreflang } from "./languages.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const CHECK = process.argv.includes("--check");
const read = f => readFileSync(join(root, f), "utf8");

// The lists must agree with what is served, or a copy would be missing.
for (const dir of ["locales", "locales/gg"]) {
  const onDisk = readdirSync(join(root, dir)).filter(f => f.endsWith(".json")).map(f => f.slice(0, -5)).sort();
  if (onDisk.join() !== [...CODES].sort().join()) { console.error(`build-languages: tools/languages.mjs CODES and /${dir} disagree.`); process.exit(2); }
}
const browserPages = [...read("assets/langpath.js").match(/PUBLIC_PAGES = \[([^\]]*)\]/)[1].matchAll(/"([^"]*)"/g)].map(m => m[1]);
if (browserPages.join() !== PAGES.map(p => p.page).join()) { console.error("build-languages: PAGES here and PUBLIC_PAGES in assets/langpath.js disagree."); process.exit(2); }

// og:locale wants language_TERRITORY.
const OG = {
  en: "en_US", it: "it_IT", ro: "ro_RO", es: "es_ES", fr: "fr_FR", de: "de_DE", pt: "pt_PT",
  zh: "zh_CN", ar: "ar_AR", ja: "ja_JP", ko: "ko_KR", ru: "ru_RU", ms: "ms_MY", hi: "hi_IN",
  sw: "sw_KE", vi: "vi_VN", th: "th_TH", id: "id_ID", tr: "tr_TR", bn: "bn_BD", ur: "ur_PK",
  bg: "bg_BG", cs: "cs_CZ", hr: "hr_HR", da: "da_DK", et: "et_EE", fi: "fi_FI", el: "el_GR",
  ga: "ga_IE", lv: "lv_LV", lt: "lt_LT", hu: "hu_HU", mt: "mt_MT", nl: "nl_NL", pl: "pl_PL",
  sk: "sk_SK", sl: "sl_SI", sv: "sv_SE",
};

const dig = (src, key) => key.split(".").reduce((o, k) => (o == null ? undefined : o[k]), src);
const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escAttr = s => esc(s).replace(/"/g, "&quot;");
const unesc = s => String(s).replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

// The same lookup as t() in the browser: the reader's language, then English,
// then the key itself. Names dropped into a sentence are wrapped in Unicode
// isolates, exactly as assets/gg.js does.
function translator(dict, en, kind) {
  let missing = 0;
  const iso = v => "⁨" + v + "⁩";
  const t = (key, vars) => {
    let v = dig(dict, key);
    if (typeof v !== "string") { v = dig(en, key); missing++; }
    if (typeof v !== "string") return key;
    if (!vars || kind !== "gg") return v;
    return v.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? (vars["raw_" + k] ? String(vars[k]) : iso(vars[k])) : m));
  };
  return { t, missing: () => missing };
}

// Script, style and comment bodies are left alone: what is written there is
// code or notes, and the browser's querySelectorAll never reaches into them.
function maskedRanges(s) {
  const ranges = [];
  const re = /<script\b[\s\S]*?<\/script>|<style\b[\s\S]*?<\/style>|<!--[\s\S]*?-->/gi;
  let m;
  while ((m = re.exec(s))) ranges.push([m.index, m.index + m[0].length]);
  return ranges;
}
const inside = (ranges, i) => ranges.some(([a, b]) => i >= a && i < b);

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
const TAG = /<([a-zA-Z][\w-]*)((?:\s+[\w:-]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*(\/?)>/g;

function attrOf(tag, name) {
  const m = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`).exec(tag);
  return m ? unesc(m[2] !== undefined ? m[2] : m[3]) : undefined;
}
function setAttr(tag, name, value) {
  const re = new RegExp(`(\\s${name}\\s*=\\s*)("[^"]*"|'[^']*')`);
  if (re.test(tag)) return tag.replace(re, (_, a) => `${a}"${escAttr(value)}"`);
  return tag.replace(/\s*(\/?)>$/, (_, slash) => ` ${name}="${escAttr(value)}"${slash ? " /" : ""}>`);
}

// The end of the element whose opening tag ends at `from`.
function closing(s, name, from, ranges) {
  const re = new RegExp(`<(/?)${name}\\b[^>]*>`, "gi");
  re.lastIndex = from;
  let depth = 1, m;
  while ((m = re.exec(s))) {
    if (inside(ranges, m.index)) continue;
    if (m[1]) { if (--depth === 0) return m.index; }
    else if (!m[0].endsWith("/>")) depth++;
  }
  throw Error(`unclosed <${name}> at ${from}`);
}

function translateBody(s, t) {
  const ranges = maskedRanges(s);
  const tags = [];
  let m;
  TAG.lastIndex = 0;
  while ((m = TAG.exec(s))) {
    if (inside(ranges, m.index) || !/\sdata-i18n/.test(m[0])) continue;
    tags.push({ start: m.index, end: m.index + m[0].length, tag: m[0], name: m[1].toLowerCase() });
  }
  // Last to first, so every earlier offset still holds.
  for (const x of tags.reverse()) {
    let open = x.tag;
    let vars;
    try { const v = attrOf(open, "data-i18n-vars"); vars = v ? JSON.parse(v) : undefined; } catch (e) { vars = undefined; }
    const pairs = attrOf(open, "data-i18n-attr");
    if (pairs) for (const pair of pairs.split(";")) {
      const [attr, key] = pair.split(":");
      if (attr && key) open = setAttr(open, attr.trim(), t(key.trim(), vars));
    }
    const ph = attrOf(open, "data-i18n-placeholder");
    if (ph) open = setAttr(open, "placeholder", t(ph));
    const label = attrOf(open, "data-i18n-label");
    if (label) open = setAttr(open, "aria-label", t(label));
    const content = attrOf(open, "data-i18n-content");
    if (content) open = setAttr(open, "content", t(content));
    const key = attrOf(open, "data-i18n");
    if (key && !VOID.has(x.name)) {
      const cStart = closing(s, x.name, x.end, ranges);
      s = s.slice(0, x.start) + open + esc(t(key, vars)) + s.slice(cStart);
    } else {
      s = s.slice(0, x.start) + open + s.slice(x.end);
    }
  }
  return s;
}

function setMeta(s, re, value, file) {
  if (!re.test(s)) throw Error(`${file}: no ${re}`);
  return s.replace(re, (_, a, b) => a + escAttr(value) + b);
}

// Replaces the run of hreflang lines, or puts one after the canonical.
function withHreflang(s, page) {
  const block = hreflang(page);
  if (/<link rel="alternate" hreflang=/.test(s)) {
    return s.replace(/<link rel="alternate" hreflang="[^"]*" href="[^"]*">(?:\n<link rel="alternate" hreflang="[^"]*" href="[^"]*">)*/, () => block);
  }
  return s.replace(/(<link rel="canonical" href="[^"]*">\n)/, (all) => all + block + "\n");
}

function head(s, code, p, t) {
  const file = `${code}/${p.file}`;
  const dir = RTL.includes(code) ? "rtl" : "ltr";
  if (code !== "en") s = s.replace(/<html lang="en"/, `<html lang="${code}" dir="${dir}"`);

  let title, desc;
  if (p.kind === "gg") {
    const key = /<html[^>]*\sdata-title="([^"]+)"/.exec(s)[1];
    title = key === "meta.title" ? t(key) : `${t(key)} · gift.ceo`;
    desc = t(/<meta name="description" data-i18n-content="([^"]+)"/.exec(s)[1]);
  } else {
    title = t("meta.title");
    desc = t("meta.description");
  }
  s = s.replace(/<title>[^<]*<\/title>/, () => `<title>${esc(title)}</title>`);
  s = setMeta(s, /(<meta name="description"[^>]*\scontent=")[^"]*(")/, desc, file);
  s = setMeta(s, /(<meta property="og:title" content=")[^"]*(")/, title, file);
  s = setMeta(s, /(<meta property="og:description" content=")[^"]*(")/, desc, file);
  if (/<meta name="twitter:title"/.test(s)) s = setMeta(s, /(<meta name="twitter:title" content=")[^"]*(")/, title, file);
  if (/<meta name="twitter:description"/.test(s)) s = setMeta(s, /(<meta name="twitter:description" content=")[^"]*(")/, desc, file);
  if (/<meta property="og:image:alt"/.test(s)) s = setMeta(s, /(<meta property="og:image:alt" content=")[^"]*(")/, title, file);
  if (/<meta name="twitter:image:alt"/.test(s)) s = setMeta(s, /(<meta name="twitter:image:alt" content=")[^"]*(")/, title, file);
  s = /<meta property="og:locale"/.test(s)
    ? setMeta(s, /(<meta property="og:locale" content=")[^"]*(")/, OG[code], file)
    : s.replace(/(<meta property="og:type" content="[^"]*">\n)/, (all) => `${all}<meta property="og:locale" content="${OG[code]}">\n`);
  s = setMeta(s, /(<meta property="og:url" content=")[^"]*(")/, address(code, p.page), file);
  s = setMeta(s, /(<link rel="canonical" href=")[^"]*(")/, address(code, p.page), file);
  if (p.file === "index.html") {
    const data = { "@context": "https://schema.org", "@type": "WebSite", name: "gift.ceo",
      url: address("en", ""), inLanguage: CODES, description: desc };
    s = s.replace(/<script type="application\/ld\+json" id="gift-site">.*?<\/script>\n/g, "");
    s = s.replace("</head>", () => '<script type="application/ld+json" id="gift-site">' +
      JSON.stringify(data).replaceAll("<", "\\u003c") + '</script>\n</head>');
  }
  return s;
}

// Links between the public pages stay in the language being read; a
// data-keep-lang link to a private page carries ?lang=, as the browser would.
const PUBLIC = new Set(PAGES.map(p => p.page));
function relink(s, code) {
  const ranges = maskedRanges(s);
  return s.replace(/<a\b[^>]*>/g, (tag, offset) => {
    if (inside(ranges, offset)) return tag;
    const href = attrOf(tag, "href");
    if (!href || !href.startsWith("/") || href.startsWith("//")) return tag;
    const u = new URL(href, "https://gift.ceo");
    const page = u.pathname === "/" || u.pathname === "/index.html" ? "" : u.pathname.slice(1);
    if (PUBLIC.has(page)) {
      u.searchParams.delete("lang");
      return setAttr(tag, "href", (code === "en" ? "/" : `/${code}/`) + page + u.search + u.hash);
    }
    if (/\sdata-keep-lang\b/.test(tag)) {
      u.searchParams.set("lang", code);
      return setAttr(tag, "href", u.pathname + u.search + u.hash);
    }
    return tag;
  });
}

const BANNER = (code, file) =>
  `<!-- GENERATED FILE. Do not edit.\n     /${code}/${file} is ${file} in this language, written by tools/build-languages.mjs.\n     Change ${file} or its locale file, then run: node tools/build-pages.mjs && node tools/build-languages.mjs -->`;

const outputs = new Map();
const report = [];
const dicts = { gg: {}, app: {} };
for (const code of CODES) {
  dicts.gg[code] = JSON.parse(read(`locales/gg/${code}.json`));
  dicts.app[code] = JSON.parse(read(`locales/${code}.json`));
}

for (const p of PAGES) {
  // The root page keeps everything it has, with hreflang naming the real
  // addresses (build-pages.mjs writes the same lines for the group-gift pages).
  const english = translator(dicts[p.kind].en, dicts[p.kind].en, p.kind);
  const rootHtml = head(withHreflang(read(p.file), p.page), "en", p, english.t);
  outputs.set(p.file, rootHtml);
  for (const code of CODES) {
    if (code === "en") continue;
    const tr = translator(dicts[p.kind][code], dicts[p.kind].en, p.kind);
    let s = rootHtml.replace(/^<!DOCTYPE html>\n/i, () => "<!DOCTYPE html>\n" + BANNER(code, p.file) + "\n");
    s = translateBody(s, tr.t);
    s = relink(head(s, code, p, tr.t), code);
    outputs.set(`${code}/${p.file}`, s);
    if (tr.missing()) report.push(`${code}/${p.file}: ${tr.missing()} lookups fell back to English`);
  }
}

// The sitemap: every public address with all its alternates, then the pages
// that exist in one language only, as they were.
const old = read("sitemap.xml");
const urls = [...old.matchAll(/<url>\s*<loc>([^<]+)<\/loc>([\s\S]*?)<\/url>/g)]
  .map(m => ({ loc: m[1], meta: m[2].replace(/\s*<xhtml:link[^>]*>/g, "").replace(/\s+$/, "") }));
const metaOf = Object.fromEntries(urls.map(u => [u.loc, u.meta]));
const isOurs = loc => PAGES.some(p => CODES.some(c => loc === address(c, p.page)));
const entries = [];
for (const p of PAGES) {
  const alternates = CODES.map(c => `\n    <xhtml:link rel="alternate" hreflang="${c}" href="${address(c, p.page)}"/>`).join("")
    + `\n    <xhtml:link rel="alternate" hreflang="x-default" href="${address("en", p.page)}"/>`;
  const meta = metaOf[address("en", p.page)] || "";
  for (const code of ["en", ...CODES.filter(c => c !== "en")]) {
    entries.push(`  <url>\n    <loc>${address(code, p.page)}</loc>${meta}${alternates}\n  </url>`);
  }
}
const keep = urls.filter(u => !isOurs(u.loc)).map(u => `  <url>\n    <loc>${u.loc}</loc>${u.meta}\n  </url>`);
outputs.set("sitemap.xml", '<?xml version="1.0" encoding="UTF-8"?>\n'
  + '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"\n        xmlns:xhtml="http://www.w3.org/1999/xhtml">\n'
  + entries.concat(keep).join("\n") + "\n</urlset>\n");

const stale = [];
for (const [path, s] of outputs) {
  const full = join(root, path);
  const now = existsSync(full) ? readFileSync(full, "utf8") : null;
  if (now === s) continue;
  stale.push(path);
  if (!CHECK) { mkdirSync(dirname(full), { recursive: true }); writeFileSync(full, s); }
}
for (const r of report) console.log("build-languages: " + r);
if (CHECK && stale.length) {
  console.error(`build-languages: ${stale.length} file(s) stale, e.g. ${stale.slice(0, 3).join(", ")}. Run: cd tools && node build-pages.mjs && node build-languages.mjs`);
  process.exit(1);
}
console.log(`build-languages: ${CODES.length - 1} languages x ${PAGES.length} pages, sitemap with ${entries.length + keep.length} addresses${stale.length && !CHECK ? `, ${stale.length} written` : ""}.`);
