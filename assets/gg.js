// gift.ceo — group gifts: shared runtime for the new pages.
// Languages, the picker, the API client, and a few helpers. No dependencies
// beyond the vendored QR encoder, which is loaded only when a QR is drawn.

import { mountShareBar } from "/assets/share.js?v=1";
import { mountVisits } from "/assets/visits.js?v=1";
import { pageOf, pathFor, legacyTarget, linkIn } from "/assets/langpath.js?v=1";

// Same 38 languages, same order and same native names as assets/app.js, so the
// two halves of the site offer one list. tools/tests/i18n.test.mjs fails if
// the two lists, the hreflang tags or the locale files ever drift apart.
export const LANGS = [
  ["en", "English"], ["it", "Italiano"], ["ro", "Română"], ["es", "Español"], ["fr", "Français"], ["de", "Deutsch"],
  ["pt", "Português"], ["zh", "中文"], ["ar", "العربية"], ["ja", "日本語"], ["ko", "한국어"], ["ru", "Русский"],
  ["ms", "Bahasa Melayu"], ["hi", "हिन्दी"], ["sw", "Kiswahili"], ["vi", "Tiếng Việt"], ["th", "ไทย"],
  ["id", "Bahasa Indonesia"], ["tr", "Türkçe"], ["bn", "বাংলা"], ["ur", "اردو"], ["bg", "Български"], ["cs", "Čeština"],
  ["hr", "Hrvatski"], ["da", "Dansk"], ["et", "Eesti"], ["fi", "Suomi"], ["el", "Ελληνικά"], ["ga", "Gaeilge"],
  ["lv", "Latviešu"], ["lt", "Lietuvių"], ["hu", "Magyar"], ["mt", "Malti"], ["nl", "Nederlands"], ["pl", "Polski"],
  ["sk", "Slovenčina"], ["sl", "Slovenščina"], ["sv", "Svenska"]
];
const CODES = new Set(LANGS.map(l => l[0]));
export const RTL = new Set(["ar", "ur"]);
const STORAGE_KEY = "giftceo.lang";   // shared with the CEO register pages
const V = "2";

export const API = ["localhost", "127.0.0.1"].includes(location.hostname)
  ? "/api/gg"
  : "https://api.gift.ceo/functions/v1/gg-api";

const cache = Object.create(null);
let dict = {};
export let lang = "en";

// The public page this is ({ lang, page }) or null for a private one. On
// /fr/demo.html the address says French, and that wins over everything else.
export const here = pageOf(location.pathname, CODES);

// The address in the path, then an explicit ?lang=, then the saved
// preference, then English.
export function pickLang() {
  if (here && here.lang) return here.lang;
  const q = new URLSearchParams(location.search).get("lang");
  if (q && CODES.has(q)) return q;
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && CODES.has(saved)) return saved;
  } catch (e) { /* storage may be denied */ }
  // The site opens in English for everyone (owner's decision). Another
  // language is one tap away in the picker, and is then remembered.
  return "en";
}

const dig = (src, key) => key.split(".").reduce((o, k) => (o == null ? undefined : o[k]), src);

// Names, numbers and links dropped into a sentence are wrapped in Unicode
// isolates (FSI … PDI), so "Markus" or "25" inside an Arabic or Urdu line
// cannot reorder the words around it.
const iso = v => "⁨" + v + "⁩";
function fill(str, vars) {
  if (!vars) return str;
  return str.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? (vars["raw_" + k] ? String(vars[k]) : iso(vars[k])) : m));
}
export function t(key, vars) {
  let v = dig(dict, key);
  if (typeof v !== "string") v = dig(cache.en, key);
  return typeof v === "string" ? fill(v, vars) : key;
}
// Plural: the locale file holds an object with the CLDR categories that
// language actually has (Arabic six, Polish four, Japanese one …).
export function tn(key, n) {
  let forms = dig(dict, key), code = lang;
  if (!forms || typeof forms !== "object") { forms = dig(cache.en, key) || {}; code = "en"; }
  let cat = "other";
  try { cat = new Intl.PluralRules(code).select(n); } catch (e) {}
  return fill(forms[cat] || forms.other || key, { n: fmtNum(n) });
}
// A string in a language other than the page's: the invitation is written in
// the language the organiser chose for the team.
export async function tIn(code, key, vars) {
  let d;
  try { d = await fetchDict(CODES.has(code) ? code : "en"); } catch (e) { d = cache.en || {}; }
  let v = dig(d, key);
  if (typeof v !== "string") v = dig(cache.en, key);
  return typeof v === "string" ? fill(v, vars) : key;
}
export const has = key => typeof dig(dict, key) === "string";

