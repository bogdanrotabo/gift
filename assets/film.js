// "For Markus" — the 30-second film: timings, the localized interface layer,
// and the player.
//
// The MP4 itself carries no words (only the gift.ceo mark in the last frame),
// so one file serves all 38 languages. Everything that can be read is drawn
// here, in the reader's language: the subtitles, and — between 4 s and 15 s —
// the product interface itself, built from the same markup and strings as the
// real pages and driven by the film's clock.
import { t, lang, esc, RTL } from "/assets/gg.js";

export const DURATION = 30;
export const CUES = [
  { id: "c1", from: 0.5, to: 3.8 },
  { id: "c2", from: 4.3, to: 8.7 },
  { id: "c3", from: 9.2, to: 11.5 },
  { id: "c4", from: 11.8, to: 14.8 },
  { id: "c5", from: 21.8, to: 26.6 },
  { id: "c6", from: 27.2, to: 30 }
];
export const SCENES = [
  { id: "s1", from: 0, to: 4, cues: ["c1"] }, { id: "s2", from: 4, to: 9, cues: ["c2"] }, { id: "s3", from: 9, to: 15, cues: ["c3", "c4"] },
  { id: "s4", from: 15, to: 21, cues: [] }, { id: "s5", from: 21, to: 27, cues: ["c5"] }, { id: "s6", from: 27, to: 30, cues: ["c6"] }
];

const vttTime = s => { const ms = Math.round(s * 1000); return `00:00:${String(Math.floor(ms / 1000)).padStart(2, "0")}.${String(ms % 1000).padStart(3, "0")}`; };
export function vtt(tr, code) {
  return "WEBVTT\n\nNOTE gift.ceo — For Markus — " + code + "\n\n" +
    CUES.map((c, i) => `${i + 1}\n${vttTime(c.from)} --> ${vttTime(c.to)}\n${tr("film." + c.id)}\n`).join("\n");
}

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const ramp = (x, a, b) => clamp((x - a) / (b - a));
// Type by grapheme so a Devanagari conjunct, a Thai vowel or an emoji never
// appears half-formed.
function typed(text, k) {
  let parts;
  try { parts = [...new Intl.Segmenter(lang, { granularity: "grapheme" }).segment(text)].map(s => s.segment); }
  catch (e) { parts = [...text]; }
  return parts.slice(0, Math.round(parts.length * clamp(k))).join("");
}
const caret = (on, time) => (on && Math.floor(time * 2.5) % 2 === 0 ? '<span class="fu-caret"></span>' : "");

