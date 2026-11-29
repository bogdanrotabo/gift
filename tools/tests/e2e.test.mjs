// End to end, in a real browser (the installed Chrome, headless) against the
// local preview: the complete flow in Romanian and German, then every one of
// the 38 languages for the form, the invitation, the subtitles and the PDF.
// Screenshots and sample PDFs are written to media/proof/.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { PDFDocument } from "pdf-lib";
import jsQR from "jsqr";
import { PNG } from "pngjs";
import { startPreview } from "../preview-server.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const proof = path.join(root, "media/proof");
await fs.mkdir(proof, { recursive: true });

const CODES = ["ar", "bg", "bn", "cs", "da", "de", "el", "en", "es", "et", "fi", "fr", "ga", "hi", "hr", "hu", "id", "it", "ja", "ko",
  "lt", "lv", "ms", "mt", "nl", "pl", "pt", "ro", "ru", "sk", "sl", "sv", "sw", "th", "tr", "ur", "vi", "zh"];
const dict = async code => JSON.parse(await fs.readFile(path.join(root, `locales/gg/${code}.json`), "utf8"));
const strip = s => s.replace(/[⁦-⁩]/g, "");

const p = await startPreview({ port: 0, quiet: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
test.after(async () => { await browser.close(); await p.close(); });

const DESK = { viewport: { width: 1280, height: 860 }, locale: "en-US" };
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, locale: "en-US" };
async function open(opts, url) {
  const ctx = await browser.newContext(opts);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  page.on("dialog", d => d.accept());
  if (url) await page.goto(p.origin + url, { waitUntil: "networkidle" });
  return { ctx, page, errors };
}
const decodeQr = async png => {
  const img = PNG.sync.read(png);
  const r = jsQR(new Uint8ClampedArray(img.data.buffer, img.data.byteOffset, img.data.length), img.width, img.height);
  return r ? r.data : null;
};
async function pdfFacts(bytes) {
  const doc = await PDFDocument.load(bytes);
  const raw = Buffer.from(bytes).toString("latin1");
  return { pages: doc.getPageCount(), size: doc.getPage(0).getSize(), fonts: (raw.match(/\/FontFile[23]?\b/g) || []).length, external: /\/URI\s*\(http/.test(raw), bytes: bytes.length };
}

for (const code of ["ro", "de"]) {
  test(`the whole story in ${code}: create, invite, contribute, order, pay, reveal, QR, PDF`, async () => {
    const d = await dict(code);
    const memory = code === "ro"
      ? "Ai rămas peste program ca să mă înveți. Încă țin minte — șublerul, răbdarea, „măsoară de două ori”."
      : "Du bist länger geblieben, um es mir beizubringen. Ich weiß es noch – die Schieblehre, die Geduld, «zweimal messen»: äöüß.";

    // --- the organiser creates the gift (desktop)
    const org = await open(DESK, `/create.html?lang=${code}`);
    assert.equal(await org.page.locator("html").getAttribute("lang"), code);
    await org.page.fill("#name", "Markus");
    assert.equal(await org.page.inputValue("#question"), strip(d.hero.q.replace("{name}", "Markus")), "the suggested question follows the name, in the page language");
    await org.page.fill("#date", "2027-03-26");
    await org.page.fill("#you", "Petra");
    await org.page.screenshot({ path: path.join(proof, `flow-${code}-1-create-desktop.png`) });
    await Promise.all([org.page.waitForURL(/organize\.html/), org.page.click("#go")]);
    await org.page.waitForSelector("#app:not([hidden])");
    assert.match(await org.page.textContent("#h"), /Markus/);
    const orgUrl = org.page.url();
    assert.match(orgUrl, /#o_[\w-]{43}$/, "the organiser key lives in the fragment");
    const invite = await org.page.inputValue("#invite");
    const recipient = await org.page.inputValue("#reclink");
    assert.match(invite, new RegExp(`contribute\\.html\\?lang=${code}#i_`));
    assert.match(recipient, /reveal\.html.*#r_/);
    assert.notEqual(invite.split("#")[1].slice(2), recipient.split("#")[1].slice(2), "recipient link is not the invitation");
    const mailto = await org.page.getAttribute("#mail", "href");
    assert.ok(decodeURIComponent(mailto).includes(invite), "the e-mail carries the invitation link");
    assert.ok(decodeURIComponent(mailto).includes(strip(d.mail.invite_s.replace("{name}", "Markus"))), "and its subject is localized");

    // --- Joel answers on his phone, with a photo, no account
    const joel = await open(PHONE, invite.replace(p.origin, ""));
    await joel.page.waitForSelector("#ask:not([hidden])");
    assert.equal(await joel.page.textContent("#q"), strip(d.hero.q.replace("{name}", "Markus")));
    await joel.page.fill("#message", memory);
    await joel.page.setInputFiles("#file", path.join(root, "media/img/caliper-hands-800.jpg"));
    await joel.page.waitForSelector("#thumb:not([hidden])");
    await joel.page.fill("#author", "Joel");
    await joel.page.screenshot({ path: path.join(proof, `flow-${code}-2-contribute-mobile.png`) });
    await joel.page.click("#go");
    await joel.page.waitForSelector("#done:not([hidden])");
    assert.equal(strip(await joel.page.textContent("#done-h")), d.con.done_t);
    assert.deepEqual(joel.errors, []);
    // a second colleague, text only, then one who changes their mind
    for (const [who, text, undo] of [["Ueli", "25 Jahre. Merci, Markus.", false], ["Sara", "oops", true]]) {
      await joel.page.click("#another");
      await joel.page.fill("#message", text);
      await joel.page.fill("#author", who);
      await joel.page.click("#go");
      await joel.page.waitForSelector("#done:not([hidden])");
      if (undo) { await joel.page.click("#undo"); await joel.page.waitForSelector("#undone:not([hidden])"); }
    }
    await joel.ctx.close();

    // --- the organiser orders, picks the cover, writes the reveal
    await org.page.reload({ waitUntil: "networkidle" });
    await org.page.waitForSelector(".mem");
    assert.equal(await org.page.locator(".mem").count(), 2, "the withdrawn memory is gone");
    assert.equal(await org.page.locator(".mem blockquote").first().textContent(), memory, "kept exactly as written");
    await org.page.locator('.mem [data-act="down"]').first().click();
    await org.page.waitForFunction(() => document.querySelector(".mem cite").textContent === "Ueli");
    await org.page.locator('.mem [data-act="cover"]').click();
    await org.page.waitForSelector(".mem .tag");
    await org.page.fill("#rtitle", strip(d.demo.reveal_t));
    await org.page.fill("#rtext", strip(d.demo.reveal_d));
    await org.page.setInputFiles("#rfile", path.join(root, "media/img/jetty-sunrise-960.jpg"));
    await org.page.waitForSelector("#rthumb:not([hidden])");
    await org.page.click("#rf button[type=submit]");

    // --- switching language keeps the page, the key and what was typed
    await org.page.fill("#code", "p_not-yet-sent");
    await org.page.click(".langbtn");
    await org.page.click('dialog.langs button[data-code="ja"]');
    await org.page.waitForFunction(() => document.documentElement.lang === "ja");
    assert.equal(await org.page.inputValue("#code"), "p_not-yet-sent", "a half-filled field survives the switch");
    assert.match(org.page.url(), /\?lang=ja#o_/, "explicit choice in the URL, fragment intact");
    await org.page.click(".langbtn");
    await org.page.click(`dialog.langs button[data-code="${code}"]`);
    await org.page.waitForFunction(c => document.documentElement.lang === c, code);
    await org.page.fill("#code", "");

    // --- free tier: the recipient gets a plain list, no reveal
    const free = await open(PHONE, recipient.replace(p.origin, ""));
    await free.page.waitForSelector("#plain:not([hidden]) article");
    assert.equal(await free.page.locator("#plain article").count(), 2);
    assert.equal(await free.page.locator(".leaf").count(), 0);
    assert.ok(!(await free.page.content()).includes(strip(d.demo.reveal_t)), "the reveal is not leaked to the free page");
    await free.ctx.close();

    // --- payment: cancelled first, then retried and paid (simulated Stripe, signed webhook)
    assert.equal(strip(await org.page.textContent("#testnote")), d.org.test);
    await Promise.all([org.page.waitForURL(/__stripe\/pay/), org.page.click("#pay")]);
    await org.page.screenshot({ path: path.join(proof, `flow-${code}-3-checkout-simulated.png`) });
    await Promise.all([org.page.waitForURL(/organize\.html/), org.page.click("#sim-cancel")]);
    await org.page.waitForSelector("#flash:not([hidden])");
    assert.equal(strip(await org.page.textContent("#flash")), d.org.cancelled);
    assert.ok(await org.page.isVisible("#upgrade"), "still free after a cancelled payment");
    assert.match(org.page.url(), /#o_/, "the key was restored after the round trip");
    await Promise.all([org.page.waitForURL(/__stripe\/pay/), org.page.click("#pay")]);
    await Promise.all([org.page.waitForURL(/organize\.html/), org.page.click("#sim-pay")]);
    await org.page.waitForSelector("#premium:not([hidden])", { timeout: 30000 });
    await org.page.waitForFunction(() => document.querySelector("#flash").classList.contains("ok"), null, { timeout: 30000 });
    assert.equal(strip(await org.page.textContent("#flash")), d.org.paid);
    await org.page.waitForSelector("#qrcard svg");

    // --- the QR on the card is the recipient link (decoded independently, jsQR)
    await org.page.locator("#qrcard").scrollIntoViewIfNeeded();
    await org.page.locator("#qrcard img").evaluate(i => i.decode());
    await org.page.screenshot({ path: path.join(proof, `flow-${code}-4-organizer-premium-desktop.png`), fullPage: true });
    const cardShot = await org.page.locator("#qrcard").screenshot({ scale: "device" });
    await fs.writeFile(path.join(proof, `flow-${code}-5-qr-card.png`), cardShot);
    const rec2 = await org.page.inputValue("#reclink");
    assert.equal(await decodeQr(cardShot), rec2, "QR on the photographed card decodes to the recipient link");
    assert.notEqual(await decodeQr(cardShot), invite);

    // --- the recipient opens it on a phone: page by page, then the one page turn
    const rec = await open(PHONE, rec2.replace(p.origin, ""));
    await rec.page.waitForSelector(".leaf.cover");
    assert.match(await rec.page.textContent(".leaf.cover h1"), /Markus/);
    await rec.page.screenshot({ path: path.join(proof, `flow-${code}-6-reveal-cover-mobile.png`) });
    await rec.page.click(".next"); await rec.page.waitForSelector('.leaf[data-i="1"]');
    assert.equal(await rec.page.textContent('.leaf[data-i="1"] cite'), "Ueli", "organiser's order");
    await rec.page.click(".next"); await rec.page.waitForSelector('.leaf[data-i="2"]');
    assert.equal(await rec.page.textContent('.leaf[data-i="2"] blockquote'), memory);
    await rec.page.click(".next");
    assert.equal(await rec.page.locator(".leaf.turn").count(), 1, "the page before the reveal turns");
    await rec.page.waitForSelector(".leaf.turn", { state: "detached" });
    assert.equal(strip(await rec.page.textContent(".leaf.reveal h2")), strip(d.demo.reveal_t));
    await rec.page.locator(".leaf.reveal img").evaluate(i => i.decode());
    await rec.page.screenshot({ path: path.join(proof, `flow-${code}-7-reveal-gift-mobile.png`) });
    assert.deepEqual(rec.errors, []);
    await rec.ctx.close();

    // --- the album as a PDF, and the printable QR card
    const pdfPage = await org.ctx.newPage();
    await pdfPage.goto(orgUrl.replace("organize.html", "album.html"), { waitUntil: "networkidle" });
    await pdfPage.waitForFunction(c => document.documentElement.dataset.ready === c, code);
    const pdf = await pdfPage.pdf({ preferCSSPageSize: true, printBackground: true });
    await fs.writeFile(path.join(proof, `flow-${code}-album.pdf`), pdf);
    const f = await pdfFacts(pdf);
    assert.equal(f.pages, 5, "cover + 2 memories + reveal + closing page");
    assert.ok(Math.abs(f.size.width - 419.5) < 2 && Math.abs(f.size.height - 595) < 3, "A5");
    assert.ok(f.fonts >= 2, "fonts are embedded, so it opens offline");
    assert.equal(f.external, false, "no link out of the document");
    assert.ok(f.bytes > 60_000);
    await pdfPage.goto(orgUrl.replace("organize.html", "album.html?card=1&lang=" + code), { waitUntil: "networkidle" });
    await pdfPage.waitForFunction(c => document.documentElement.dataset.ready === c, code);
    const cardPng = await pdfPage.locator(".pg.card svg").screenshot();
    assert.equal((await decodeQr(cardPng)).split("#")[1], rec2.split("#")[1], "printable card QR → the same recipient key");
    await fs.writeFile(path.join(proof, `flow-${code}-qr-print-card.pdf`), await pdfPage.pdf({ preferCSSPageSize: true, printBackground: true }));

    // --- revoking the recipient link kills the old QR at once
    await org.page.bringToFront();
    await org.page.click("#newrec");
    await org.page.waitForFunction(old => document.querySelector("#reclink").value !== old, rec2);
    const dead = await open(PHONE, rec2.replace(p.origin, ""));
    await dead.page.waitForSelector("#gone:not([hidden])");
    await dead.ctx.close();
    assert.deepEqual(org.errors, []);
    await org.ctx.close();
  });
}

test("company pack: buy (simulated), code, redeem on a gift; Checkout language fallback is announced", async () => {
  const d = await dict("ar");
  const buyer = await open(DESK, "/pack.html?lang=ar");
  assert.equal(await buyer.page.locator("html").getAttribute("dir"), "rtl");
  await buyer.page.fill("#company", "Werkstatt Keller AG");
  await buyer.page.click("#go");
  await buyer.page.waitForSelector("#stripelang:not([hidden])");
  assert.equal(strip(await buyer.page.textContent("#stripelang")), d.org.stripe_lang, "told before leaving that Checkout will be in English");
  await Promise.all([buyer.page.waitForURL(/__stripe\/pay/), buyer.page.click("#go")]);
  assert.match(await buyer.page.textContent("small"), /<b>en<\/b>|en/);
  await Promise.all([buyer.page.waitForURL(/pack\.html/), buyer.page.click("#sim-pay")]);
  await buyer.page.waitForSelector("#have:not([hidden])", { timeout: 30000 });
  const code = await buyer.page.inputValue("#code");
  assert.match(code, /^p_/);
  await buyer.page.screenshot({ path: path.join(proof, "pack-ar-desktop.png") });

  const org = await open(DESK, "/create.html?lang=en");
  await org.page.fill("#name", "Anna");
  await Promise.all([org.page.waitForURL(/organize\.html/), org.page.click("#go")]);
  await org.page.waitForSelector("#app:not([hidden])");
  await org.page.fill("#code", "p_" + "x".repeat(43));
  await org.page.click("#cf button");
  await org.page.waitForSelector("#flash.err");
  await org.page.fill("#code", code);
  await org.page.click("#cf button");
  await org.page.waitForSelector("#premium:not([hidden])");
  await buyer.page.reload({ waitUntil: "networkidle" });
  await buyer.page.waitForSelector("#have:not([hidden])");
  assert.match(strip(await buyer.page.textContent("#left")), /٩|9/);
  await buyer.ctx.close(); await org.ctx.close();
});

test("every language: form, invitation, subtitles, PDF", { timeout: 900_000 }, async () => {
  const seed = await (await fetch(p.origin + "/api/gg/gifts", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ recipient_name: "Markus", question: "What did Markus teach you?", organizer_name: "Petra", event_date: "2027-03-26" }) })).json();
  const allErrors = [];
  const report = [];
  for (const code of CODES) { const { ctx, page, errors } = await open(DESK); try {
    const d = await dict(code);
    const rtl = code === "ar" || code === "ur";
    // form
    await page.goto(`${p.origin}/create.html?lang=${code}`, { waitUntil: "networkidle" });
    assert.equal(await page.locator("html").getAttribute("lang"), code, code);
    assert.equal(await page.locator("html").getAttribute("dir"), rtl ? "rtl" : "ltr", code + " direction");
    assert.equal(strip(await page.textContent("h1")), d.create.title, code + " form title");
    assert.equal(strip(await page.textContent("#go")), d.create.submit, code + " form button");
    assert.equal(await page.getAttribute("#name", "placeholder"), d.create.name_ph, code + " placeholder");
    const leaked = await page.evaluate(() => [...document.querySelectorAll("[data-i18n]")].map(e => e.textContent.trim()).filter(t => /^[a-z_]+\.[a-z0-9_]+$/.test(t) || !t));
    assert.deepEqual(leaked, [], code + " no raw keys, no empty labels");
    await page.fill("#name", "Markus");
    assert.equal(await page.inputValue("#question"), strip(d.hero.q.replace("{name}", "Markus")), code + " question");
    assert.equal(await page.inputValue("#ilang"), code, code + " invitation language defaults to the page language");
    // invitation
    await page.goto(`${p.origin}/contribute.html?lang=${code}#${seed.invite_token}`, { waitUntil: "networkidle" });
    await page.waitForSelector("#ask:not([hidden])");
    assert.equal(strip(await page.textContent("#for")), strip(d.con.for.replace("{name}", "Markus")), code + " invitation heading");
    assert.equal(await page.textContent("#q"), "What did Markus teach you?", code + " organiser's question is shown as written");
    assert.equal(strip(await page.textContent("#go")), d.con.send, code + " invitation button");
    assert.ok((await page.textContent("#meta")).includes("Petra"), code + " organiser named");
    if (rtl) {
      // the Latin name must sit inside an isolate, or it would reorder the sentence
      assert.match(await page.textContent("#for"), /⁨Markus⁩/, code + " name is bidi-isolated");
    }
    // subtitles: a real track in this language, cue text on screen
    await page.goto(`${p.origin}/index.html?lang=${code}`, { waitUntil: "networkidle" });
    await page.click("#player .start");
    await page.waitForFunction(() => { const v = document.querySelector("#player video"); return v && v.readyState >= 2 && v.textTracks[0] && v.textTracks[0].cues && v.textTracks[0].cues.length === 6; }, null, { timeout: 30000 });
    const sub = await page.evaluate(async () => {
      const v = document.querySelector("#player video");
      v.pause(); v.currentTime = 2;
      await new Promise(r => v.addEventListener("seeked", r, { once: true }));
      await new Promise(r => setTimeout(r, 60));
      return { cue: v.textTracks[0].cues[0].text, shown: document.querySelector("#player .caption span").textContent, lang: v.textTracks[0].language, muted: v.muted };
    });
    assert.equal(sub.cue, d.film.c1, code + " subtitle track");
    assert.equal(sub.shown, d.film.c1, code + " subtitle on screen");
    assert.equal(sub.lang, code);
    assert.equal(sub.muted, false, "the press that starts the film starts its music");
    assert.equal(strip(await page.textContent("#transcript li q")), d.film.c1, code + " transcript");
    // the localized interface layer of the film
    const ui = await page.evaluate(async () => {
      const v = document.querySelector("#player video");
      v.currentTime = 12.5;
      await new Promise(r => v.addEventListener("seeked", r, { once: true }));
      await new Promise(r => setTimeout(r, 60));
      return document.querySelector("#player .uilayer .fu-q")?.textContent || "";
    });
    assert.equal(strip(ui), strip(d.hero.q.replace("{name}", "Markus")), code + " film interface layer");
    // PDF
    await page.goto(`${p.origin}/album.html?demo=1&lang=${code}`, { waitUntil: "networkidle" });
    await page.waitForFunction(c => document.documentElement.dataset.ready === c, code);
    const text = await page.evaluate(() => document.querySelector("#sheet").innerText);
    for (const k of ["m1", "m2", "m3", "m4", "reveal_t"]) assert.ok(text.includes(d.demo[k]), `${code} album contains demo.${k}`);
    // every character on the sheet has a glyph in the font that drew it
    const missing = await page.evaluate(async () => {
      const bad = [];
      for (const el of document.querySelectorAll("#sheet blockquote, #sheet h1, #sheet h2, #sheet p")) {
        const fam = getComputedStyle(el).fontFamily;
        if (!document.fonts.check(`16px ${fam.split(",")[0]}`, el.textContent)) bad.push(el.textContent.slice(0, 20));
      }
      return bad;
    });
    assert.deepEqual(missing, [], code + " fonts loaded for the album text");
    const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
    const f = await pdfFacts(pdf);
    assert.equal(f.pages, 7, code + " PDF pages");
    assert.ok(f.fonts >= 1, code + " PDF embeds its fonts");
    assert.ok(f.bytes > 100_000, code + " PDF has its photographs");
    if (["en", "ro", "de", "ar", "ur", "ja", "hi", "th"].includes(code)) await fs.writeFile(path.join(proof, `sample-album-${code}.pdf`), pdf);
    report.push({ code, pdf_bytes: f.bytes, pdf_fonts: f.fonts }); allErrors.push(...errors); } catch (e) { e.message = code + ": " + e.message; throw e; } finally { await ctx.close(); }
  }
  assert.deepEqual(allErrors, []);
  await fs.writeFile(path.join(proof, "languages-report.json"), JSON.stringify({ checked: report.length, each: "form, invitation, subtitle track + on-screen cue, transcript, film interface layer, sample album PDF (7 pages, fonts embedded)", languages: report }, null, 1));

});

test("the film: H.264 + AAC with its score, 30 s, plays, seeks, keyboard; poster first", async () => {
  for (const [file, w, h] of [["for-markus-16x9.mp4", 1280, 720], ["for-markus-9x16.mp4", 720, 1280], ["for-markus-16x9-en.mp4", 1280, 720], ["for-markus-9x16-en.mp4", 720, 1280]]) {
    const raw = (await fs.readFile(path.join(root, "media/film", file))).toString("latin1");
    assert.ok(raw.includes("avc1"), file + " video is H.264");
    assert.ok(raw.includes("mp4a"), file + " audio is AAC");
    assert.ok(raw.indexOf("moov") < raw.indexOf("mdat"), file + " is fast-start");
    const { ctx, page } = await open(DESK);
    await page.goto(p.origin + "/404.html");
    await page.evaluate(url => { document.body.innerHTML = `<video src="${url}" muted playsinline></video>`; }, `${p.origin}/media/film/${file}`);
    const v = await page.evaluate(async () => {
      const v = document.querySelector("video");
      if (v.readyState < 1) await new Promise((r, j) => { v.onloadedmetadata = r; v.onerror = () => j(new Error("cannot decode")); });
      await v.play();
      // A cold headless start can take a second; wait for real progress.
      for (let i = 0; i < 40 && v.currentTime < 0.9; i++) await new Promise(r => setTimeout(r, 100));
      const played = v.currentTime;
      v.currentTime = 29.5;
      await new Promise(r => v.addEventListener("seeked", r, { once: true }));
      await new Promise(r => { v.onended = r; setTimeout(r, 3000); });
      return { d: v.duration, w: v.videoWidth, h: v.videoHeight, played, ended: v.ended };
    });
    assert.ok(Math.abs(v.d - 30) < 0.2, file + " lasts 30 s, got " + v.d);
    assert.deepEqual([v.w, v.h], [w, h]);
    assert.ok(v.played > 0.8, file + " actually plays");
    assert.ok(v.ended, file + " plays to the end");
    // The soundtrack is really there: decode the AAC and measure it.
    const lv = await page.evaluate(async url => {
      const buf = await new OfflineAudioContext(2, 48000, 48000).decodeAudioData(await (await fetch(url)).arrayBuffer());
      const d = buf.getChannelData(0), sr = buf.sampleRate;
      const rms = (a, b) => { const i0 = Math.floor(a * sr), i1 = Math.floor(b * sr); let s = 0; for (let i = i0; i < i1; i++) s += d[i] * d[i]; return 20 * Math.log10(Math.sqrt(s / (i1 - i0)) + 1e-9); };
      let peak = 0; for (const x of d) peak = Math.max(peak, Math.abs(x));
      return { open: rms(1, 6), question: rms(9, 15), quiet: rms(16.6, 17.6), turn: rms(21, 27), peak: 20 * Math.log10(peak), seconds: buf.duration };
    }, `${p.origin}/media/film/${file}`);
    assert.ok(Math.abs(lv.seconds - 30) < 0.3, file + " audio lasts 30 s");
    assert.ok(lv.open > -32 && lv.question > -32 && lv.turn > -28, `${file} music is audible ${JSON.stringify(lv)}`);
    assert.ok(lv.quiet < lv.turn - 8, `${file} his reaction gets its quiet ${JSON.stringify(lv)}`);
    assert.ok(lv.peak < -0.5, `${file} no clipping, peak ${lv.peak.toFixed(1)} dBFS`);
    await ctx.close();
  }
  // the player on the page
  const { ctx, page, errors } = await open(DESK);
  const requested = [];
  page.on("request", r => { if (r.url().endsWith(".mp4")) requested.push(r.url()); });
  await page.goto(p.origin + "/index.html?lang=en", { waitUntil: "networkidle" });
  assert.deepEqual(requested, [], "no video byte is fetched before the visitor presses play");
  assert.equal(await page.locator("#player video").count(), 0);
  await page.locator("#player .start").focus();
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => { const v = document.querySelector("#player video"); return v && !v.paused && v.currentTime > 0.3; });
  assert.equal(requested.length > 0 && /16x9\.mp4$/.test(requested[0]), true, "desktop gets the 16:9 file");
  assert.equal(await page.evaluate(() => document.querySelector("#player video").muted), false, "the press that starts the film starts its music");
  assert.equal(await page.evaluate(() => document.activeElement.className), "pp", "focus lands on Play/Pause");
  await page.keyboard.press("Enter");
  assert.equal(await page.evaluate(() => document.querySelector("#player video").paused), true, "Pause from the keyboard");
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement.type), "range");
  await page.evaluate(() => { const r = document.querySelector("#player input"); r.value = "24"; r.dispatchEvent(new Event("input", { bubbles: true })); });
  await page.waitForFunction(() => Math.abs(document.querySelector("#player video").currentTime - 24) < 0.5);
  assert.equal(await page.textContent("#player .caption span"), "A fishing weekend. Just you and your son.", "Seek lands on the right subtitle");
  await page.keyboard.press("c");
  assert.equal(await page.textContent("#player .caption span"), "", "subtitles can be switched off");
  await page.keyboard.press("m");
  assert.equal(await page.evaluate(() => document.querySelector("#player video").muted), true, "sound off is one key away");
  await page.screenshot({ path: path.join(proof, "film-player-desktop.png") });
  assert.deepEqual(errors, []);
  await ctx.close();
  const phone = await open(PHONE, "/index.html?lang=en");
  const reqs = [];
  phone.page.on("request", r => { if (r.url().endsWith(".mp4")) reqs.push(r.url()); });
  await phone.page.click("#player .start");
  await phone.page.waitForFunction(() => { const v = document.querySelector("#player video"); return v && v.currentTime > 0.3; });
  assert.match(reqs[0], /9x16\.mp4$/, "a phone in portrait gets the 9:16 file");
  await phone.ctx.close();
});

