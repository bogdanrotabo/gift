// Renders "For Markus" to MP4 (H.264 + AAC) without ffmpeg.
//
// Frames: tools/film/render.html draws any moment of the film from a time
// value; headless Chrome screenshots it 30 times per second of film.
// Encoding: Chrome's own WebCodecs H.264 and AAC encoders, muxed with
// mp4-muxer (fast-start, so the film can begin before it has downloaded).
// Sound: synthesised here from noise and sine waves — paper, a workshop room
// tone that falls away at 15 s, still water and three soft notes. Nothing
// sampled, nothing licensed, nothing borrowed.
//
//   node build-video.mjs            all four files
//   node build-video.mjs wide       only the 16:9 pair
import { chromium } from "playwright-core";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { startPreview } from "./preview-server.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const out = path.join(root, "media/film");
await fs.mkdir(out, { recursive: true });

const FPS = 30, SECONDS = 30;
const only = process.argv[2];
const JOBS = [
  { ratio: "wide", w: 1280, h: 720, ui: 0, file: "for-markus-16x9.mp4", poster: "for-markus-16x9-poster.jpg" },
  { ratio: "tall", w: 720, h: 1280, ui: 0, file: "for-markus-9x16.mp4", poster: "for-markus-9x16-poster.jpg" },
  { ratio: "wide", w: 1280, h: 720, ui: 1, file: "for-markus-16x9-en.mp4" },
  { ratio: "tall", w: 720, h: 1280, ui: 1, file: "for-markus-9x16-en.mp4" }
].filter(j => !only || j.ratio === only);

const p = await startPreview({ port: 0, quiet: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });

const encoderPage = `<!doctype html><meta charset="utf-8"><script type="module">
import { Muxer, ArrayBufferTarget } from "/__mux.mjs";
let muxer, target, venc, n = 0;
window.start = async (w, h, fps) => {
  target = new ArrayBufferTarget();
  muxer = new Muxer({ target, video: { codec: "avc", width: w, height: h, frameRate: fps }, audio: { codec: "aac", numberOfChannels: 2, sampleRate: 48000 }, fastStart: "in-memory" });
  venc = new VideoEncoder({ output: (c, m) => muxer.addVideoChunk(c, m), error: e => { window.err = String(e); } });
  venc.configure({ codec: "avc1.640028", width: w, height: h, bitrate: 2_200_000, framerate: fps, avc: { format: "avc" }, latencyMode: "quality" });
  n = 0;
};
window.frame = async (b64, fps) => {
  const bmp = await createImageBitmap(await (await fetch("data:image/jpeg;base64," + b64)).blob());
  const vf = new VideoFrame(bmp, { timestamp: Math.round(n * 1e6 / fps), duration: Math.round(1e6 / fps) });
  venc.encode(vf, { keyFrame: n % (fps * 2) === 0 });
  vf.close(); bmp.close(); n++;
  if (venc.encodeQueueSize > 8) await new Promise(r => venc.addEventListener("dequeue", r, { once: true }));
};
// ---- the soundtrack, synthesised
async function sound(seconds) {
  const sr = 48000, ctx = new OfflineAudioContext(2, sr * seconds, sr);
  const noise = (color) => {
    const b = ctx.createBuffer(2, sr * seconds, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch); let last = 0;
      for (let i = 0; i < d.length; i++) {
        const w = Math.random() * 2 - 1;
        if (color === "brown") { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w;
      }
    }
    const s = ctx.createBufferSource(); s.buffer = b; return s;
  };
  const master = ctx.createGain(); master.connect(ctx.destination);
  master.gain.setValueAtTime(0, 0); master.gain.linearRampToValueAtTime(1, 0.4);
  master.gain.setValueAtTime(1, seconds - 1.2); master.gain.linearRampToValueAtTime(0, seconds);

  // workshop room tone, falling away at 15 s so his reaction has silence
  const room = noise("brown"), rf = ctx.createBiquadFilter(), rg = ctx.createGain();
  rf.type = "lowpass"; rf.frequency.value = 420;
  rg.gain.setValueAtTime(0.5, 0); rg.gain.setValueAtTime(0.5, 15); rg.gain.linearRampToValueAtTime(0.03, 17.2); rg.gain.setValueAtTime(0.03, 21); rg.gain.linearRampToValueAtTime(0, 22);
  room.connect(rf).connect(rg).connect(master); room.start();
  const hum = ctx.createOscillator(), hg = ctx.createGain(); hum.frequency.value = 100;
  hg.gain.setValueAtTime(0.012, 0); hg.gain.setValueAtTime(0.012, 15); hg.gain.linearRampToValueAtTime(0, 17);
  hum.connect(hg).connect(master); hum.start();
  // small metal sounds from across the room
  for (const [at, hz, pan] of [[5.3, 2890, -0.5], [7.7, 3410, 0.4], [10.6, 2540, 0.6], [13.4, 3120, -0.3]]) {
    const o = ctx.createOscillator(), g = ctx.createGain(), pn = ctx.createStereoPanner();
    o.frequency.value = hz; pn.pan.value = pan;
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(0.02, at + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.5);
    o.connect(g).connect(pn).connect(master); o.start(at); o.stop(at + 0.6);
  }
  // paper: the album opening, and the last page turning
  const paper = (from, to, level) => {
    const s = noise("white"), hp = ctx.createBiquadFilter(), bp = ctx.createBiquadFilter(), g = ctx.createGain();
    hp.type = "highpass"; hp.frequency.value = 1800; bp.type = "bandpass"; bp.frequency.value = 4200; bp.Q.value = 0.6;
    g.gain.setValueAtTime(0, 0);
    const steps = Math.round((to - from) * 40);
    for (let i = 0; i <= steps; i++) {
      const u = i / steps, env = Math.sin(Math.PI * u) ** 1.5;
      g.gain.linearRampToValueAtTime(level * env * (0.35 + Math.random() * 0.65), from + u * (to - from));
    }
    g.gain.linearRampToValueAtTime(0, to + 0.05);
    s.connect(hp).connect(bp).connect(g).connect(master); s.start();
  };
  paper(0.25, 1.7, 0.16); paper(22.35, 23.75, 0.2);
  // still water
  const lake = noise("brown"), lf = ctx.createBiquadFilter(), lg = ctx.createGain(), lfo = ctx.createOscillator(), lfg = ctx.createGain();
  lf.type = "bandpass"; lf.frequency.value = 700; lf.Q.value = 0.4;
  lg.gain.setValueAtTime(0, 0); lg.gain.setValueAtTime(0, 22.6); lg.gain.linearRampToValueAtTime(0.3, 24.2);
  lfo.frequency.value = 0.23; lfg.gain.value = 0.12; lfo.connect(lfg).connect(lg.gain); lfo.start();
  lake.connect(lf).connect(lg).connect(master); lake.start();
  // three soft notes: A, C sharp, E
  for (const [hz, at, pan] of [[220, 22.9, -0.2], [277.18, 23.6, 0.2], [329.63, 24.4, 0]]) {
    const o = ctx.createOscillator(), o2 = ctx.createOscillator(), g = ctx.createGain(), pn = ctx.createStereoPanner();
    o.type = "sine"; o.frequency.value = hz; o2.type = "sine"; o2.frequency.value = hz * 2.003; pn.pan.value = pan;
    const g2 = ctx.createGain(); g2.gain.value = 0.18;
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(0.05, at + 1.4); g.gain.setValueAtTime(0.05, seconds - 2.2); g.gain.linearRampToValueAtTime(0, seconds - 0.2);
    o.connect(g); o2.connect(g2).connect(g); g.connect(pn).connect(master);
    o.start(at); o2.start(at);
  }
  return ctx.startRendering();
}
window.finish = async (seconds) => {
  await venc.flush();
  const buf = await sound(seconds);
  const aenc = new AudioEncoder({ output: (c, m) => muxer.addAudioChunk(c, m), error: e => { window.err = String(e); } });
  aenc.configure({ codec: "mp4a.40.2", sampleRate: 48000, numberOfChannels: 2, bitrate: 128000 });
  const L = buf.getChannelData(0), R = buf.getChannelData(1), N = 4800;
  for (let i = 0; i < L.length; i += N) {
    const len = Math.min(N, L.length - i), data = new Float32Array(len * 2);
    data.set(L.subarray(i, i + len), 0); data.set(R.subarray(i, i + len), len);
    const ad = new AudioData({ format: "f32-planar", sampleRate: 48000, numberOfFrames: len, numberOfChannels: 2, timestamp: Math.round(i * 1e6 / 48000), data });
    aenc.encode(ad); ad.close();
  }
  await aenc.flush();
  muxer.finalize();
  const bytes = new Uint8Array(target.buffer);
  let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
window.ready = true;
</script>`;

