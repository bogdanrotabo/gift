// media/manifest.json — one file that lists every language and every asset of
// the group-gift preview, with real sizes and hashes read from disk.
import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const J = async p => JSON.parse(await fs.readFile(path.join(root, p), "utf8"));
const stat = async p => { const b = await fs.readFile(path.join(root, p)); return { file: p, bytes: b.length, sha256: createHash("sha256").update(b).digest("hex") }; };

const gg = await fs.readFile(path.join(root, "assets/gg.js"), "utf8");
const names = Object.fromEntries([...gg.matchAll(/\["([a-z]{2})", "([^"]+)"\]/g)].filter(m => !/^[a-z]{2}$/.test(m[2])).map(m => [m[1], m[2]]));
const STRIPE = new Set(["bg", "cs", "da", "de", "el", "en", "es", "et", "fi", "fr", "hr", "hu", "id", "it", "ja", "ko", "lt", "lv", "ms", "mt", "nl", "pl", "pt", "ro", "ru", "sk", "sl", "sv", "th", "tr", "vi", "zh"]);
const FONT = {
  ar: "Noto Sans Arabic (self-hosted)", ur: "Noto Nastaliq Urdu (self-hosted)", hi: "Noto Sans Devanagari (self-hosted)", bn: "Noto Sans Bengali (self-hosted)",
  th: "Noto Sans Thai (self-hosted)", ru: "Source Serif 4 + Noto Sans, Cyrillic (self-hosted)", bg: "Source Serif 4 + Noto Sans, Cyrillic (self-hosted)",
  el: "Source Serif 4 + Noto Sans, Greek (self-hosted)", vi: "Source Serif 4 + Noto Sans, Vietnamese (self-hosted)",
  ja: "system Japanese fonts (Hiragino / Yu / Noto CJK)", ko: "system Korean fonts (Apple SD Gothic Neo / Malgun / Noto CJK)", zh: "system Chinese fonts (PingFang / YaHei / Noto CJK)"
};

const languages = [];
for (const code of Object.keys(names).sort()) {
  const d = await J(`locales/gg/${code}.json`);
  const count = o => Object.values(o).reduce((n, v) => n + (v && typeof v === "object" ? count(v) : 1), 0);
  languages.push({
    code, name: names[code], dir: code === "ar" || code === "ur" ? "rtl" : "ltr",
    locale: `locales/gg/${code}.json`, strings: count(d), subtitles: `media/film/subs/${code}.vtt`,
    review: code === "en" ? "source text" : "machine translation by the model that built this preview; NOT reviewed by a human speaker",
    fonts: FONT[code] || "Source Serif 4 + DM Sans (self-hosted)",
    plural_forms: Object.keys(d.n_memories),
    checkout_locale: STRIPE.has(code) ? code : "en", checkout_fallback: !STRIPE.has(code)
  });
}

const film = [];
for (const f of (await fs.readdir(path.join(root, "media/film"))).filter(f => /\.(mp4|jpg)$/.test(f)).sort()) {
  const s = await stat("media/film/" + f);
  film.push({ ...s, ...(f.endsWith(".mp4") ? {
    codec: "H.264 High (avc1.640028) + AAC-LC 48 kHz stereo, MP4 fast-start", fps: 30, seconds: 30,
    px: f.includes("16x9") ? [1280, 720] : [720, 1280],
    text_in_picture: f.includes("-en") ? "English interface and subtitles burned in (stand-alone copy for sharing)" : "none except the gift.ceo mark — served to all 38 languages; interface and subtitles are drawn by the player",
  } : { role: "poster" }) });
}

const proofDir = path.join(root, "media/proof");
const proof = (await fs.readdir(proofDir).catch(() => [])).sort();

const out = {
  product: "gift.ceo — group gifts (preview branch, not on sale)",
  generated: new Date().toISOString(),
  languages: { count: languages.length, declared_hreflang: languages.map(l => l.code), extra_active_languages: [], list: languages },
  photographs: await J("media/manifest.images.json"),
  fonts: await J("media/manifest.fonts.json"),
  film: {
    title: "For Markus", renderer: "tools/build-video.mjs (headless Chrome frames → WebCodecs H.264/AAC → mp4-muxer)",
    sound: "original score written for this film (tools/film/score.js): piano and strings in D major, 80 bpm, phrased on the scenes, with the workshop room tone, paper and still water underneath; synthesised, no samples, no licensed material; plays only after the visitor presses Play, one button to mute",
    score_preview: "media/film/for-markus-score.wav",
    scenes_source: "tools/film/render.html", interface_layer: "assets/film.js (same strings and markup as the product pages)",
    files: film, subtitles: languages.map(l => l.subtitles), transcript: "HTML, localized, under the player on index.html (film.s1–s6 + film.c1–c6)"
  },
  proof: proof.map(f => "media/proof/" + f)
};
await fs.writeFile(path.join(root, "media/manifest.json"), JSON.stringify(out, null, 1));
console.log("languages", languages.length, "· film files", film.length, "· proof files", proof.length);
