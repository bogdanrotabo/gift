// The album: one component for the interactive presentation (recipient view,
// sample gift) and for the print sheet that becomes the PDF.
import { t, esc, lang } from "/assets/gg.js";

const WIDTHS = {
  "cover-wide": [640, 960, 1280, 1536], "cover-mobile-hero": [480, 720, 864], "cover-mobile": [480, 720, 864],
  "markus-portrait": [480, 800, 1024], "first-day-archive": [480, 800, 1280], "caliper-hands": [480, 800, 1280],
  "joel-break-table": [480, 800, 1280], "workshop-group": [640, 960, 1536], "envelope-card": [480, 800, 1280],
  "markus-reading": [480, 800, 1024], "colleagues-watching": [640, 960, 1536], "jetty-sunrise": [640, 960, 1280, 1536],
  "last-page": [480, 800, 1280]
};
const src = (slug, w, ext) => `/media/img/${slug}-${w}.${ext}`;
const set = (slug, ext) => WIDTHS[slug].map(w => `${src(slug, w, ext)} ${w}w`).join(", ");
// AVIF first, WebP next, JPEG for everything else.
export function pic(slug, altKey, { sizes = "100vw", cls = "", lazy = true, w, h } = {}) {
  const ws = WIDTHS[slug];
  return `<picture><source type="image/avif" srcset="${set(slug, "avif")}" sizes="${sizes}"><source type="image/webp" srcset="${set(slug, "webp")}" sizes="${sizes}">` +
    `<img class="${cls}" src="${src(slug, ws[Math.min(1, ws.length - 1)], "jpg")}" srcset="${set(slug, "jpg")}" sizes="${sizes}" ` +
    `${altKey ? `alt="${esc(t(altKey))}" data-i18n-attr="alt:${altKey}"` : 'alt=""'} ${lazy ? 'loading="lazy"' : 'fetchpriority="high"'} decoding="async"${w ? ` width="${w}" height="${h}"` : ""}></picture>`;
}
export const imgUrl = (slug, w) => src(slug, w || WIDTHS[slug][WIDTHS[slug].length - 1], "jpg");

// The fictional sample: Markus, 25 years in a Swiss workshop. Every line comes
// from the locale file, so the sample reads naturally in each language. (Real
// colleagues' messages are never translated; this is editorial copy.)
export function demoModel() {
  const m = (n, author, slug, alt) => ({ author, message: t("demo.m" + n), photo: imgUrl(slug, 800), alt: t(alt) });
  return {
    demo: true, name: "Markus", question: t("hero.q", { name: "Markus" }),
    cover: imgUrl("first-day-archive", 800), coverAlt: t("img.04"),
    pages: [m(1, "Joel", "caliper-hands", "img.05"), m(2, "Petra", "workshop-group", "img.07"), m(3, "Ueli", "markus-portrait", "img.03"), m(4, "Sara", "last-page", "img.12")],
    reveal: { title: t("demo.reveal_t"), text: t("demo.reveal_d"), photo: imgUrl("jetty-sunrise", 1280), alt: t("img.11") }
  };
}

const leafHtml = (model, i) => {
  const n = model.pages.length;
  if (i === 0) return `<article class="leaf cover" data-i="0">
    ${model.cover ? `<img class="coverphoto" src="${esc(model.cover)}" alt="${esc(model.coverAlt || "")}">` : ""}
    <h1>${esc(t("alb.for", { name: model.name }))}</h1><hr class="rule"><p>${esc(t("alb.from_team"))}</p></article>`;
  if (i <= n) {
    const p = model.pages[i - 1];
    return `<article class="leaf${p.message.length > 420 ? " long" : ""}" data-i="${i}">
      <p class="q">${esc(model.question)}</p>
      ${p.photo ? `<img class="ph" src="${esc(p.photo)}" alt="${esc(p.alt || "")}">` : ""}
      <blockquote dir="auto">${esc(p.message)}</blockquote><cite dir="auto">${esc(p.author)}</cite></article>`;
  }
  if (model.reveal && i === n + 1) return `<article class="leaf reveal" data-i="${i}">
      ${model.reveal.photo ? `<img class="bg" src="${esc(model.reveal.photo)}" alt="${esc(model.reveal.alt || "")}">` : ""}
      <div class="txt"><p class="eyebrow">${esc(t("alb.gift"))}</p><h2 dir="auto">${esc(model.reveal.title)}</h2>${model.reveal.text ? `<p dir="auto">${esc(model.reveal.text)}</p>` : ""}</div></article>`;
  return `<article class="leaf end" data-i="${i}"><hr class="rule"><p>${esc(t("alb.end"))}</p><p class="q">${esc(t("alb.made"))}</p></article>`;
};

