// Every language, checked by machine: the file loads, holds exactly the keys
// English holds, keeps every {placeholder}, and carries the plural forms its
// own grammar needs. This proves completeness and loading. It does NOT prove a
// translation reads well: no locale here has been reviewed by a human yet, and
// each file says so in meta.review.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = p => fs.readFile(path.join(root, p), "utf8");

// The 38 hreflang codes the public page declares.
const DECLARED = ["ar", "bg", "bn", "cs", "da", "de", "el", "en", "es", "et", "fi", "fr", "ga", "hi", "hr", "hu", "id", "it", "ja", "ko",
  "lt", "lv", "ms", "mt", "nl", "pl", "pt", "ro", "ru", "sk", "sl", "sv", "sw", "th", "tr", "ur", "vi", "zh"];

const flat = (o, pre = "", out = {}) => {
  for (const [k, v] of Object.entries(o)) {
    if (k === "n_memories" && !pre) { out[k] = v; continue; }
    if (v && typeof v === "object") flat(v, pre + k + ".", out); else out[pre + k] = v;
  }
  return out;
};
const holes = s => [...String(s).matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort().join(",");

const en = flat(JSON.parse(await read("locales/gg/en.json")));

test("the language lists agree everywhere", async () => {
  const listIn = async (file, re) => [...(await read(file)).matchAll(re)].map(m => m[1]).sort();
  const picker = await listIn("assets/gg.js", /\["([a-z]{2})", "(?![a-z]{2}")/g);
  const legacy = await listIn("assets/app.js", /\{ code: "([a-z]{2})"/g);
  const files = (await fs.readdir(path.join(root, "locales/gg"))).map(f => f.replace(".json", "")).sort();
  const oldFiles = (await fs.readdir(path.join(root, "locales"))).filter(f => f.endsWith(".json")).map(f => f.replace(".json", "")).sort();
  assert.deepEqual(picker, DECLARED, "picker = declared hreflang");
  assert.deepEqual(legacy, DECLARED, "CEO-register list = declared hreflang (no extra active language)");
  assert.deepEqual(files, DECLARED, "one group-gift locale file per language");
  assert.deepEqual(oldFiles, DECLARED, "one register locale file per language");
  // Every public page, at the root and at its address in every language,
  // lists all 38 addresses plus x-default; none of them is a ?lang= address.
  for (const page of ["index.html", "demo.html", "create.html", "pack.html", "register.html"]) {
    const name = page === "index.html" ? "" : page;
    for (const code of DECLARED) {
      const file = code === "en" ? page : `${code}/${page}`;
      const html = await read(file);
      const tags = [...html.matchAll(/hreflang="([a-z-]+)"/g)].map(m => m[1]);
      assert.deepEqual(tags.filter(t => t !== "x-default").sort(), DECLARED, file + " hreflang");
      assert.ok(tags.includes("x-default"), file + " x-default");
      assert.ok(html.includes(`hreflang="de" href="https://gift.ceo/de/${name}"`), file + " names the German address");
      assert.ok(html.includes(`hreflang="x-default" href="https://gift.ceo/${name}"`), file + " x-default is the root");
      assert.doesNotMatch(html, /hreflang="[^"]*" href="[^"]*\?lang=/, file + " has no ?lang= alternate");
      const self = `https://gift.ceo/${code === "en" ? "" : code + "/"}${name}`;
      assert.ok(html.includes(`<link rel="canonical" href="${self}">`), file + " canonical is itself");
      assert.match(html, new RegExp(`<html lang="${code}"${code === "en" ? "" : ` dir="${["ar", "ur"].includes(code) ? "rtl" : "ltr"}"`}`), file + " lang/dir");
    }
  }
  for (const page of ["organize.html", "contribute.html", "reveal.html", "album.html"]) {
    const html = await read(page);
    assert.match(html, /name="robots" content="noindex/, page + " is noindex");
    assert.match(html, /name="referrer" content="no-referrer"/, page + " sends no referrer");
    assert.doesNotMatch(html, /hreflang=/, page + " has no hreflang");
  }
});

test("the language copies and the sitemap are up to date (tools/build-languages.mjs --check)", () => {
  const r = spawnSync(process.execPath, [path.join(root, "tools/build-languages.mjs"), "--check"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

for (const code of DECLARED) {
  test(`locale ${code}`, async () => {
    const raw = JSON.parse(await read(`locales/gg/${code}.json`));
    const d = flat(raw);
    assert.deepEqual(Object.keys(d).sort(), Object.keys(en).sort(), "same keys as English");
    for (const [k, v] of Object.entries(d)) {
      if (k === "n_memories") continue;
      assert.equal(typeof v, "string", k);
      assert.ok(v.trim().length > 0, k + " is empty");
      assert.equal(holes(v), holes(en[k]), `${k}: placeholders differ`);
      assert.ok(!/[⁦-⁩]/.test(v), k + " carries a raw bidi control");
    }
    // plural: every category this language uses has a form, each with {n} or a literal
    const cats = new Intl.PluralRules(code).resolvedOptions().pluralCategories;
    for (const c of cats) {
      if (c === "many" && ["es", "fr", "it", "pt"].includes(code)) continue; // "many" there is for millions only
      assert.ok(typeof d.n_memories[c] === "string" && d.n_memories[c].length, `n_memories.${c} missing`);
    }
    assert.ok(d.n_memories.other, "n_memories.other");
    assert.equal(d["meta.review"], code === "en" ? "source" : "machine", "review status is stated honestly");
    if (code !== "en") {
      // a translation that is still English is a missing translation
      const same = Object.keys(d).filter(k => typeof d[k] === "string" && d[k] === en[k] && en[k].length > 12);
      assert.deepEqual(same, [], "untranslated strings");
    }
    // subtitles
    const vtt = await read(`media/film/subs/${code}.vtt`);
    assert.ok(vtt.startsWith("WEBVTT"), "vtt header");
    assert.equal((vtt.match(/-->/g) || []).length, 6, "six cues");
    for (const c of ["c1", "c2", "c3", "c4", "c5", "c6"]) assert.ok(vtt.includes(d["film." + c]), "cue " + c);
    assert.match(d["film.c1"], /25|২৫/, "the 25 years survive translation");
  });
}
