// gift.ceo — the share bar at the bottom of every public page, just above the
// footer. Shared by both halves of the site: assets/gg.js (group gifts) and
// assets/app.js (the CEO register) each hand over their own t() so the words
// come from their own locale files (key "share.*"). Network names stay as
// they are in every language.
//
// It always shares the home page, never the page it sits on: a company or a
// gift page has its own address, but the bar is about the site.
//
// Private pages (anything noindex: organiser, contributor, recipient, album,
// dashboard, admin, sign-in) get no bar, so a token in the address can never
// be pushed into a share link by accident.

const URL_ = "https://gift.ceo/";
const TEXT = "One gift. A story from everyone.";
const SUBJECT = "gift.ceo";

const enc = encodeURIComponent;

function isPrivate() {
  if (location.pathname.startsWith("/admin")) return true;
  const robots = document.querySelector('meta[name="robots"]');
  return !!(robots && /noindex/i.test(robots.getAttribute("content") || ""));
}

async function copy(text) {
  try { await navigator.clipboard.writeText(text); return true; }
  catch (e) {
    const ta = document.createElement("textarea");
    ta.value = text; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.append(ta); ta.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch (e2) {}
    ta.remove();
    return ok;
  }
}

function html() {
  const u = enc(URL_), tx = enc(TEXT);
  const a = (href, name) => `<a class="sb-btn" href="${href}" target="_blank" rel="noopener">${name}</a>`;
  return `<div class="sharebar" data-share-url="${URL_}" data-share-text="${TEXT}"><div class="wrap">
  <span class="sb-k" data-i18n="share.label">Share gift.ceo</span>
  <button class="sb-btn" type="button" data-share-copy data-i18n="share.copy">Copy link</button>
  ${a(`https://x.com/intent/post?text=${tx}&amp;url=${u}`, "X")}
  ${a(`https://wa.me/?text=${tx}%20${u}`, "WhatsApp")}
  ${a(`https://t.me/share/url?url=${u}&amp;text=${tx}`, "Telegram")}
  ${a(`https://www.facebook.com/sharer/sharer.php?u=${u}`, "Facebook")}
  ${a(`https://www.linkedin.com/sharing/share-offsite/?url=${u}`, "LinkedIn")}
  ${a(`https://www.threads.net/intent/post?text=${tx}%20${u}`, "Threads")}
  ${a(`https://www.reddit.com/submit?url=${u}&amp;title=${tx}`, "Reddit")}
  <a class="sb-btn" href="mailto:?subject=${enc(SUBJECT)}&amp;body=${tx}%0A%0A${u}" data-share-mail>Email</a>
  <button class="sb-btn" type="button" data-share-tiktok>TikTok</button>
  <button class="sb-btn" type="button" data-share-sheet data-i18n="share.more" hidden>More</button>
  <span class="sb-msg" role="status" aria-live="polite"></span>
</div></div>`;
}

// Idempotent: both runtimes rebuild their footer on a language change, and
// the bar must neither double up nor lose its listeners when they do.
export function mountShareBar({ t, translate } = {}) {
  if (isPrivate()) return null;
  let bar = document.querySelector(".sharebar");
  if (bar) { if (translate) translate(bar); return bar; }

  const tmp = document.createElement("template");
  tmp.innerHTML = html().trim();
  bar = tmp.content.firstElementChild;
  const foot = document.querySelector("footer[data-footer]");
  if (foot) foot.before(bar); else document.body.append(bar);
  if (translate) translate(bar);

  const say = key => (t ? t(key) : key);
  const msg = bar.querySelector(".sb-msg");
  let msgTimer;
  const flash = text => {
    msg.textContent = text;
    clearTimeout(msgTimer);
    msgTimer = setTimeout(() => { msg.textContent = ""; }, 5000);
  };

  const copyBtn = bar.querySelector("[data-share-copy]");
  let copyTimer;
  copyBtn.addEventListener("click", async () => {
    if (!(await copy(URL_))) return;
    copyBtn.textContent = say("share.copied");
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => { copyBtn.textContent = say("share.copy"); }, 1800);
  });

  bar.querySelector("[data-share-tiktok]").addEventListener("click", () => {
    // The copy starts while this page still has focus; the new tab opens
    // inside the same click, so no popup blocker treats it as unasked.
    const copied = copy(URL_);
    window.open("https://www.tiktok.com/", "_blank", "noopener");
    copied.then(ok => { if (ok) flash(say("share.tiktok")); });
  });

  const sheet = bar.querySelector("[data-share-sheet]");
  if (typeof navigator.share === "function") {
    sheet.hidden = false;
    sheet.addEventListener("click", () => {
      navigator.share({ title: "gift.ceo", text: TEXT, url: URL_ }).catch(() => {});
    });
  }
  return bar;
}
