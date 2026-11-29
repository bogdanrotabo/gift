// Walks the live site in a real browser: create → invite → contribute →
// organise → the live Stripe payment page (opened, never paid) → recipient.
// Deletes its test gift at the end. Usage: node live-check.mjs <outDir>
import { chromium } from "playwright-core";
import path from "node:path";

const out = process.argv[2] || ".";
const SITE = "https://gift.ceo";
const b = await chromium.launch({ channel: "chrome", headless: true });
const log = [];
const ok = (name, cond, extra = "") => { log.push(`${cond ? "OK  " : "FAIL"} ${name}${extra ? "  " + extra : ""}`); if (!cond) process.exitCode = 1; };
const errors = [];
const watch = p => { p.on("pageerror", e => errors.push(e.message)); p.on("console", m => { if (m.type() === "error") errors.push(m.text()); }); };

const desk = await b.newContext({ viewport: { width: 1280, height: 860 }, locale: "de-CH" });
const page = await desk.newPage(); watch(page);
await page.goto(SITE + "/", { waitUntil: "networkidle" });
ok("opens in English (browser is de-CH)", (await page.getAttribute("html", "lang")) === "en");
ok("headline", (await page.textContent("h1")).replace(/[⁦-⁩]/g, "").includes("What did Markus teach you?"));
ok("Swiss badge top", (await page.textContent(".hero .swiss")).includes("Swiss made"));
ok("Swiss badge bottom", (await page.textContent("footer .swiss")).includes("Swiss made"));
ok("no 'preview' wording", !/preview|not on sale|Proposed prices/i.test(await page.textContent("body")));
ok("prices", (await page.textContent("#pricing")).includes("29") && (await page.textContent("#pricing")).includes("199"));
await page.screenshot({ path: path.join(out, "live-home-desktop.png") });

await page.goto(SITE + "/create.html", { waitUntil: "networkidle" });
await page.fill("#name", "Live Check");
await page.fill("#you", "gift.ceo test");
await Promise.all([page.waitForURL(/organize\.html/), page.click("#go")]);
await page.waitForSelector("#app:not([hidden])");
const orgUrl = page.url();
const invite = await page.inputValue("#invite");
ok("organiser page", /#o_/.test(orgUrl) && /contribute\.html.*#i_/.test(invite));

const phone = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
const p2 = await phone.newPage(); watch(p2);
await p2.goto(invite, { waitUntil: "networkidle" });
await p2.waitForSelector("#ask:not([hidden])");
await p2.fill("#message", "Live check — ünïcödé ✓");
await p2.fill("#author", "Tester");
await p2.click("#go");
await p2.waitForSelector("#done:not([hidden])");
ok("contribution on phone", true);
await p2.screenshot({ path: path.join(out, "live-contribute-mobile.png") });

await page.reload({ waitUntil: "networkidle" });
await page.waitForSelector(".mem");
ok("memory arrives at organiser", (await page.textContent(".mem blockquote")) === "Live check — ünïcödé ✓");
ok("no test-mode note in live", await page.isHidden("#testnote"));
const [stripePage] = await Promise.all([page.waitForURL(/buy\.stripe\.com|checkout\.stripe\.com/, { timeout: 30000 }).then(() => page), page.click("#pay")]);
await stripePage.waitForLoadState("networkidle").catch(() => {});
await stripePage.waitForTimeout(2500);
const body = await stripePage.textContent("body");
ok("live Stripe page opens", /stripe\.com/.test(stripePage.url()), new URL(stripePage.url()).host);
ok("Stripe shows 29 CHF", /29[.,]00|CHF\s*29|29\s*CHF/.test(body));
ok("Stripe shows the product", body.includes("The Reveal"));
await stripePage.screenshot({ path: path.join(out, "live-stripe-reveal.png") });

// Back to the gift, then delete it.
await page.goto(orgUrl, { waitUntil: "networkidle" });
await page.waitForSelector("#app:not([hidden])");
page.on("dialog", d => d.accept());
await Promise.all([page.waitForURL(SITE + "/"), page.click("#delgift")]);
ok("test gift deleted", true);

const p3 = await (await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true })).newPage(); watch(p3);
await p3.goto(SITE + "/?lang=ar", { waitUntil: "networkidle" });
ok("Arabic RTL live", (await p3.getAttribute("html", "dir")) === "rtl");
await p3.screenshot({ path: path.join(out, "live-home-ar-mobile.png") });
await p3.goto(SITE + "/demo.html", { waitUntil: "networkidle" });
ok("demo album", (await p3.locator(".leaf.cover").count()) === 1);

ok("no page errors", errors.filter(e => !/stripe|Failed to load resource/i.test(e)).length === 0, errors.slice(0, 3).join(" | "));
console.log(log.join("\n"));
await b.close();
