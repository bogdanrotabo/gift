/* Service worker: makes the site installable on a phone and keeps the
 * installed copy current.
 *
 * Pages, scripts, styles and JSON always come from the network first, so a
 * deploy is visible on the very next open. The cached copy is only there for
 * a dead or very slow connection. Images and fonts are served from the cache,
 * and that cache is emptied once a day by /pwa.js, the first time the site is
 * opened that day, so they are refreshed daily too.
 *
 * Nothing from another origin is touched (database, payments, analytics),
 * and neither is /admin: those must always be live.
 */
var SITE = "gift";
var VERSION = "1";
var PAGES = SITE + "-pages-v" + VERSION;
var ASSETS = SITE + "-assets"; // emptied daily by /pwa.js
var TIMEOUT = 3000;

self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(PAGES)
      .then(function (cache) { return cache.add(new Request("/", { cache: "no-store" })); })
      .catch(function () {})
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) {
        return k.indexOf(SITE + "-pages-") === 0 && k !== PAGES;
      }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

function networkFirst(request) {
  return new Promise(function (resolve) {
    var done = false;
    function answer(r) { if (!done && r) { done = true; clearTimeout(timer); resolve(r); } }
    function fromCache() {
      return caches.match(request, { ignoreSearch: true }).then(function (hit) {
        if (hit) return hit;
        return request.mode === "navigate" ? caches.match("/") : undefined;
      });
    }
    var timer = setTimeout(function () { fromCache().then(answer); }, TIMEOUT);
    fetch(request).then(function (res) {
      if (res && res.status === 200 && res.type === "basic") {
        var copy = res.clone();
        // Stored without the query: a fallback copy per path is enough, and
        // private links (?token=...) do not each leave a page behind.
        var key = new URL(request.url);
        caches.open(PAGES).then(function (c) { c.put(key.origin + key.pathname, copy); });
      }
      answer(res);
    }).catch(function () {
      fromCache().then(function (hit) { answer(hit || Response.error()); });
    });
  });
}

function cacheFirst(request) {
  return caches.open(ASSETS).then(function (cache) {
    return cache.match(request).then(function (hit) {
      if (hit) return hit;
      return fetch(request).then(function (res) {
        if (res && res.status === 200 && res.type === "basic") cache.put(request, res.clone());
        return res;
      });
    });
  });
}

self.addEventListener("fetch", function (event) {
  var request = event.request;
  if (request.method !== "GET") return;
  var url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  var path = url.pathname;
  if (path.indexOf("/admin") === 0 || path.indexOf("/cdn-cgi/") === 0 || path.indexOf("/api/") === 0) return;
  if (path === "/sw.js") return;
  // Audio and video are streamed in ranges (Safari insists on it): left to
  // the browser, never answered from the cache.
  if (request.headers.has("range") || /\.(mp3|mp4|webm|m4a|mov)$/i.test(path)) return;

  if (/\.(png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|otf)$/i.test(path)) {
    event.respondWith(cacheFirst(request));
    return;
  }
  event.respondWith(networkFirst(request));
});
