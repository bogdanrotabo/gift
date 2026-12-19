// The visit count beside "Swiss made", on every page of gift.ceo.
//
// gift.ceo counts page views and nothing else: no cookie, no visitor id, no IP
// (see privacy.html and migration 0007). So this shows *visits*, never
// "visitors", and there is no "online now": the site does not know who is
// here, and will not pretend to. The number is one aggregate from
// public_visit_count(); no row of page_views leaves the database.
const URL_ = "https://api.gift.ceo/rest/v1/rpc/public_visit_count";
const KEY = "sb_publishable_e5BQ_LFaIGCE-QJlKIxVgg_NkzlUgET";
const WORDS = {en:"visits",ro:"vizite",de:"Besuche",it:"visite",fr:"visites",es:"visitas",pt:"visitas",zh:"次访问",ar:"زيارة",ja:"回の訪問",ko:"회 방문",ru:"посещений",ms:"lawatan",hi:"विज़िट",sw:"ziara",vi:"lượt truy cập",th:"การเข้าชม",id:"kunjungan",tr:"ziyaret",bn:"ভিজিট",ur:"وزٹس",bg:"посещения",cs:"návštěv",hr:"posjeta",da:"besøg",et:"külastust",fi:"käyntiä",el:"επισκέψεις",ga:"cuairteanna",lv:"apmeklējumi",lt:"apsilankymų",hu:"látogatás",mt:"żjarat",nl:"bezoeken",pl:"odwiedzin",sk:"návštev",sl:"obiskov",sv:"besök"};

let count = null;
let loading = null;
const pills = new Set();
const code = () => (document.documentElement.lang || "en").toLowerCase().split("-")[0];

function paint() {
  if (count === null) return;
  let n; try { n = new Intl.NumberFormat(code()).format(count); } catch { n = String(count); }
  for (const p of pills) {
    if (!p.isConnected) { pills.delete(p); continue; }
    p.firstChild.textContent = n;
    p.lastChild.textContent = WORDS[code()] || WORDS.en;
    p.hidden = false;
  }
}

function load() {
  if (loading) return loading;
  loading = fetch(URL_, {
    method: "POST", credentials: "omit", cache: "no-store",
    headers: { apikey: KEY, "Content-Type": "application/json" }, body: "{}",
  }).then(r => (r.ok ? r.json() : null)).then(v => {
    if (Number.isSafeInteger(v) && v >= 0) { count = v; paint(); }
  }).catch(() => {}).finally(() => { setTimeout(() => { loading = null; }, 60000); });
  return loading;
}

// `origin` is the .top-origin line. Idempotent: a rebuilt masthead keeps one pill.
export function mountVisits(origin) {
  if (!origin || origin.querySelector(".top-visits")) return;
  origin.insertAdjacentHTML("beforeend", '<span class="top-visits" hidden><b dir="ltr"></b> <span></span></span>');
  pills.add(origin.querySelector(".top-visits"));
  paint();
  load();
}

new MutationObserver(paint).observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });
