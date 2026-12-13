// The language addresses, shared by build-pages.mjs and build-languages.mjs
// so the hreflang lines both write are the same lines.
//
// English is the root (https://gift.ceo/demo.html) and the x-default; every
// other language has its own address (https://gift.ceo/fr/demo.html). The
// page names are the ones in assets/langpath.js, which the browser uses.
export const SITE = "https://gift.ceo";
export const CODES = ["ar", "bg", "bn", "cs", "da", "de", "el", "en", "es", "et", "fi", "fr", "ga", "hi", "hr", "hu", "id", "it", "ja", "ko",
  "lt", "lv", "ms", "mt", "nl", "pl", "pt", "ro", "ru", "sk", "sl", "sv", "sw", "th", "tr", "ur", "vi", "zh"];
export const RTL = ["ar", "ur"];

// "" is the home page. Which runtime fills the page decides which
// dictionary it reads: gg = locales/gg/<code>.json, app = locales/<code>.json.
export const PAGES = [
  { page: "", file: "index.html", kind: "gg" },
  { page: "demo.html", file: "demo.html", kind: "gg" },
  { page: "create.html", file: "create.html", kind: "gg" },
  { page: "pack.html", file: "pack.html", kind: "gg" },
  { page: "register.html", file: "register.html", kind: "app" }
];

export const address = (code, page) => SITE + (code === "en" ? "/" : "/" + code + "/") + page;

export const hreflang = page => CODES.map(c => `<link rel="alternate" hreflang="${c}" href="${address(c, page)}">`).join("\n")
  + `\n<link rel="alternate" hreflang="x-default" href="${address("en", page)}">`;
