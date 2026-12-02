// Stamps the shared <head> block (hreflang for all 38 languages + x-default,
// icons, stylesheet) into the group-gift pages, and swaps the print CSS part
// into gg.css. The site still has no build step at serve time: this only saves
// typing the same 39 <link> lines into every page by hand.
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CODES = ["ar", "bg", "bn", "cs", "da", "de", "el", "en", "es", "et", "fi", "fr", "ga", "hi", "hr", "hu", "id", "it", "ja", "ko",
  "lt", "lv", "ms", "mt", "nl", "pl", "pt", "ro", "ru", "sk", "sl", "sv", "sw", "th", "tr", "ur", "vi", "zh"];

const hreflang = page => CODES.map(c => `<link rel="alternate" hreflang="${c}" href="https://gift.ceo/${page}?lang=${c}">`).join("\n")
  + `\n<link rel="alternate" hreflang="x-default" href="https://gift.ceo/${page}">`;

// Public pages are indexable and carry hreflang. Private pages (anything
// opened with a token) are noindex, send no Referer, and their social preview
// is the same generic card for everyone: no name, no message, no photo.
const PUBLIC = { "index.html": "", "demo.html": "demo.html", "create.html": "create.html", "pack.html": "pack.html" };
const PRIVATE = ["organize.html", "contribute.html", "reveal.html", "album.html"];

for (const file of [...Object.keys(PUBLIC), ...PRIVATE]) {
  const p = path.join(root, file);
  let html = await fs.readFile(p, "utf8").catch(() => null);
  if (html == null) continue;
  const isPublic = file in PUBLIC;
  const block = [
    // GitHub Pages cannot send headers, so the policy rides in a meta tag:
    // nothing loads from, or talks to, anywhere but this site and its API.
    `<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self'; font-src 'self'; connect-src 'self' https://api.gift.ceo; object-src 'none'; base-uri 'self'; form-action 'self'; frame-src 'none'">`,
    `<link rel="icon" href="/favicon.svg" type="image/svg+xml">`,
    `<link rel="icon" href="/icon-192.png" sizes="192x192" type="image/png">`,
    `<link rel="apple-touch-icon" href="/icon-192.png">`,
    // Installable on a phone; /pwa.js refreshes the installed copy daily.
    `<link rel="manifest" href="/manifest.webmanifest">`,
    `<meta name="theme-color" content="#faf9f7">`,
    `<script src="/pwa.js" defer></script>`,
    `<meta property="og:site_name" content="gift.ceo">`,
    `<meta property="og:type" content="website">`,
    `<meta property="og:title" content="gift.ceo — One gift. A story from everyone.">`,
    `<meta property="og:description" content="Ask the whole team one question and gather every memory into one album.">`,
    `<meta property="og:image" content="https://gift.ceo/media/img/cover-wide-1280.jpg">`,
    `<meta property="og:image:width" content="1280">`,
    `<meta property="og:image:height" content="720">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    isPublic ? `<link rel="canonical" href="https://gift.ceo/${PUBLIC[file]}">` : `<meta name="robots" content="noindex, nofollow, noarchive">`,
    isPublic ? `<meta property="og:url" content="https://gift.ceo/${PUBLIC[file]}">` : `<meta name="referrer" content="no-referrer">`,
    isPublic ? hreflang(PUBLIC[file]) : "",
    `<link rel="preload" href="/assets/fonts/source-serif-4-latin-600-normal.woff2" as="font" type="font/woff2" crossorigin>`,
    `<link rel="stylesheet" href="/assets/gg.css?v=2">`
  ].filter(Boolean).join("\n");
  const out = html.replace(/<!-- head:start -->[\s\S]*?<!-- head:end -->/, `<!-- head:start -->\n${block}\n<!-- head:end -->`);
  if (out === html && !html.includes("<!-- head:start -->")) throw new Error(file + ": no head marker");
  await fs.writeFile(p, out);
  console.log(file, isPublic ? "public" : "private");
}

const cssPath = path.join(root, "assets/gg.css");
let css = await fs.readFile(cssPath, "utf8");
const part = await fs.readFile(path.join(root, "tools/print.css.part"), "utf8");
const at = css.search(/\/\* ---------- (print: the PDF album and the QR card|the album sheet)/);
if (at < 0) throw new Error("gg.css: sheet marker not found");
await fs.writeFile(cssPath, css.slice(0, at) + part);
console.log("gg.css sheet block updated");