export function fmtNum(n) { try { return new Intl.NumberFormat(lang).format(n); } catch (e) { return String(n); } }
// Offers are priced in CHF everywhere; only the formatting follows the reader.
export function fmtCHF(cents) {
  try {
    return new Intl.NumberFormat(lang, { style: "currency", currency: "CHF", minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 }).format(cents / 100);
  } catch (e) { return "CHF " + (cents / 100); }
}
export function fmtDate(iso8601) {
  if (!iso8601) return "";
  const [y, m, d] = iso8601.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  try { return new Intl.DateTimeFormat(lang, { dateStyle: "long", timeZone: "UTC" }).format(date); } catch (e) { return iso8601; }
}

async function fetchDict(code) {
  if (cache[code]) return cache[code];
  const res = await fetch(`/locales/gg/${code}.json?v=${V}`);
  if (!res.ok) throw new Error("locale " + code);
  return (cache[code] = await res.json());
}

export function applyTranslations(root = document) {
  const vars = el => { try { return el.dataset.i18nVars ? JSON.parse(el.dataset.i18nVars) : undefined; } catch (e) { return undefined; } };
  root.querySelectorAll("[data-i18n]").forEach(el => { el.textContent = t(el.dataset.i18n, vars(el)); });
  root.querySelectorAll("[data-i18n-attr]").forEach(el => {
    for (const pair of el.dataset.i18nAttr.split(";")) {
      const [attr, key] = pair.split(":");
      if (attr && key) el.setAttribute(attr.trim(), t(key.trim(), vars(el)));
    }
  });
  if (root === document) {
    const key = document.documentElement.dataset.title;
    if (key) document.title = key === "meta.title" ? t(key) : `${t(key, titleVars)} · gift.ceo`;
    const d = document.querySelector('meta[name="description"][data-i18n-content]');
    if (d) d.setAttribute("content", t(d.dataset.i18nContent));
  }
}
let titleVars;
export function setTitleVars(v) { titleVars = v; applyTranslations(); }

// Switching language never reloads: the page, the scroll position and any
// half-filled form stay exactly as they were. Pages that render from data
// listen for "gg:lang" and redraw.
export async function setLang(code, { remember = true, url = true } = {}) {
  if (!CODES.has(code)) code = "en";
  try { dict = await fetchDict(code); }
  catch (e) { code = "en"; dict = await fetchDict("en"); }
  if (code !== "en" && !cache.en) await fetchDict("en").catch(() => {});
  lang = code;
  document.documentElement.lang = code;
  document.documentElement.dir = RTL.has(code) ? "rtl" : "ltr";
  if (remember) { try { localStorage.setItem(STORAGE_KEY, code); } catch (e) {} }
  if (url) {
    const u = new URL(location.href);
    if (here) {
      // A public page moves to the address of the new language, in place.
      u.searchParams.delete("lang");
      history.replaceState(history.state, "", pathFor(code, here.page) + u.search + u.hash);
    } else {
      u.searchParams.set("lang", code);
      history.replaceState(history.state, "", u.pathname + u.search + u.hash);
    }
  }
  applyTranslations();
  // Public pages are linked at their address in this language (/fr/demo.html),
  // private ones keep ?lang=.
  document.querySelectorAll("a[data-keep-lang]").forEach(a => {
    a.setAttribute("href", linkIn(a.getAttribute("href"), code, location.href, CODES));
  });
  document.dispatchEvent(new CustomEvent("gg:lang", { detail: { lang: code } }));
}

export const esc = s => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
export function el(html) { const tpl = document.createElement("template"); tpl.innerHTML = html.trim(); return tpl.content.firstElementChild; }
export const $ = (sel, root = document) => root.querySelector(sel);

const GLOBE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.7 3 2.7 15 0 18M12 3c-2.7 3-2.7 15 0 18"/></svg>';

// "Swiss made · Available worldwide", as on rotabo.app: a thin line under the
// masthead on every page. Always English, never translated. Idempotent, since
// the masthead is rebuilt on a language change.
export function mountOrigin(host) {
  if (!host || (host.nextElementSibling && host.nextElementSibling.classList.contains("top-origin"))) return;
  host.insertAdjacentHTML("afterend", `<div class="top-origin"><span lang="en" dir="ltr" translate="no"><img src="/flags/ch.png" width="16" height="16" alt="" decoding="async">Swiss made · Available worldwide</span></div>`);
  mountVisits(host.nextElementSibling);
}