// The interface layer at film time `time`. Pure: same time, same markup.
export function uiLayer(time) {
  const dir = RTL.has(lang) ? "rtl" : "ltr";
  if (time >= 4 && time < 9) {
    const r = time - 4;
    const op = Math.min(ramp(r, 0, 0.35), 1 - ramp(r, 4.65, 5));
    if (r < 2.85) {
      const k = ramp(r, 0.6, 1.9);
      return `<div class="fu" style="opacity:${op}"><div class="fu-card" dir="${dir}">
        <h4>${esc(t("create.title"))}</h4>
        <div class="fu-label">${esc(t("create.name"))}</div>
        <div class="fu-input${r > 0.4 && r < 2.2 ? " focus" : ""}"><bdi>${esc(typed("Markus", k))}</bdi>${caret(r > 0.4 && r < 2.2, r)}</div>
        <span class="fu-btn${r > 2.45 && r < 2.75 ? " press" : ""}">${esc(t("create.submit"))}</span></div></div>`;
    }
    const pressed = r > 3.85 && r < 4.1;
    return `<div class="fu" style="opacity:${op}"><div class="fu-card" dir="${dir}">
      <h4>${esc(t("org.title", { name: "Markus" }))}</h4>
      <div class="fu-label">${esc(t("org.invite_t"))}</div>
      <div class="fu-link">gift.ceo/contribute#i_8Jq…w2Lk</div>
      <span class="fu-btn${pressed ? " press" : ""}">${esc(t("org.invite_copy"))}</span>${r > 4.0 ? `<span class="fu-ok">✓ ${esc(t("org.copied"))}</span>` : ""}</div></div>`;
  }
  if (time >= 9 && time < 15) {
    const r = time - 9;
    const op = Math.min(ramp(r, 0, 0.35), 1 - ramp(r, 5.65, 6));
    const answer = t("film.c4");
    const k = ramp(r, 2.9, 5.0);
    return `<div class="fu" style="opacity:${op}"><div class="fu-card" dir="${dir}">
      <div class="fu-label">${esc(t("con.for", { name: "Markus" }))}</div>
      <p class="fu-q">${esc(t("hero.q", { name: "Markus" }))}</p>
      <img class="fu-photo" src="/media/img/caliper-hands-480.jpg" alt="" style="opacity:${ramp(r, 0.9, 1.3)};transform:scale(${0.92 + 0.08 * ramp(r, 0.9, 1.3)})">
      <div class="fu-a">${esc(typed(answer, k))}${caret(r > 2.6 && r < 5.2, r)}</div>
      <div class="fu-by" style="opacity:${ramp(r, 5.0, 5.3)}">— <bdi>Joel</bdi></div></div></div>`;
  }
  return "";
}
export const cueAt = time => { const c = CUES.find(c => time >= c.from && time < c.to); return c ? t("film." + c.id) : ""; };