test("reduced motion: no page turn, the reveal simply appears", async () => {
  const { ctx, page } = await open({ ...PHONE, reducedMotion: "reduce" }, "/demo.html?lang=en");
  for (let i = 0; i < 5; i++) await page.click(".next");
  assert.equal(await page.locator(".leaf.turn").count(), 0);
  assert.equal(await page.locator(".leaf.reveal").count(), 1);
  assert.equal(await page.locator(".leaf").count(), 1);
  await ctx.close();
  const kb = await open(DESK, "/demo.html?lang=en");
  await kb.page.keyboard.press("ArrowRight");
  await kb.page.waitForSelector('.leaf[data-i="1"]');
  await kb.page.keyboard.press("End");
  await kb.page.waitForSelector(".leaf.end");
  await kb.ctx.close();
});
test("language choice: URL beats saved, saved beats the English default", async () => {
  const a = await open({ ...DESK, locale: "de-CH" }, "/index.html");
  assert.equal(await a.page.locator("html").getAttribute("lang"), "en", "opens in English whatever the browser says");
  await a.page.click(".langbtn");
  await a.page.click('dialog.langs button[data-code="ro"]');
  await a.page.waitForFunction(() => document.documentElement.lang === "ro");
  await a.page.goto(p.origin + "/create.html", { waitUntil: "networkidle" });
  assert.equal(await a.page.locator("html").getAttribute("lang"), "ro", "the visitor's own choice is remembered");
  await a.page.goto(p.origin + "/create.html?lang=ja", { waitUntil: "networkidle" });
  assert.equal(await a.page.locator("html").getAttribute("lang"), "ja", "explicit URL beats the saved preference");
  await a.ctx.close();
  const b = await open({ ...DESK, locale: "eo" }, "/index.html");
  assert.equal(await b.page.locator("html").getAttribute("lang"), "en", "unknown browser language falls back to English");
  await b.ctx.close();
  // the picker is reachable and complete on a phone
  const c = await open(PHONE, "/index.html?lang=en");
  await c.page.click(".langbtn");
  assert.equal(await c.page.locator("dialog.langs button[data-code]").count(), 38);
  assert.equal(await c.page.textContent('dialog.langs button[data-code="ur"]'), "اردو", "native names");
  const small = await c.page.evaluate(() => [...document.querySelectorAll("dialog.langs button[data-code]")].filter(b => b.getBoundingClientRect().height < 44).length);
  assert.equal(small, 0, "every language is a comfortable touch target");
  await c.page.screenshot({ path: path.join(proof, "language-picker-mobile.png") });
  await c.ctx.close();
});