export function mountAlbum(root, model, { start = 0 } = {}) {
  const total = model.pages.length + 2 + (model.reveal ? 1 : 0);
  const revealAt = model.reveal ? model.pages.length + 1 : -1;
  let i = Math.min(start, total - 1), busy = false;
  root.innerHTML = `
    <div class="book"><div class="leafbox" aria-live="polite"></div></div>
    <div class="pager">
      <button type="button" class="btn btn-small prev" aria-label="${esc(t("alb.prev"))}"><span class="arrow" aria-hidden="true">←</span></button>
      <output></output>
      <button type="button" class="btn btn-primary btn-small next"><span class="lbl"></span> <span class="arrow" aria-hidden="true">→</span></button>
    </div>`;
  const box = root.querySelector(".leafbox"), out = root.querySelector("output");
  const prev = root.querySelector(".prev"), next = root.querySelector(".next");
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;

  const sync = () => {
    out.textContent = t("alb.page", { n: new Intl.NumberFormat(lang).format(i + 1), total: new Intl.NumberFormat(lang).format(total) });
    prev.disabled = i === 0;
    next.disabled = i === total - 1;
    next.querySelector(".lbl").textContent = i === 0 ? t("alb.open") : t("alb.next");
    root.dataset.page = String(i);
  };
  const show = (to, animate = true) => {
    if (busy || to < 0 || to >= total || to === i && box.children.length) return;
    const old = box.querySelector(".leaf");
    const fresh = Object.assign(document.createElement("div"), { innerHTML: leafHtml(model, to) }).firstElementChild;
    const turning = animate && old && to === revealAt && to > i && !reduce;
    if (turning) {
      // The single page turn: the page before the reveal lifts and swings
      // over the spine, uncovering the gift beneath it.
      busy = true;
      box.prepend(fresh);
      old.classList.add("turn");
      old.addEventListener("animationend", () => { old.remove(); busy = false; }, { once: true });
    } else {
      if (old) old.remove();
      if (animate && !reduce) fresh.classList.add("fade");
      box.append(fresh);
    }
    i = to;
    sync();
  };
  prev.addEventListener("click", () => show(i - 1));
  next.addEventListener("click", () => show(i + 1));
  const onKey = e => {
    if (e.target.closest("input,textarea,select,dialog")) return;
    const rtl = document.documentElement.dir === "rtl";
    if (e.key === "ArrowRight" || e.key === "PageDown") show(i + (rtl && e.key === "ArrowRight" ? -1 : 1));
    else if (e.key === "ArrowLeft" || e.key === "PageUp") show(i + (rtl && e.key === "ArrowLeft" ? 1 : -1));
    else if (e.key === "Home") show(0);
    else if (e.key === "End") show(total - 1);
  };
  document.addEventListener("keydown", onKey);
  let x0 = null;
  box.addEventListener("pointerdown", e => { x0 = e.clientX; });
  box.addEventListener("pointerup", e => {
    if (x0 == null) return;
    const dx = e.clientX - x0; x0 = null;
    if (Math.abs(dx) < 40) return;
    const fwd = (dx < 0) !== (document.documentElement.dir === "rtl");
    show(i + (fwd ? 1 : -1));
  });
  show(i, false);
  return { go: show, get page() { return i; }, total, destroy: () => document.removeEventListener("keydown", onKey) };
}

// The printable sheet. One A5 page per leaf; the browser's own text engine
// lays out every script (Arabic joining, Devanagari conjuncts, Thai marks),
// which is why the PDF is produced by printing and not by a PDF library.
export function sheetHtml(model, { qrSvg = "", scanText = "" } = {}) {
  const pages = model.pages.map((p, k) => `<section class="pg${p.message.length > 420 ? " long" : ""}">
    <p class="q">${esc(model.question)}</p>
    ${p.photo ? `<img class="ph" src="${esc(p.photo)}" alt="${esc(p.alt || "")}">` : ""}
    <blockquote dir="auto">${esc(p.message)}</blockquote><cite dir="auto">${esc(p.author)}</cite><span class="no">${new Intl.NumberFormat(lang).format(k + 1)}</span></section>`).join("");
  return `<section class="pg cover">${model.cover ? `<img src="${esc(model.cover)}" alt="${esc(model.coverAlt || "")}">` : ""}
      <h1>${esc(t("alb.for", { name: model.name }))}</h1><hr class="rule"><p>${esc(t("alb.from_team"))}</p></section>
    ${pages}
    ${model.reveal ? `<section class="pg reveal">${model.reveal.photo ? `<img src="${esc(model.reveal.photo)}" alt="${esc(model.reveal.alt || "")}">` : ""}
      <div class="txt"><p class="eyebrow">${esc(t("alb.gift"))}</p><h2 dir="auto">${esc(model.reveal.title)}</h2>${model.reveal.text ? `<p dir="auto">${esc(model.reveal.text)}</p>` : ""}</div></section>` : ""}
    <section class="pg end"><hr class="rule"><p>${esc(t("alb.end"))}</p>${qrSvg ? `<div style="width:34mm;margin-top:10mm">${qrSvg}</div><small>${esc(scanText)}</small>` : ""}<small>${esc(t("alb.made"))}${model.demo ? " · " + esc(t("alb.demo")) : ""}</small></section>`;
}