const I = {
  play: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg>',
  cc: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M10.5 10.3a2.3 2.3 0 1 0 0 3.4M17 10.3a2.3 2.3 0 1 0 0 3.4"/></svg>',
  on: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M4 9.5v5h3.5L12 18V6L7.5 9.5z" fill="currentColor"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/></svg>',
  off: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M4 9.5v5h3.5L12 18V6L7.5 9.5z" fill="currentColor"/><path d="M16 9.5l5 5M21 9.5l-5 5"/></svg>'
};
const clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export function mountFilm(root) {
  const tall = matchMedia("(max-width: 759px) and (orientation: portrait)").matches;
  const file = tall ? "9x16" : "16x9";
  root.classList.toggle("tall", tall);
  root.innerHTML = `
    <img class="poster" src="/media/film/for-markus-${file}-poster.jpg" alt="" width="${tall ? 720 : 1280}" height="${tall ? 1280 : 720}" loading="lazy" decoding="async">
    <button type="button" class="start"><span>${I.play}<b data-i18n="hero.watch"></b></span></button>`;
  root.querySelector("[data-i18n]").textContent = t("hero.watch");
  let video, started = false, subs = true, raf = 0;

  const begin = () => {
    if (started) return;
    started = true;
    root.querySelector(".start").remove();
    // The video element — and therefore the download — only exists after an
    // explicit press. Until then a visitor has paid for one poster image.
    root.insertAdjacentHTML("beforeend", `
      <video playsinline preload="auto" muted src="/media/film/for-markus-${file}.mp4" poster="/media/film/for-markus-${file}-poster.jpg" tabindex="-1"></video>
      <div class="uilayer" aria-hidden="true"></div>
      <div class="caption" aria-live="off"><span></span></div>
      <div class="bar">
        <button type="button" class="pp">${I.pause}</button>
        <input type="range" min="0" max="${DURATION}" step="0.1" value="0">
        <output>0:00 / 0:30</output>
        <button type="button" class="cc" aria-pressed="true">${I.cc}</button>
        <button type="button" class="snd" aria-pressed="false">${I.off}</button>
      </div>`);
    video = root.querySelector("video");
    const layer = root.querySelector(".uilayer"), cap = root.querySelector(".caption span");
    const pp = root.querySelector(".pp"), range = root.querySelector("input"), out = root.querySelector("output");
    const cc = root.querySelector(".cc"), snd = root.querySelector(".snd");
    let lastUi = null;

    const labels = () => {
      pp.setAttribute("aria-label", t(video.paused ? "film.play" : "film.pause"));
      pp.innerHTML = video.paused ? I.play : I.pause;
      range.setAttribute("aria-label", t("film.seek"));
      cc.setAttribute("aria-label", t("film.subs"));
      snd.setAttribute("aria-label", t(video.muted ? "film.sound_on" : "film.sound_off"));
      snd.innerHTML = video.muted ? I.off : I.on;
      snd.setAttribute("aria-pressed", String(!video.muted));
      video.setAttribute("aria-label", t("film.title"));
    };
    // A real <track> in the reader's language, so the browser's own caption
    // machinery, assistive tech and "picture in picture" all get subtitles;
    // the visible line is drawn by us for consistent styling.
    const track = () => {
      video.querySelectorAll("track").forEach(tr => tr.remove());
      const tr = document.createElement("track");
      Object.assign(tr, { kind: "subtitles", srclang: lang, label: lang, src: `/media/film/subs/${lang}.vtt`, default: true });
      video.append(tr);
      tr.track.mode = "hidden";
    };
    const paint = () => {
      const now = video.currentTime;
      const html = uiLayer(now);
      if (html !== lastUi) { layer.innerHTML = html; lastUi = html; }
      cap.textContent = subs ? cueAt(now) : "";
      if (document.activeElement !== range) range.value = String(now);
      range.setAttribute("aria-valuetext", `${clock(now)} / ${clock(DURATION)}`);
      out.textContent = `${clock(now)} / ${clock(DURATION)}`;
    };
    const loop = () => { paint(); raf = video.paused ? 0 : requestAnimationFrame(loop); };
    const toggle = () => { if (video.paused) { if (video.ended) video.currentTime = 0; video.play(); } else video.pause(); };

    video.addEventListener("play", () => { labels(); if (!raf) loop(); });
    video.addEventListener("pause", () => { labels(); paint(); });
    video.addEventListener("seeked", paint);
    video.addEventListener("click", toggle);
    pp.addEventListener("click", toggle);
    range.addEventListener("input", () => { video.currentTime = Number(range.value); paint(); });
    cc.addEventListener("click", () => { subs = !subs; cc.setAttribute("aria-pressed", String(subs)); paint(); });
    snd.addEventListener("click", () => { video.muted = !video.muted; labels(); });
    root.addEventListener("keydown", e => {
      if (e.target === range && ["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
      const k = e.key.toLowerCase();
      if (k === " " || k === "k") { if (e.target.tagName === "BUTTON" && k === " ") return; e.preventDefault(); toggle(); }
      else if (k === "c") { cc.click(); }
      else if (k === "m") { snd.click(); }
      else if (k === "arrowright") { video.currentTime = Math.min(DURATION, video.currentTime + 5); }
      else if (k === "arrowleft") { video.currentTime = Math.max(0, video.currentTime - 5); }
    });
    document.addEventListener("gg:lang", () => { track(); labels(); lastUi = null; paint(); });
    track(); labels();
    // The film only ever starts because the visitor pressed Play, so it starts
    // with its music. Nothing plays before that press. If the browser still
    // refuses sound, the film plays silent with subtitles — the story is
    // complete either way — and sound is one labelled button away.
    video.muted = false;
    video.play().then(labels).catch(() => { video.muted = true; labels(); video.play().catch(() => labels()); });
    pp.focus();
  };
  root.querySelector(".start").addEventListener("click", begin);
  document.addEventListener("gg:lang", () => { const b = root.querySelector(".start b"); if (b) b.textContent = t("hero.watch"); });
  return { begin, get video() { return video; } };
}

export function transcriptHtml() {
  return SCENES.map(s => `<li><time>${clock(s.from)}–${clock(s.to)}</time><div><small>${esc(t("film." + s.id))}</small>${s.cues.map(c => `<q>${esc(t("film." + c))}</q>`).join("")}</div></li>`).join("");
}
