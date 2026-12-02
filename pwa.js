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