test("screens for the hand-over: mobile and desktop, Arabic, Urdu, Japanese", async () => {
  for (const [name, opts, url, full] of [
    ["home-en-desktop", DESK, "/index.html?lang=en", true], ["home-en-mobile", PHONE, "/index.html?lang=en", false],
    ["home-ro-mobile", PHONE, "/index.html?lang=ro", false], ["home-de-desktop", DESK, "/index.html?lang=de", false],
    ["home-ar-desktop", DESK, "/index.html?lang=ar", false], ["home-ar-mobile", PHONE, "/index.html?lang=ar", false],
    ["home-ur-mobile", PHONE, "/index.html?lang=ur", false], ["home-ja-mobile", PHONE, "/index.html?lang=ja", false],
    ["demo-ar-mobile", PHONE, "/demo.html?lang=ar&p=1", false], ["demo-ur-mobile", PHONE, "/demo.html?lang=ur&p=2", false],
    ["demo-ja-mobile", PHONE, "/demo.html?lang=ja&p=1", false], ["demo-hi-mobile", PHONE, "/demo.html?lang=hi&p=4", false],
    ["demo-en-reveal-desktop", DESK, "/demo.html?lang=en&p=5", false], ["create-ur-mobile", PHONE, "/create.html?lang=ur", false],
    ["album-pdf-preview-ar-desktop", DESK, "/album.html?demo=1&lang=ar", false], ["album-pdf-preview-ja-mobile", PHONE, "/album.html?demo=1&lang=ja", false],
    ["pricing-en-desktop", DESK, "/index.html?lang=en#pricing", false]
  ]) {
    const { ctx, page, errors } = await open(opts, url);
    await page.evaluate(() => Promise.all([...document.images].filter(i => i.loading !== "lazy" || i.getBoundingClientRect().top < innerHeight * 2).map(i => i.decode().catch(() => {}))));
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(350);
    await page.screenshot({ path: path.join(proof, name + ".png"), fullPage: full });
    assert.deepEqual(errors, [], name);
    await ctx.close();
  }
});