export function mountChrome({ nav = "full" } = {}) {
  const head = $("header[data-chrome]");
  if (head) {
    head.className = "top";
    head.innerHTML = `
      <a class="brand" href="/" data-keep-lang aria-label="gift.ceo">gift<i>.</i>ceo</a>
      <nav aria-label="gift.ceo">
        ${nav === "full" ? `<a class="hide-s" href="/demo.html" data-keep-lang data-i18n="nav.demo"></a>
        <a class="hide-s" href="/#pricing" data-keep-lang data-i18n="nav.pricing"></a>` : ""}
        <button type="button" class="langbtn" aria-haspopup="dialog" data-i18n-attr="aria-label:nav.lang">${GLOBE}<span class="cur"></span></button>
      </nav>`;
    const dlg = el(`<dialog class="langs" aria-labelledby="langs-h">
      <header><h2 id="langs-h" data-i18n="nav.lang"></h2><button type="button" class="x" data-i18n-attr="aria-label:nav.close">×</button></header>
      <ul>${LANGS.map(([c, n]) => `<li><button type="button" lang="${c}" dir="${RTL.has(c) ? "rtl" : "ltr"}" data-code="${c}">${esc(n)}</button></li>`).join("")}</ul>
    </dialog>`);
    document.body.append(dlg);
    const btn = $(".langbtn", head);
    const mark = () => {
      $(".cur", btn).textContent = (LANGS.find(l => l[0] === lang) || LANGS[0])[1];
      dlg.querySelectorAll("button[data-code]").forEach(b => b.setAttribute("aria-current", String(b.dataset.code === lang)));
    };
    btn.addEventListener("click", () => { dlg.showModal(); (dlg.querySelector('[aria-current="true"]') || dlg.querySelector("button")).focus(); });
    $(".x", dlg).addEventListener("click", () => dlg.close());
    dlg.addEventListener("click", async e => {
      if (e.target === dlg) return dlg.close();
      const b = e.target.closest("button[data-code]");
      if (!b) return;
      dlg.close();
      await setLang(b.dataset.code);
      btn.focus();
    });
    document.addEventListener("gg:lang", mark);
    mark();
    mountOrigin(head);
  }
  const foot = $("footer[data-footer]");
  if (foot) {
    foot.className = "foot";
    const partners = here ? `<div class="foot-partners" dir="ltr" translate="no">
      <a href="https://topten.one/" target="_blank" rel="noopener noreferrer"><img src="/assets/topten-mark.svg" width="26" height="26" alt="" loading="lazy" decoding="async">TopTen.one</a>
      <a href="https://tanlas.ch/" target="_blank" rel="noopener noreferrer"><img src="/assets/tanlas-mark.svg" width="26" height="26" alt="" loading="lazy" decoding="async">Tanlas.ch</a>
    </div>` : "";
    foot.innerHTML = `<p class="swiss" lang="en" dir="ltr" translate="no"><img src="/flags/ch.png" alt="" width="16" height="16" decoding="async">Swiss made · Available worldwide</p>${partners}<div class="wrap"><span>gift.ceo · <a href="mailto:gift.ceo.support@gmail.com">gift.ceo.support@gmail.com</a></span>
      <span><a href="/register.html" data-keep-lang data-i18n="nav.register"></a> · <a href="/privacy.html" data-i18n="foot.privacy"></a> · <a href="/terms.html" data-i18n="foot.terms"></a></span></div>`;
  }
  mountShareBar({ t });
  applyTranslations();
}

export async function boot(opts) {
  // Never inside someone else's frame: an organiser page in a hidden iframe
  // could be clicked through (delete, replace link) without the owner seeing.
  if (window.top !== window.self) {
    document.documentElement.style.display = "none";
    try { window.top.location = window.self.location.href; } catch (e) {}
    throw new Error("framed");
  }
  // Old links (/demo.html?lang=fr) go to the address of their language.
  const target = legacyTarget(location, CODES);
  if (target) { location.replace(target); await new Promise(() => {}); }
  await setLang(pickLang(), { remember: false, url: false });
  mountChrome(opts);
  await setLang(lang, { remember: false, url: false });
  trackView();
}

