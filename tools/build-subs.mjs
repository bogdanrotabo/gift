// Writes one WebVTT file per language into media/film/subs, from the cue
// timings in assets/film.js and the film.c* strings of each locale.
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const film = await fs.readFile(path.join(root, "assets/film.js"), "utf8");
const cues = [...film.matchAll(/\{ id: "(c\d)", from: ([\d.]+), to: ([\d.]+) \}/g)].map(m => ({ id: m[1], from: +m[2], to: +m[3] }));
if (cues.length !== 6) throw new Error("expected 6 cues in assets/film.js, found " + cues.length);

const t = s => { const ms = Math.round(s * 1000); return `00:00:${String(Math.floor(ms / 1000)).padStart(2, "0")}.${String(ms % 1000).padStart(3, "0")}`; };
const dir = path.join(root, "media/film/subs");
await fs.mkdir(dir, { recursive: true });
const files = (await fs.readdir(path.join(root, "locales/gg"))).filter(f => f.endsWith(".json")).sort();
for (const f of files) {
  const code = f.slice(0, -5);
  const d = JSON.parse(await fs.readFile(path.join(root, "locales/gg", f), "utf8"));
  const body = "WEBVTT\n\nNOTE gift.ceo — For Markus — " + code + "\n\n" +
    cues.map((c, i) => `${i + 1}\n${t(c.from)} --> ${t(c.to)}\n${d.film[c.id]}\n`).join("\n");
  await fs.writeFile(path.join(dir, code + ".vtt"), body);
}
console.log(files.length, "subtitle files");