for (const job of JOBS) {
  const t0 = Date.now();
  const ctx = await browser.newContext({ viewport: { width: job.w, height: job.h }, deviceScaleFactor: 1, locale: "en-US" });
  await ctx.route(p.origin + "/__film.html*", async r => r.fulfill({ contentType: "text/html; charset=utf-8", body: await fs.readFile(path.join(here, "film/render.html")) }));
  await ctx.route(p.origin + "/__enc.html", r => r.fulfill({ contentType: "text/html; charset=utf-8", body: encoderPage }));
  await ctx.route(p.origin + "/__mux.mjs", async r => r.fulfill({ contentType: "text/javascript", body: await fs.readFile(path.join(here, "node_modules/mp4-muxer/build/mp4-muxer.mjs")) }));
  const film = await ctx.newPage(), enc = await ctx.newPage();
  film.on("pageerror", e => console.error("film:", e.message));
  enc.on("pageerror", e => console.error("enc:", e.message));
  await enc.goto(p.origin + "/__enc.html");
  await enc.waitForFunction("window.ready === true");
  await film.goto(`${p.origin}/__film.html?ratio=${job.ratio}&ui=${job.ui}&lang=en`);
  await film.waitForFunction("window.ready === true");
  await film.bringToFront();
  await enc.evaluate(([w, h, fps]) => window.start(w, h, fps), [job.w, job.h, FPS]);

  const total = FPS * SECONDS;
  for (let i = 0; i < total; i++) {
    await film.evaluate(t => window.setTime(t), i / FPS);
    const shot = await film.screenshot({ type: "jpeg", quality: 94 });
    if (job.poster && i === Math.round(0.9 * FPS)) await sharp(shot).jpeg({ quality: 80, mozjpeg: true }).toFile(path.join(out, job.poster));
    await enc.evaluate(([b, fps]) => window.frame(b, fps), [shot.toString("base64"), FPS]);
    if (i % 150 === 0) process.stdout.write(`${job.file} ${Math.round(i / total * 100)}%\r`);
  }
  const b64 = await enc.evaluate(s => window.finish(s), SECONDS);
  const err = await enc.evaluate("window.err || null");
  if (err) throw new Error(err);
  const bytes = Buffer.from(b64, "base64");
  await fs.writeFile(path.join(out, job.file), bytes);
  console.log(`${job.file}  ${(bytes.length / 1e6).toFixed(2)} MB  ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  await ctx.close();
}
await browser.close();
await p.close();
