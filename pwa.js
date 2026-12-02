/* Registers the service worker (installable app) and, once a day, the first
 * time the site is opened or brought back to the front, refreshes it:
 *   - asks the browser for a new /sw.js,
 *   - empties the image/font cache so every picture is fetched fresh,
 *   - reloads once if a new service worker took over during that check.
 * A page that is just being read is never reloaded at any other time.
 */
(function () {
  if (!("serviceWorker" in navigator)) return;
  var SITE = "gift";
  var KEY = SITE + "-pwa-last-update";
  var DAY = 24 * 60 * 60 * 1000;
  var checkedAt = 0;
  var hadController = !!navigator.serviceWorker.controller;
  var reloaded = false;

  navigator.serviceWorker.addEventListener("controllerchange", function () {
    // Only right after the daily check, only once, and never on the very
    // first visit (when the worker takes control for the first time).
    if (!hadController || reloaded || Date.now() - checkedAt > 30000) return;
    reloaded = true;
    location.reload();
  });

  function daily(reg) {
    var last = 0;
    try { last = Number(localStorage.getItem(KEY)) || 0; } catch (e) {}
    if (Date.now() - last < DAY) return;
    try { localStorage.setItem(KEY, String(Date.now())); } catch (e) {}
    checkedAt = Date.now();
    if (window.caches) caches.delete(SITE + "-assets").catch(function () {});
    reg.update().catch(function () {});
  }

  function start() {
    navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" }).then(function (reg) {
      daily(reg);
      document.addEventListener("visibilitychange", function () {
        if (document.visibilityState === "visible") daily(reg);
      });
    }).catch(function () {});
  }

  if (document.readyState === "complete") start();
  else window.addEventListener("load", start);
})();

/* "Install app": a small chip at the bottom of the page.
 *   Android / Chrome / Edge: shown once the browser says the site can be
 *     installed; a tap opens the browser's own install dialog.
 *   iPhone / iPad (Safari): shown after a few seconds; a tap explains
 *     Share -> Add to Home Screen, since Safari has no install dialog.
 * Never shown inside the installed app, on /admin, or for 30 days after
 * somebody closes it. Styled from script (no <style>), so every site's
 * Content-Security-Policy allows it.
 */
(function () {
  var NAME = "gift";
  var KEY = NAME + "-install-dismissed";
  var standalone = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  if (standalone || location.pathname.indexOf("/admin") === 0) return;
  try { if (Date.now() - (Number(localStorage.getItem(KEY)) || 0) < 30 * 864e5) return; } catch (e) {}

  var T = {
    en: ["Install app", "Tap the Share button", "then “Add to Home Screen”", "Close"],
    de: ["App installieren", "Tippe auf Teilen", "dann „Zum Home-Bildschirm“", "Schliessen"],
    fr: ["Installer l’app", "Touchez Partager", "puis « Sur l’écran d’accueil »", "Fermer"],
    it: ["Installa l’app", "Tocca Condividi", "poi “Aggiungi alla schermata Home”", "Chiudi"],
    es: ["Instalar app", "Toca Compartir", "y luego “Añadir a pantalla de inicio”", "Cerrar"],
    pt: ["Instalar app", "Toque em Partilhar", "depois “Adicionar ao ecrã principal”", "Fechar"],
    nl: ["App installeren", "Tik op Deel", "en dan ‘Zet op beginscherm’", "Sluiten"],
    ro: ["Instalează aplicația", "Apasă pe Partajare", "apoi „Adaugă pe ecranul principal”", "Închide"]
  };
  function t(i) {
    var l = (document.documentElement.lang || "en").slice(0, 2).toLowerCase();
    return (T[l] || T.en)[i];
  }

  var ua = navigator.userAgent;
  var ios = /iphone|ipad|ipod/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  var iosSafari = ios && /safari/i.test(ua) && !/crios|fxios|edgios|opios/i.test(ua);
  var deferred = null, chip = null;

  function colours() {
    var m = document.querySelector('meta[name="theme-color"]');
    var bg = (m && m.content) || "#151515";
    var h = bg.replace("#", "");
    if (h.length === 3) h = h.replace(/./g, "$&$&");
    var n = parseInt(h, 16);
    var lum = isNaN(n) ? 0 : (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255));
    return lum > 160 ? { bg: "#1a1a1a", fg: "#ffffff" } : { bg: "#ffffff", fg: "#1a1a1a" };
  }
  function css(el, s) { for (var k in s) el.style[k] = s[k]; return el; }

  function close() {
    try { localStorage.setItem(KEY, String(Date.now())); } catch (e) {}
    if (chip) chip.remove();
    chip = null;
  }

  function show() {
    if (chip || !document.body) return;
    var c = colours();
    chip = css(document.createElement("div"), {
      position: "fixed", left: "16px", bottom: "calc(16px + env(safe-area-inset-bottom, 0px))",
      zIndex: "2147483000", display: "flex", alignItems: "center", gap: "2px",
      background: c.bg, color: c.fg, borderRadius: "999px",
      boxShadow: "0 4px 18px rgba(0,0,0,.28)", font: "600 14px/1.2 system-ui, -apple-system, sans-serif",
      maxWidth: "calc(100vw - 32px)"
    });
    chip.setAttribute("role", "region");
    chip.setAttribute("aria-label", t(0));
    var go = css(document.createElement("button"), {
      background: "none", border: "0", color: "inherit", font: "inherit",
      padding: "11px 6px 11px 16px", cursor: "pointer", display: "flex", alignItems: "center", gap: "8px"
    });
    go.type = "button";
    go.textContent = "⬇  " + t(0);
    var x = css(document.createElement("button"), {
      background: "none", border: "0", color: "inherit", font: "400 20px/1 system-ui, sans-serif",
      padding: "8px 14px 10px 8px", cursor: "pointer", opacity: ".7"
    });
    x.type = "button";
    x.textContent = "×";
    x.setAttribute("aria-label", t(3));
    x.addEventListener("click", close);
    go.addEventListener("click", function () {
      if (deferred) {
        deferred.prompt();
        deferred.userChoice.then(function (r) { deferred = null; if (r && r.outcome === "accepted") close(); else if (chip) { chip.remove(); chip = null; } });
        return;
      }
      if (iosSafari) {
        go.textContent = t(1) + " ⬆︎ " + t(2);
        go.style.whiteSpace = "normal";
        go.style.textAlign = "left";
      }
    });
    chip.appendChild(go);
    chip.appendChild(x);
    document.body.appendChild(chip);
  }

  window.addEventListener("beforeinstallprompt", function (e) {
    e.preventDefault();
    deferred = e;
    setTimeout(show, 3000);
  });
  window.addEventListener("appinstalled", close);
  if (iosSafari) setTimeout(show, 4000);
})();