test("hostile text and framing: nothing runs, everything shows as text", async () => {
  const evil = '<img src=x onerror="window.__pwned=1"><script>window.__pwned=2</script>"><svg onload=window.__pwned=3>';
  const g = await (await fetch(p.origin + "/api/gg/gifts", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ recipient_name: evil.slice(0, 80), question: evil.slice(0, 200), organizer_name: evil.slice(0, 80) }) })).json();
  await fetch(p.origin + "/api/gg/invite/contributions", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + g.invite_token },
    body: JSON.stringify({ author_name: evil.slice(0, 60), message: evil }) });
  // make it premium so the page-turning album renders it too
  await p.db.query(`update gg_gifts set tier = 'reveal', reveal_title = $2, reveal_text = $2 where id = $1`, [g.gift.id, evil.slice(0, 120)]);
  for (const url of [`/organize.html#${g.organizer_token}`, `/contribute.html#${g.invite_token}`, `/reveal.html#${g.recipient_token}`, `/album.html#${g.organizer_token}`]) {
    const { ctx, page } = await open(DESK, url);
    await page.waitForTimeout(800);
    if (url.startsWith("/reveal")) { for (let i = 0; i < 3; i++) { await page.click(".next"); await page.waitForTimeout(1400); } }
    assert.equal(await page.evaluate(() => window.__pwned), undefined, url + " ran injected code");
    assert.equal(await page.locator("main script, main img[src='x'], main svg[onload]").count(), 0, url + " parsed injected markup");
    await ctx.close();
  }
  // framed by another site: the page refuses to show itself
  const { ctx, page } = await open(DESK);
  await page.route("https://evil.example/**", r => r.fulfill({ contentType: "text/html", body: `<iframe src="${p.origin}/organize.html#${g.organizer_token}" width="800" height="600"></iframe>` }));
  await page.goto("https://evil.example/");
  await page.waitForTimeout(1500);
  const frame = page.frames().find(f => f.url().startsWith(p.origin));
  const shown = frame ? await frame.evaluate(() => getComputedStyle(document.documentElement).display).catch(() => "gone") : "gone";
  assert.notEqual(shown, "block", "the organiser page does not render inside a foreign frame");
  await ctx.close();
});
