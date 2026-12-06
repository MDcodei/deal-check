// Direct-lookup directory: each store's own search page, so the agent can look
// a product up on the seller's site instead of relying on web search alone.
//
// Templates were checked on 2026-12-05 with a plain, honestly identified fetch:
// - returned real search results: Amazon, Sony, Bose, Apple, Dell
// - loaded but render results with JavaScript (the page reads as empty, which
//   counts as "couldn't locate", never as "no listing"): Best Buy, Target,
//   Costco, Samsung, LG, Lenovo, HP, Logitech, Dyson
// - blocked plain fetches, so the template follows the site's own search form
//   but couldn't be fetch-verified: Walmart, B&H, Newegg, Adorama
// A wrong template is safe: a 404 or empty search page never counts as "not found".

import { registrableDomain } from "./checklist";

export interface StoreEntry {
  /** Checklist key for retailers; brand key for manufacturer stores. */
  key: string;
  name: string;
  /** Host the store's pages live on (used for the permission request). */
  host: string;
  /** Lowercase brand names whose official store this is (manufacturers only). */
  brands?: string[];
  search: (q: string) => string;
}

const enc = encodeURIComponent;

export const RETAILER_STORES: StoreEntry[] = [
  { key: "amazon", name: "Amazon", host: "www.amazon.com", search: (q) => `https://www.amazon.com/s?k=${enc(q)}` },
  {
    key: "bestbuy",
    name: "Best Buy",
    host: "www.bestbuy.com",
    search: (q) => `https://www.bestbuy.com/site/searchpage.jsp?st=${enc(q)}`,
  },
  { key: "walmart", name: "Walmart", host: "www.walmart.com", search: (q) => `https://www.walmart.com/search?q=${enc(q)}` },
  { key: "target", name: "Target", host: "www.target.com", search: (q) => `https://www.target.com/s?searchTerm=${enc(q)}` },
  { key: "bh", name: "B&H Photo", host: "www.bhphotovideo.com", search: (q) => `https://www.bhphotovideo.com/c/search?q=${enc(q)}` },
  { key: "newegg", name: "Newegg", host: "www.newegg.com", search: (q) => `https://www.newegg.com/p/pl?d=${enc(q)}` },
  { key: "costco", name: "Costco", host: "www.costco.com", search: (q) => `https://www.costco.com/s?keyword=${enc(q)}` },
  { key: "adorama", name: "Adorama", host: "www.adorama.com", search: (q) => `https://www.adorama.com/l/?searchinfo=${enc(q)}` },
];

export const MANUFACTURER_STORES: StoreEntry[] = [
  {
    key: "sony",
    name: "Sony",
    host: "electronics.sony.com",
    brands: ["sony"],
    // Note: electronics.sony.com/search?q=… is a 404 page; the path form is the real one.
    search: (q) => `https://electronics.sony.com/search/${enc(q)}`,
  },
  { key: "bose", name: "Bose", host: "www.bose.com", brands: ["bose"], search: (q) => `https://www.bose.com/search?q=${enc(q)}` },
  { key: "apple", name: "Apple", host: "www.apple.com", brands: ["apple"], search: (q) => `https://www.apple.com/us/search/${enc(q)}` },
  { key: "dell", name: "Dell", host: "www.dell.com", brands: ["dell", "alienware"], search: (q) => `https://www.dell.com/en-us/search/${enc(q)}` },
  {
    key: "samsung",
    name: "Samsung",
    host: "www.samsung.com",
    brands: ["samsung"],
    search: (q) => `https://www.samsung.com/us/search/searchMain/?listType=g&searchTerm=${enc(q)}`,
  },
  { key: "lg", name: "LG", host: "www.lg.com", brands: ["lg", "lg electronics"], search: (q) => `https://www.lg.com/us/search?search=${enc(q)}` },
  {
    key: "lenovo",
    name: "Lenovo",
    host: "www.lenovo.com",
    brands: ["lenovo"],
    search: (q) => `https://www.lenovo.com/us/en/search?text=${enc(q)}`,
  },
  { key: "hp", name: "HP", host: "www.hp.com", brands: ["hp", "hewlett-packard"], search: (q) => `https://www.hp.com/us-en/shop/sitesearch?keyword=${enc(q)}` },
  {
    key: "logitech",
    name: "Logitech",
    host: "www.logitech.com",
    brands: ["logitech", "logitech g"],
    search: (q) => `https://www.logitech.com/en-us/search?q=${enc(q)}`,
  },
  { key: "dyson", name: "Dyson", host: "www.dyson.com", brands: ["dyson"], search: (q) => `https://www.dyson.com/search-results?query=${enc(q)}` },
];

const ALL = [...MANUFACTURER_STORES, ...RETAILER_STORES];

/** Directory entry for a URL, host or domain (matched on registrable domain). */
export function storeFor(urlOrDomain: string): StoreEntry | null {
  const d = registrableDomain(urlOrDomain.includes("://") ? urlOrDomain : `https://${urlOrDomain.replace(/^\.+/, "")}`);
  return (d && ALL.find((s) => registrableDomain(`https://${s.host}`) === d)) || null;
}

export function manufacturerStoreForBrand(brand: string | null | undefined): StoreEntry | null {
  if (!brand) return null;
  const b = brand.trim().toLowerCase();
  return MANUFACTURER_STORES.find((s) => s.brands!.some((x) => b === x || b.startsWith(`${x} `))) ?? null;
}

/** Brand from the extracted data, or else a known brand the title starts with. */
export function manufacturerStoreForProduct(p: { brand: string | null; title: string | null } | null): StoreEntry | null {
  if (!p) return null;
  const byBrand = manufacturerStoreForBrand(p.brand);
  if (byBrand) return byBrand;
  const t = (p.title ?? "").trim().toLowerCase();
  return MANUFACTURER_STORES.find((s) => s.brands!.some((b) => t.startsWith(`${b} `))) ?? null;
}

/** The permission pattern DealAgent asks for to read a store. */
export function originFor(entry: StoreEntry): string {
  return `https://${entry.host}/*`;
}

/** Is this URL one of the directory's search pages (vs. a product page)? */
export function isStoreSearchUrl(url: string): boolean {
  const s = storeFor(url);
  if (!s) return false;
  try {
    const u = new URL(url);
    const t = new URL(s.search("QQQ"));
    if (u.hostname !== t.hostname) return false;
    const prefix = t.pathname.split("QQQ")[0];
    return u.pathname.startsWith(prefix) && [...t.searchParams.keys()].every((k) => u.searchParams.has(k));
  } catch {
    return false;
  }
}

/** Explicit "nothing found" wording on a search page. */
export const NO_RESULTS_RE =
  /\b(no|0|zero) (results|matches|products|items)( were)? found\b|\bno results for\b|\b(did not|didn't) match any\b|\b(couldn't|could not|can't|cannot) find any (results|products|matches|items)\b|\bwe found 0\b|\breturned no results\b|\b0 results for\b|\bno exact matches\b/i;

export type SearchPageState = "results" | "no_results" | "unreadable";

/**
 * How a fetched search page reads. "no_results" only when the page says so;
 * an empty (JavaScript-rendered) page is "unreadable", never "no_results".
 */
export function classifySearchPage(text: string, matchingLinks: number): SearchPageState {
  if (matchingLinks > 0) return "results";
  if (NO_RESULTS_RE.test(text)) return "no_results";
  if (/\bresults?\b/i.test(text) && /\$\s?\d/.test(text)) return "results";
  return "unreadable";
}
