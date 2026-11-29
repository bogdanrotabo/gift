// Renders tools/film/score.js to media/film/for-markus-score.wav and prints
// peak and loudness per second, so the mix can be checked by numbers.
import { chromium } from "playwright-core";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const b = await chromium.launch({ channel: "chrome", headless: true });
const page = await b.newPage();
await page.route("https://render.local/**", async r => {
  const u = new URL(r.request().url());
  if (u.pathname === "/score.js") return r.fulfill({ contentType: "text/javascript", body: await fs.readFile(path.join(here, "film/score.js")) });
  return r.fulfill({ contentType: "text/html", body: '<!doctype html><script type="module">import { sound } from "/score.js"; window.sound = sound; window.ready = true;</script>' });
});
await page.goto("https://render.local/");
await page.waitForFunction("window.ready === true");
const res = await page.evaluate(async () => {
  const buf = await window.sound(30);
  const L = buf.getChannelData(0), R = buf.getChannelData(1), sr = buf.sampleRate;
  const pcm = new Int16Array(L.length * 2);
  let peak = 0;
  const perSec = [];
  for (let s = 0; s < 30; s++) {
    let sum = 0, pk = 0;
    for (let i = s * sr; i < (s + 1) * sr; i++) { const v = Math.max(Math.abs(L[i]), Math.abs(R[i])); sum += (L[i] * L[i] + R[i] * R[i]) / 2; if (v > pk) pk = v; }
    perSec.push([+(20 * Math.log10(Math.sqrt(sum / sr) + 1e-9)).toFixed(1), +(20 * Math.log10(pk + 1e-9)).toFixed(1)]);
    if (pk > peak) peak = pk;
  }
  for (let i = 0; i < L.length; i++) { pcm[2 * i] = Math.max(-1, Math.min(1, L[i])) * 32767; pcm[2 * i + 1] = Math.max(-1, Math.min(1, R[i])) * 32767; }
  const bytes = new Uint8Array(pcm.buffer);
  let str = ""; for (let i = 0; i < bytes.length; i += 0x8000) str += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return { b64: btoa(str), sr, peak, perSec };
});
await b.close();
const data = Buffer.from(res.b64, "base64");
const h = Buffer.alloc(44);
h.write("RIFF", 0); h.writeUInt32LE(36 + data.length, 4); h.write("WAVE", 8); h.write("fmt ", 12);
h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(2, 22); h.writeUInt32LE(res.sr, 24);
h.writeUInt32LE(res.sr * 4, 28); h.writeUInt16LE(4, 32); h.writeUInt16LE(16, 34); h.write("data", 36); h.writeUInt32LE(data.length, 40);
const out = path.join(here, "../media/film/for-markus-score.wav");
await fs.writeFile(out, Buffer.concat([h, data]));
console.log("peak dBFS", (20 * Math.log10(res.peak)).toFixed(1));
console.log(res.perSec.map((v, i) => `${String(i).padStart(2)}s  rms ${String(v[0]).padStart(6)}  peak ${String(v[1]).padStart(6)}`).join("\n"));