// One line per page view in page_views, via the `track` function. The pages
// moved from app.js to this file on 29 Nov and the call was left behind, so
// the admin Visits tab stopped filling. Never awaited, failures swallowed;
// /admin is skipped so the owner reading the numbers is not counted. Only the
// pathname is sent: organiser and contributor tokens live in the #fragment.
function trackView() {
  try {
    if (location.pathname.startsWith("/admin")) return;
    if (["localhost", "127.0.0.1"].includes(location.hostname)) return;
    const q = new URLSearchParams(location.search);
    const utm = (v) => (v && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(v)) ? v.toLowerCase() : null;
    fetch("https://api.gift.ceo/functions/v1/track", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        path: location.pathname,
        ref: document.referrer || null,
        lang,
        tz: Intl.DateTimeFormat().resolvedOptions().timeZone || null,
        utm_source: utm(q.get("utm_source")),
        utm_medium: utm(q.get("utm_medium")),
        utm_campaign: utm(q.get("utm_campaign"))
      }),
      keepalive: true
    }).catch(() => {});
  } catch { /* never the reason a page fails */ }
}

// ------------------------------------------------------------------ API

export class ApiError extends Error { constructor(code, status) { super(code); this.code = code; this.status = status; } }
export async function api(path, { method = "GET", token, body } = {}) {
  let res;
  try {
    res = await fetch(API + path, {
      method,
      headers: { ...(token ? { authorization: "Bearer " + token } : {}), ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      // Tokens must never leave in a Referer, even to our own API.
      referrerPolicy: "no-referrer", cache: "no-store"
    });
  } catch (e) { throw new ApiError("network", 0); }
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(j.error || "generic", res.status);
  return j;
}
export const errText = e => {
  const code = e && e.code ? e.code : "generic";
  const key = "err." + code;
  return has(key) || dig(cache.en, key) ? t(key) : t("err.generic");
};

// Private photos are fetched with the token in a header and shown from a blob
// URL, so no address that opens a photo ever exists in the page or the history.
const blobs = new Map();
export async function photoUrl(id, token) {
  if (!id) return null;
  if (blobs.has(id)) return blobs.get(id);
  const res = await fetch(`${API}/photo/${id}`, { headers: { authorization: "Bearer " + token }, referrerPolicy: "no-referrer", cache: "no-store" });
  if (!res.ok) return null;
  const u = URL.createObjectURL(await res.blob());
  blobs.set(id, u);
  return u;
}

// Downscale in the browser before upload: fast on a phone connection, strips
// EXIF (location!) as a side effect, and keeps every photo under the limit.
export async function shrinkPhoto(file, max = 1600) {
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
  let q = 0.86, data;
  do { data = c.toDataURL("image/jpeg", q); q -= 0.1; } while (data.length > 1_400_000 * 1.37 && q > 0.3);
  return data;
}

export function hashToken(prefix) {
  const m = new RegExp("^#(" + prefix + "_[A-Za-z0-9_-]{40,60})$").exec(location.hash);
  return m ? m[1] : null;
}

// QR as inline SVG: sharp at any print size, no image request, no third party.
export async function qrSvg(text) {
  const { default: qrcode } = await import("/assets/vendor/qrcode-generator.mjs");
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount(), m = 2;
  let d = "";
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + m} ${r + m}h1v1h-1z`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n + 2 * m} ${n + 2 * m}" shape-rendering="crispEdges" role="img" aria-label="QR"><rect width="100%" height="100%" fill="#fffdf8"/><path d="${d}" fill="#202825"/></svg>`;
}

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; }
  catch (e) {
    const ta = document.createElement("textarea");
    ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.append(ta); ta.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch (e2) {}
    ta.remove();
    return ok;
  }
}

// The organiser's gifts on this device, so the address is not the only copy.
export const mine = {
  list() { try { return JSON.parse(localStorage.getItem("gg.mine") || "[]"); } catch (e) { return []; } },
  add(token, name) {
    try {
      const all = mine.list().filter(g => g.token !== token);
      all.unshift({ token, name, at: Date.now() });
      localStorage.setItem("gg.mine", JSON.stringify(all.slice(0, 20)));
    } catch (e) {}
  },
  remove(token) { try { localStorage.setItem("gg.mine", JSON.stringify(mine.list().filter(g => g.token !== token))); } catch (e) {} }
};

export const pageUrl = (page, token) => `${location.origin}/${page}${lang === "en" ? "" : "?lang=" + lang}#${token}`;
