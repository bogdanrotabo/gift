// Quick look: node shot.mjs <outDir> <path> [w] [h] [name] — screenshots a
// page of the in-process preview and prints console errors.
import { chromium } from "playwright-core";
import { startPreview } from "./preview-server.mjs";

const [outDir, pagePath = "/", w = "1280", h = "800", name = "shot", full = ""] = process.argv.slice(2);
const p = await startPreview({ port: 0, quiet: true });
const b = await chromium.launch({ channel: "chrome", headless: true });
const ctx = await b.newContext({ viewport: { width: +w, height: +h }, deviceScaleFactor: 1, isMobile: +w < 600, hasTouch: +w < 600, locale: process.env.LOCALE || "en-US" });
const page = await ctx.newPage();
const errs = [];
page.on("console", m => { if (m.type() === "error") errs.push(m.text()); });
page.on("pageerror", e => errs.push("pageerror: " + e.message));
page.on("requestfailed", r => errs.push("failed: " + r.url()));
page.on("response", r => { if (r.status() >= 400) errs.push(r.status() + " " + r.url()); });
await page.goto(p.origin + pagePath, { waitUntil: "networkidle" });
await page.waitForTimeout(400);
await page.screenshot({ path: `${outDir}/${name}.png`, fullPage: full === "full" });
console.log(name, errs.length ? errs : "no errors");
await b.close();
await p.close();
