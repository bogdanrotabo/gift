// Reads media/images.source.json, writes responsive AVIF / WebP / JPEG into
// media/img and a manifest with real byte sizes and hashes. Run: npm run images
import sharp from "sharp";
import fs from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = JSON.parse(await fs.readFile(path.join(root, "media/images.source.json"), "utf8"));
const outDir = path.join(root, "media/img");
await fs.mkdir(outDir, { recursive: true });

const sha = b => createHash("sha256").update(b).digest("hex");
const out = { generated: new Date().toISOString(), provenance: src.provenance, images: [] };

const encoders = [
  ["avif", p => p.avif({ quality: 52, effort: 5 })],
  ["webp", p => p.webp({ quality: 76 })],
  ["jpg", p => p.jpeg({ quality: 80, mozjpeg: true })]
];

async function emit(pipeline, base, w, files) {
  for (const [ext, enc] of encoders) {
    const name = `${base}-${w}.${ext}`;
    const buf = await enc(pipeline.clone()).toBuffer();
    await fs.writeFile(path.join(outDir, name), buf);
    files.push({ file: `media/img/${name}`, width: w, format: ext, bytes: buf.length });
  }
}

for (const im of src.images) {
  const raw = await fs.readFile(path.join(root, "media/src", im.src));
  const meta = await sharp(raw).metadata();
  const files = [];
  for (const w of im.widths) {
    const width = Math.min(w, meta.width);
    await emit(sharp(raw).resize({ width }), im.slug, width, files);
  }
  for (const ex of im.extra || []) {
    const h = Math.round(meta.width * ex.ratio[1] / ex.ratio[0]);
    const cropped = await sharp(raw).resize({ width: meta.width, height: h, fit: "cover", position: ex.gravity }).png().toBuffer();
    for (const w of im.widths) {
      const width = Math.min(w, meta.width);
      await emit(sharp(cropped).resize({ width }), `${im.slug}-${ex.suffix}`, width, files);
    }
  }
  out.images.push({
    id: im.id, slug: im.slug, source: `media/src/${im.src}`, source_sha256: sha(raw),
    source_px: [meta.width, meta.height], destination: im.destination, focal_point: im.focal,
    crop: im.crop, alt_key: im.alt, overlay: im.overlay, prompt_summary: im.prompt, files
  });
  console.log(im.slug, files.length, "files");
}
await fs.writeFile(path.join(root, "media/manifest.images.json"), JSON.stringify(out, null, 1));
