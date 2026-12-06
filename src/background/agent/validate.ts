// Validates the agent's final structured output and enforces the evidence
// rules in code, so the UI never renders a price whose label we can't back up,
// and coverage is reported from what the extension actually saw happen.

import {
  CHECKLIST,
  checklistByName,
  checklistFor,
  isSellersOwnDomain,
  isTrackerDomain,
  queryMentions,
  registrableDomain,
} from "../../shared/checklist";
import { isStoreSearchUrl, type SearchPageState } from "../../shared/storeDirectory";
import type { VariantData } from "../../shared/pageData";
import type {
  AgentResult,
  Availability,
  CheckedEntry,
  CheckedStatus,
  ExtractedProduct,
  Offer,
  OtherColorOffer,
  PriceLabel,
  PriceObservation,
  Preferences,
  ProductCheckResult,
  ResearchResult,
  Verdict,
} from "../../shared/types";

export class ValidationError extends Error {
  constructor(readonly problems: string[]) {
    super(`Result failed validation: ${problems.join("; ")}`);
  }
}

export interface FetchAttempt {
  url: string;
  domain: string | null;
  tool: "fetch_page" | "web_fetch" | "store_search";
  /** A store's own search page, or a product (or other) page. */
  purpose: "search" | "page";
  ok: boolean;
  /** e.g. "refused", "blocked", "not_permitted", "http", "url_not_allowed". */
  errorKind: string | null;
  httpStatus: number | null;
  /** For search pages that loaded: what they showed. */
  searchState: SearchPageState | null;
  /**
   * A real not-found: the store's own search page said nothing matched, or a
   * product URL returned 404/410. (A 404 on a search URL is not one.)
   */
  notFound: boolean;
}

export interface PageDataEntry extends VariantData {
  /** The page whose HTML embedded this entry. */
  readFrom: string;
}

export interface Evidence {
  page: ExtractedProduct | null;
  prefs: Preferences;
  /** urlKeys whose content was actually read this run. */
  fetchedUrls: Set<string>;
  /** urlKeys that appeared in web search results this run. */
  searchUrls: Set<string>;
  searchQueries: string[];
  fetchAttempts: FetchAttempt[];
  /** urlKey → titles of pages read this run (for variant checks). */
  pageTitles: Map<string, string>;
  /** urlKey → stock wording found in the text of pages read this run. */
  pageStock: Map<string, string>;
  /** Per-variant price/stock/delivery embedded in pages read this run. */
  pageData: PageDataEntry[];
  /** "Color is flexible": other-color offers may count toward the verdict. */
  colorFlexible: boolean;
  /** Price history read from storage before the run (product checks). */
  history: PriceObservation[] | null;
  thorough: boolean;
}

const LABELS: PriceLabel[] = [
  "verified on page",
  "fetched from retailer page",
  "from third-party tracker",
  "from search snippet",
];
const LABEL_STRENGTH: Record<PriceLabel, number> = {
  "verified on page": 3,
  "fetched from retailer page": 2,
  "from third-party tracker": 1,
  "from search snippet": 0,
};
const VERDICTS: Verdict[] = ["Good deal", "Wait", "Better elsewhere", "Not enough data"];
const OUTCOMES = ["price_found", "blocked", "no_listing", "not_located", "not_sold", "no_price", "not_attempted"];
const AVAILABILITY: Availability[] = ["in stock", "out of stock", "pickup only", "limited stock", "preorder", "unknown"];
const PRICE_KINDS = { "single price": "single", "price range": "range", "metadata only": "metadata" } as const;

/** host (no www) + path (no trailing slash), lowercased. Query/hash ignored. */
export function urlKey(u: string): string | null {
  try {
    const x = new URL(u);
    if (x.protocol !== "https:" && x.protocol !== "http:") return null;
    return `${x.hostname.replace(/^www\./, "")}${x.pathname.replace(/\/+$/, "")}`.toLowerCase();
  } catch {
    return null;
  }
}

// --- Shape checks ----------------------------------------------------------

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string";
const isNumOrNull = (v: unknown) => v === null || (typeof v === "number" && Number.isFinite(v));
const isStrOrNull = (v: unknown) => v === null || typeof v === "string";

function checkOffer(o: unknown, path: string, problems: string[]): o is Obj {
  if (!isObj(o)) return problems.push(`${path} is not an object`), false;
  if (!isStr(o.retailer) || !o.retailer.trim()) problems.push(`${path}.retailer missing`);
  if (!isNumOrNull(o.price) || (typeof o.price === "number" && o.price <= 0)) problems.push(`${path}.price invalid`);
  if (!isNumOrNull(o.shipping) || (typeof o.shipping === "number" && o.shipping < 0)) problems.push(`${path}.shipping invalid`);
  if (!isStrOrNull(o.currency)) problems.push(`${path}.currency invalid`);
  if (!isStr(o.url) || !urlKey(o.url)) problems.push(`${path}.url is not a valid http(s) URL`);
  if (!LABELS.includes(o.label as PriceLabel)) problems.push(`${path}.label invalid`);
  for (const k of ["seller", "condition", "note", "variant", "fulfillment"]) if (!isStrOrNull(o[k])) problems.push(`${path}.${k} invalid`);
  if (!["yes", "no", "unknown"].includes(o.same_variant as string)) problems.push(`${path}.same_variant invalid`);
  if (!((o.price_kind as string) in PRICE_KINDS)) problems.push(`${path}.price_kind invalid`);
  if (!AVAILABILITY.includes(o.availability as Availability)) problems.push(`${path}.availability invalid`);
  return true;
}

function checkStrArray(v: unknown, path: string, problems: string[]) {
  if (!Array.isArray(v) || !v.every(isStr)) problems.push(`${path} must be an array of strings`);
}

export function validateShape(toolName: string, input: unknown): void {
  const problems: string[] = [];
  if (!isObj(input)) throw new ValidationError(["result is not an object"]);
  if (toolName === "submit_product_check") {
    if (!VERDICTS.includes(input.verdict as Verdict)) problems.push("verdict invalid");
    if (!isStr(input.reasoning) || !input.reasoning.trim()) problems.push("reasoning missing");
    if (!Array.isArray(input.offers)) problems.push("offers must be an array");
    else input.offers.forEach((o, i) => checkOffer(o, `offers[${i}]`, problems));
    checkStrArray(input.warnings, "warnings", problems);
    const m = input.manufacturer;
    if (!isObj(m) || !isStr(m.name) || !isStrOrNull(m.domain)) problems.push("manufacturer must be {name, domain}");
    if (!Array.isArray(input.coverage)) problems.push("coverage must be an array");
    else
      input.coverage.forEach((c, i) => {
        if (!isObj(c) || !isStr(c.site) || !OUTCOMES.includes(c.outcome as string) || !isNumOrNull(c.price) || !isStr(c.note))
          problems.push(`coverage[${i}] invalid`);
      });
  } else if (toolName === "submit_research") {
    if (!isStr(input.summary) || !input.summary.trim()) problems.push("summary missing");
    if (!Array.isArray(input.picks)) problems.push("picks must be an array");
    else
      input.picks.forEach((p, i) => {
        if (!isObj(p)) return problems.push(`picks[${i}] is not an object`);
        if (!Number.isInteger(p.rank)) problems.push(`picks[${i}].rank invalid`);
        if (!isStr(p.name)) problems.push(`picks[${i}].name missing`);
        if (!isStr(p.why)) problems.push(`picks[${i}].why missing`);
        if (!Array.isArray(p.offers)) problems.push(`picks[${i}].offers must be an array`);
        else p.offers.forEach((o, j) => checkOffer(o, `picks[${i}].offers[${j}]`, problems));
      });
    checkStrArray(input.caveats, "caveats", problems);
    if (!Array.isArray(input.sources) || !input.sources.every((s) => isObj(s) && isStr(s.title) && isStr(s.url)))
      problems.push("sources must be an array of {title, url}");
  } else {
    problems.push(`unknown result tool ${toolName}`);
  }
  if (problems.length) throw new ValidationError(problems);
}

// --- Offers: labels, variants, sellers, totals, preference filters ------------

const norm = (s: string) => s.toLowerCase().replace(/^www\./, "").replace(/\.(com|net|co\.uk|ca)$/, "").replace(/[^a-z0-9]/g, "");

function matchesAny(retailer: string, url: string, names: string[]): boolean {
  const r = norm(retailer);
  const h = norm(registrableDomain(url) ?? "");
  return names.some((n) => {
    const k = norm(n);
    return k.length > 1 && (r.includes(k) || h === k || h.includes(k));
  });
}

function isMarketplaceSeller(o: Offer): boolean {
  if (!o.seller) return false;
  const s = norm(o.seller);
  const r = norm(o.retailer);
  return !(s.includes(r) || r.includes(s));
}

function pageKeys(ev: Evidence): Set<string> {
  return new Set([ev.page?.canonicalUrl, ev.page?.url].map((u) => (u ? urlKey(u) : null)).filter(Boolean) as string[]);
}

/**
 * The strongest label the evidence supports for this price, or null if the
 * source URL was never seen this run. The final label is the weaker of this
 * and what the agent claimed — labels are never upgraded.
 */
function supportedLabel(o: Offer, ev: Evidence, mfrDomain: string | null): PriceLabel | null {
  const key = urlKey(o.url);
  if (!key) return null;
  if (pageKeys(ev).has(key)) {
    const p = ev.page?.price;
    return p != null && o.price !== null && Math.abs(p - o.price) < 0.005 ? "verified on page" : null;
  }
  const read = ev.fetchedUrls.has(key);
  if (read) return isSellersOwnDomain(o.url, o.retailer, mfrDomain) ? "fetched from retailer page" : "from third-party tracker";
  // Not opened itself, but the store's own embedded variant data (read on a
  // sibling page) lists this exact URL at this price.
  const pd = pageDataFor(ev, o.url);
  if (pd && o.price !== null && pd.price !== null && Math.abs(pd.price - o.price) < 0.005)
    return isSellersOwnDomain(o.url, o.retailer, mfrDomain) ? "fetched from retailer page" : "from third-party tracker";
  if (ev.searchUrls.has(key)) return "from search snippet";
  return null;
}

// Variant checks done in code, against titles of pages actually read.
const COLORS = [
  "black", "white", "silver", "gray", "grey", "blue", "navy", "midnight", "pink", "red", "green", "gold", "rose",
  "beige", "sand", "cream", "platinum", "purple", "yellow", "orange", "brown", "graphite", "titanium", "starlight", "charcoal",
];

function colorsIn(t: string): Set<string> {
  const l = t.toLowerCase();
  return new Set(COLORS.filter((c) => new RegExp(`\\b${c}\\b`).test(l)).map((c) => (c === "grey" ? "gray" : c)));
}

function modelTokens(t: string): string[] {
  return (t.match(/[a-z0-9]+(?:-[a-z0-9]+)*/gi) ?? [])
    .map((x) => x.toLowerCase().replace(/[^a-z0-9]/g, ""))
    .filter((x) => x.length >= 5 && /[a-z]/.test(x) && /\d/.test(x));
}

function commonPrefix(a: string, b: string): number {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
}

type Check = "match" | "conflict" | "unknown";

/** Color and model compared separately against the product being checked. */
export function variantDetail(page: ExtractedProduct | null, evidenceText: string): { color: Check; model: Check } {
  if (!page?.title || !evidenceText.trim()) return { color: "unknown", model: "unknown" };
  const pageColors = colorsIn(page.title);
  const evColors = colorsIn(evidenceText);
  const pageModels = modelTokens(`${page.title} ${page.mpn ?? ""}`);
  const evModels = modelTokens(evidenceText);
  const modelMatch = evModels.some((e) => pageModels.some((p) => e.startsWith(p) || p.startsWith(e)));
  const modelConflict =
    !modelMatch &&
    evModels.some((e) =>
      pageModels.some((p) => !e.startsWith(p) && !p.startsWith(e) && commonPrefix(e, p) >= Math.min(e.length, p.length) - 1),
    );
  const color: Check =
    pageColors.size === 0 || evColors.size === 0 ? "unknown" : [...evColors].some((c) => pageColors.has(c)) ? "match" : "conflict";
  return { color, model: modelConflict ? "conflict" : modelMatch ? "match" : "unknown" };
}

/** "conflict": evidence shows another color or a sibling model number. */
export function variantCheck(page: ExtractedProduct | null, evidenceText: string): Check {
  const d = variantDetail(page, evidenceText);
  if (d.model === "conflict" || d.color === "conflict") return "conflict";
  if (d.color === "match") return "match";
  if (colorsIn(page?.title ?? "").size === 0 && d.model === "match") return "match";
  return "unknown";
}

const STOCK_OUT_RE =
  /\b(email me when (it'?s )?available|notify me when (it'?s )?available|out of stock|sold out|currently unavailable|temporarily unavailable|no longer available)\b/i;

/** Out-of-stock wording in a page's text, e.g. "Email me when available". */
export function stockSignal(text: string): string | null {
  const m = text.match(STOCK_OUT_RE);
  return m ? m[0] : null;
}

const USED_RE = /\b(refurbished|renewed|used|open[- ]?box|pre-?owned|certified refurb)/i;

function availabilityOf(raw: string | null | undefined): Availability {
  const a = (raw ?? "").toLowerCase();
  if (/outofstock|soldout|discontinued|out of stock|sold out/.test(a)) return "out of stock";
  if (/instoreonly|in store only|pickup only/.test(a)) return "pickup only";
  if (/limited/.test(a)) return "limited stock";
  if (/preorder|pre-order|presale/.test(a)) return "preorder";
  if (/instock|in stock|onlineonly|available/.test(a)) return "in stock";
  return "unknown";
}

function siteName(url: string): string {
  const c = checklistFor(url);
  return c ? c.name.replace(/\s*\(.*\)$/, "") : (registrableDomain(url) ?? url);
}

/** The viewed page as one canonical offer, straight from the extracted data. */
function pageOffer(ev: Evidence): Offer | null {
  const p = ev.page;
  if (!p || p.price == null) return null;
  return {
    retailer: siteName(p.url),
    price: p.price,
    currency: p.currency,
    shipping: null,
    totalCost: null,
    url: p.url,
    label: "verified on page",
    seller: p.seller,
    condition: p.condition,
    note: "the page you're viewing",
    variant: null,
    variantMatch: "same",
    priceKind: "single",
    availability: availabilityOf(p.availability),
    fulfillment: null,
    confirmed: true,
    issues: [],
    verifiedBy: "extracted from the page you're viewing",
    variantKind: "same",
    stockSource: p.availability ? "page data" : null,
  };
}

const strength = (o: Offer) => (o.confirmed ? 10 : 0) + LABEL_STRENGTH[o.label] + (o.price !== null ? 1 : 0);

/** One offer per seller + condition + variant, keeping the best-supported one. */
function dedupeOffers(offers: Offer[]): Offer[] {
  const byKey = new Map<string, Offer>();
  const fmt = (o: Offer) => `${o.currency ?? ""} ${o.price}`.trim();
  for (const o of offers) {
    const key = [
      registrableDomain(o.url) ?? norm(o.retailer),
      norm(o.seller ?? ""),
      norm(o.condition ?? "new").replace(/^new$/, ""),
      o.variantMatch === "different" ? norm(o.variant ?? "other") : "",
    ].join("|");
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, o);
      continue;
    }
    const [keep, drop] =
      strength(o) > strength(prev) || (strength(o) === strength(prev) && (o.price ?? Infinity) < (prev.price ?? Infinity))
        ? [o, prev]
        : [prev, o];
    if (drop.price !== null && drop.price !== keep.price) keep.issues.push(`also seen at ${fmt(drop)} (${drop.label})`);
    byKey.set(key, keep);
  }
  return [...byKey.values()];
}

/** Embedded variant data for a URL: exact match (path + query), else the only entry for that path. */
function exactKey(u: string): string | null {
  const k = urlKey(u);
  if (!k) return null;
  try {
    return k + new URL(u).search;
  } catch {
    return k;
  }
}

function pageDataFor(ev: Evidence, url: string): PageDataEntry | undefined {
  const ek = exactKey(url);
  const exact = ev.pageData.find((d) => exactKey(d.url) === ek);
  if (exact) return exact;
  const k = urlKey(url);
  const byPath = ev.pageData.filter((d) => urlKey(d.url) === k);
  return new Set(byPath.map((d) => exactKey(d.url))).size === 1 ? byPath[0] : undefined;
}

function hostOf(u: string): string {
  try {
    return new URL(u).hostname.replace(/^www\./, "");
  } catch {
    return u;
  }
}

function pathOf(u: string): string {
  try {
    return new URL(u).pathname;
  } catch {
    return u;
  }
}

function describeSource(o: Offer, ev: Evidence): string {
  if (o.price === null) return "no price";
  switch (o.label) {
    case "verified on page":
      return "extracted from the page you're viewing";
    case "fetched from retailer page": {
      const k = urlKey(o.url);
      const a = ev.fetchAttempts.find((x) => x.ok && urlKey(x.url) === k);
      const pd = pageDataFor(ev, o.url);
      if (!a && pd) return `${hostOf(o.url)}'s own page data (variant list embedded in ${pathOf(pd.readFrom)})`;
      return `read on ${hostOf(o.url)}'s own product page${a ? ` (${a.tool === "web_fetch" ? "via Anthropic's fetcher" : "from your browser"})` : ""}`;
    }
    case "from third-party tracker":
      return `seen on ${hostOf(o.url)}, a third-party site`;
    default:
      return "seen only in a search result snippet";
  }
}

function kindOf(o: Offer, page: ExtractedProduct | null, codeText: string): Offer["variantKind"] {
  if (o.variantMatch === "same") return "same";
  if (!page) return o.variantMatch === "different" ? "other model" : "unknown";
  const d = variantDetail(page, codeText);
  if (d.model === "conflict") return "other model";
  if (d.color === "conflict") return "other color";
  return o.variantMatch === "different" ? "other model" : "unknown";
}

interface Enforced {
  offers: Offer[];
  /** Offers whose price is confirmed for their own color (used for other-color offers). */
  colorConfirmed: Set<Offer>;
}

function enforceOffers(
  raw: Obj[],
  ev: Evidence,
  notes: string[],
  mfr: { name: string; domain: string | null } | null,
  withPage: boolean,
): Enforced {
  const out: Offer[] = [];
  const colorConfirmed = new Set<Offer>();
  const keys = pageKeys(ev);
  const mfrDomain = mfr?.domain ?? null;
  let hiddenAvoided = 0;
  let hiddenMarketplace = 0;
  const page = withPage ? pageOffer(ev) : null;

  for (const r of raw) {
    const url = String(r.url);
    if (page && keys.has(urlKey(url) ?? "")) {
      // The agent's copy of the viewed page: keep only the seller if the extractor couldn't find one.
      if (!page.seller && isStr(r.seller)) page.seller = r.seller;
      continue;
    }
    const o: Offer = {
      retailer: String(r.retailer).trim(),
      price: (r.price as number | null) ?? null,
      currency: (r.currency as string | null) ?? null,
      shipping: (r.shipping as number | null) ?? null,
      totalCost: null,
      url,
      label: r.label as PriceLabel,
      seller: (r.seller as string | null) ?? null,
      condition: (r.condition as string | null) ?? null,
      note: (r.note as string | null) ?? null,
      variant: (r.variant as string | null) ?? null,
      variantMatch: r.same_variant === "yes" ? "same" : r.same_variant === "no" ? "different" : "unknown",
      priceKind: PRICE_KINDS[r.price_kind as keyof typeof PRICE_KINDS],
      availability: r.availability as Availability,
      fulfillment: (r.fulfillment as string | null) ?? null,
      confirmed: false,
      issues: [],
      verifiedBy: "",
      variantKind: "unknown",
      stockSource: null,
    };

    if (matchesAny(o.retailer, o.url, ev.prefs.avoidedRetailers)) {
      hiddenAvoided++;
      continue;
    }
    if (ev.prefs.avoidMarketplaceSellers && isMarketplaceSeller(o)) {
      hiddenMarketplace++;
      continue;
    }

    if (o.price !== null) {
      const allowed = supportedLabel(o, ev, mfrDomain);
      if (allowed === null) {
        o.price = null;
        o.issues.push("price removed: its source wasn't read or seen in search results this run");
      } else if (LABEL_STRENGTH[allowed] < LABEL_STRENGTH[o.label] || allowed === "verified on page") {
        o.label = allowed;
      }
    }

    // Stock: the store's embedded data beats page wording, which beats the agent's reading.
    const key = urlKey(o.url) ?? "";
    const pd = pageDataFor(ev, o.url);
    const stockWords = ev.pageStock.get(key);
    if (pd) {
      o.availability = pd.stock;
      o.fulfillment = pd.delivery ?? o.fulfillment;
      o.stockSource = "page data";
      if (pd.stock === "out of stock") o.issues.push("out of stock for delivery in the store's data; store pickup isn't included in it");
      if (!o.variant && pd.label) o.variant = pd.label;
      if (pd.price !== null && o.price !== null && Math.abs(pd.price - o.price) > 0.005)
        o.issues.push(`the store's page data shows ${pd.price.toFixed(2)} for this variant`);
    } else if (stockWords && (o.availability === "unknown" || o.availability === "in stock")) {
      if (o.availability === "unknown") {
        o.availability = "out of stock";
        o.issues.push(`page says "${stockWords}" (not available for delivery; pickup may differ)`);
      } else o.issues.push(`page also says "${stockWords}"`);
      o.stockSource = "page text";
    } else if (o.availability !== "unknown") {
      o.stockSource = "agent";
    }

    // Variant: code checks (titles of pages read, stated variant, page-data label) only make it stricter.
    const codeText = [ev.pageTitles.get(key) ?? "", o.variant ?? "", pd?.label ?? ""].join(" ");
    const code = withPage ? variantCheck(ev.page, codeText) : "unknown";
    if (code === "conflict" && o.variantMatch !== "different") {
      o.variantMatch = "different";
      o.issues.push("different variant detected from the page");
    }
    o.variantKind = withPage ? kindOf(o, ev.page, codeText) : o.variantMatch === "same" ? "same" : "unknown";

    const titleUsed = (ev.pageTitles.get(key) ?? "").match(USED_RE);
    if (titleUsed && !USED_RE.test(o.condition ?? "")) {
      if (o.condition) o.issues.push(`page title says ${titleUsed[1].toLowerCase()}, not ${o.condition}`);
      o.condition = titleUsed[1].toLowerCase();
    }
    if (withPage && o.condition && USED_RE.test(o.condition) && !USED_RE.test(ev.page?.condition ?? ""))
      o.issues.push(`${o.condition}: not comparable to a new item`);

    const ownPage = o.label === "fetched from retailer page";
    const searchPage = isStoreSearchUrl(o.url);
    const metadataOk = o.priceKind !== "metadata" || code === "match" || (pd?.price != null && pd.price === o.price);
    if (o.price !== null) {
      if (!ownPage) o.issues.push(o.label === "from third-party tracker" ? "price from a third-party site" : "price only in a search snippet");
      if (o.variantKind === "other color") o.issues.push(`other color${o.variant ? ` (${o.variant})` : ""}`);
      else if (o.variantMatch === "different") o.issues.push(`different variant${o.variant ? ` (${o.variant})` : ""}`);
      else if (o.variantMatch === "unknown" && withPage) o.issues.push("not confirmed to be the same variant");
      if (o.priceKind === "range") o.issues.push("a price range, not a single price");
      if (!metadataOk) o.issues.push("price only in page metadata, which may belong to another variant");
      if (searchPage) o.issues.push("price from a search results page, not the product page");
    }
    const priceOk = o.price !== null && ownPage && o.priceKind !== "range" && metadataOk && !searchPage;
    o.confirmed = priceOk && (o.variantMatch === "same" || !withPage);
    if (priceOk && o.variantKind === "other color") colorConfirmed.add(o);
    o.totalCost = o.price !== null && o.shipping !== null ? Math.round((o.price + o.shipping) * 100) / 100 : null;
    o.verifiedBy = describeSource(o, ev);
    if (o.stockSource === "page data") o.verifiedBy += "; stock from the store's page data";
    out.push(o);
  }

  // Variants listed in a store's own embedded data (e.g. Sony's color list on a
  // product page) that the agent didn't report as offers.
  if (withPage && ev.page) {
    const seen = new Set(out.map((o) => exactKey(o.url)));
    for (const d of ev.pageData) {
      const ek = exactKey(d.url);
      const dom = registrableDomain(d.url);
      if (!ek || seen.has(ek) || !dom || isTrackerDomain(dom) || d.price === null || keys.has(urlKey(d.url) ?? "")) continue;
      if (out.some((o) => urlKey(o.url) === urlKey(d.url) && pageDataFor(ev, o.url) === d)) continue;
      // Only variants of the same model: the page that embedded them must be this model.
      const host = variantDetail(ev.page, ev.pageTitles.get(urlKey(d.readFrom) ?? "") ?? "");
      if (host.model !== "match") continue;
      const label = d.label ?? (urlKey(d.url) === urlKey(d.readFrom) ? (ev.pageTitles.get(urlKey(d.url) ?? "") ?? null) : null);
      if (!label) continue;
      const det = variantDetail(ev.page, label);
      if (det.color === "unknown" || det.model === "conflict") continue; // e.g. bundles with no color name
      seen.add(ek);
      const same = det.color === "match";
      const isMfr = !!mfrDomain && registrableDomain(mfrDomain.includes("://") ? mfrDomain : `https://${mfrDomain}`) === dom;
      // Reuse the name already used for this store, so one seller reads as one seller.
      const sameStore = out.find((x) => registrableDomain(x.url) === dom);
      const o: Offer = {
        retailer: sameStore?.retailer ?? (isMfr && mfr ? mfr.name : siteName(d.url)),
        price: d.price,
        currency: d.currency ?? ev.page.currency,
        shipping: null,
        totalCost: null,
        url: d.url,
        label: "fetched from retailer page",
        seller: sameStore?.seller ?? (isMfr && mfr ? mfr.name : null),
        condition: null,
        note: null,
        variant: d.label ?? [...colorsIn(label)].join(" "),
        variantMatch: same ? "same" : "different",
        priceKind: "single",
        availability: d.stock,
        fulfillment: d.delivery,
        confirmed: same,
        issues: [
          ...(same ? [] : [`other color (${d.label ?? label})`]),
          ...(d.stock === "out of stock" ? ["out of stock for delivery in the store's data; store pickup isn't included in it"] : []),
        ],
        verifiedBy: `${hostOf(d.url)}'s own page data (variant list embedded in ${pathOf(d.readFrom)})`,
        variantKind: same ? "same" : "other color",
        stockSource: "page data",
      };
      if (!same) colorConfirmed.add(o);
      out.push(o);
    }
  }

  if (hiddenAvoided) notes.push(`Hid ${hiddenAvoided} offer(s) from retailers you avoid.`);
  if (hiddenMarketplace) notes.push(`Hid ${hiddenMarketplace} offer(s) from third-party marketplace sellers (per your settings).`);
  const offers = dedupeOffers(page ? [page, ...out] : out);
  for (const o of colorConfirmed) if (!offers.includes(o)) colorConfirmed.delete(o);
  return { offers, colorConfirmed };
}

// --- Verdict ---------------------------------------------------------------------

const effectivePrice = (o: Offer) => o.totalCost ?? o.price!;
const money = (o: Offer) => `${o.currency === "USD" || !o.currency ? "$" : `${o.currency} `}${o.price!.toFixed(2)}`;

/**
 * A verdict needs at least one competitor price that is confirmed (seller's own
 * page, same variant, single price) and buyable (not out of stock). Code also
 * overrides "Good deal" when a confirmed, buyable offer is clearly cheaper.
 */
export function enforceVerdict(r: ProductCheckResult, ev: Evidence): void {
  verdictCore(r, ev);
  // Strict rule stays: other colors never confirm a verdict unless the user
  // said color is flexible. But a cheaper one that ships is worth knowing.
  if (r.colorFlexible) return;
  const pagePrice = ev.page?.price ?? null;
  const best = r.otherColors
    .filter((o) => o.colorConfirmed && isComparable(o, ev) && (o.availability === "in stock" || o.availability === "limited stock"))
    .sort((a, b) => effectivePrice(a) - effectivePrice(b))[0];
  if (!best || pagePrice === null || effectivePrice(best) >= pagePrice - Math.max(1, pagePrice * 0.01)) return;
  const delivery = best.fulfillment ? ` (${best.fulfillment})` : "";
  const note = `Same model in ${best.color} is ${money(best)} at ${best.retailer}, in stock for delivery${delivery}. Turn on "Color is flexible" to count other colors.`;
  r.verdictNote = [r.verdictNote, note].filter(Boolean).join(" ");
}

const isComparable = (o: Offer, ev: Evidence) =>
  !(o.condition && USED_RE.test(o.condition) && !USED_RE.test(ev.page?.condition ?? ""));

function verdictCore(r: ProductCheckResult, ev: Evidence): void {
  const keys = pageKeys(ev);
  const competitors = r.offers.filter((o) => o.price !== null && !keys.has(urlKey(o.url) ?? ""));
  const comparable = (o: Offer) => isComparable(o, ev);
  const flexible = r.otherColors.filter((o) => o.countsTowardVerdict);
  const usable = [
    ...competitors.filter((o) => o.confirmed && comparable(o) && o.availability !== "out of stock"),
    ...flexible,
  ];
  const unavailable = competitors.filter((o) => o.confirmed && comparable(o) && o.availability === "out of stock");
  const outOfStock = unavailable.length;
  const wrongVariant = competitors.filter((o) => o.variantMatch === "different").length;

  const pageAvail = availabilityOf(ev.page?.availability);
  if (pageAvail === "out of stock") r.warnings.unshift("The page you're viewing shows this item as out of stock.");

  // A confirmed, cheaper offer that can't be bought right now still matters.
  const pagePriceForNote = ev.page?.price ?? null;
  const cheaperButUnavailable =
    pagePriceForNote !== null
      ? unavailable.filter((o) => effectivePrice(o) < pagePriceForNote).sort((a, b) => effectivePrice(a) - effectivePrice(b))[0]
      : undefined;
  const unavailableNote = cheaperButUnavailable
    ? `${cheaperButUnavailable.retailer} lists the same item for ${money(cheaperButUnavailable)} (confirmed on its own page), but it isn't available for delivery right now${cheaperButUnavailable.issues.some((i) => /pickup/.test(i)) ? "; store pickup may be available, so check the page" : ""}.`
    : "";

  if (usable.length === 0) {
    if (cheaperButUnavailable && r.verdict === "Good deal") {
      r.verdict = "Wait";
      r.verdictNote = `Changed from "Good deal": ${unavailableNote} If it comes back in stock, that's the better price.`;
      return;
    }
    const used = competitors.filter((o) => o.confirmed && !comparable(o)).length;
    const unconf = competitors.filter((o) => !o.confirmed).length;
    const breakdown = [
      outOfStock ? `${outOfStock} out of stock` : "",
      used ? `${used} refurbished/used` : "",
      wrongVariant ? `${wrongVariant} a different variant` : "",
      unconf - wrongVariant > 0 ? `${unconf - wrongVariant} not confirmed on the seller's own page` : "",
    ].filter(Boolean);
    const why = competitors.length
      ? `no competitor offer is confirmed on the seller's own page for this variant, new and in stock (of ${competitors.length} found: ${breakdown.join(", ")})`
      : "no competitor price could be confirmed on a seller's own page";
    if (r.verdict === "Good deal" || r.verdict === "Better elsewhere") {
      r.verdictNote = `Changed from "${r.verdict}": ${why}, so there isn't enough verified evidence for that call. The reasoning below is the agent's unverified read.`;
      r.verdict = "Not enough data";
    } else if (r.verdict === "Wait") {
      r.verdictNote = `Hedged: ${why}. "Wait" is based on unconfirmed prices.`;
    } else {
      r.verdictNote = `${why.charAt(0).toUpperCase()}${why.slice(1)}.`;
    }
    if (unavailableNote) r.verdictNote = `${unavailableNote} ${r.verdictNote}`;
    return;
  }

  const pagePrice = ev.page?.price ?? null;
  const best = [...usable].sort((a, b) => effectivePrice(a) - effectivePrice(b))[0];
  const pickup = best.availability === "pickup only" ? " (pickup only)" : "";
  if (pagePrice !== null) {
    const clearlyCheaper = effectivePrice(best) < pagePrice - Math.max(1, pagePrice * 0.01);
    if (r.verdict === "Good deal" && clearlyCheaper) {
      const what = flexible.includes(best as OtherColorOffer)
        ? `the same model in ${(best as OtherColorOffer).color} (another color, counted because "Color is flexible" is on)`
        : "the same item";
      r.verdictNote = `Changed from "Good deal": ${best.retailer}${best.seller && !best.retailer.toLowerCase().includes(best.seller.toLowerCase()) ? ` (sold by ${best.seller})` : ""} has ${what} for ${money(best)}${pickup}, confirmed on its own page, which is lower than this page's ${pagePrice.toFixed(2)}.`;
      r.verdict = "Better elsewhere";
    } else if (r.verdict === "Better elsewhere" && !clearlyCheaper) {
      r.verdictNote =
        "No confirmed, in-stock competitor price is lower than this page's price; this verdict rests on other factors in the reasoning.";
    } else if (r.verdict === "Better elsewhere" && pickup) {
      r.verdictNote = `The cheapest confirmed offer (${best.retailer}, ${money(best)}) is pickup only.`;
    }
    if (unavailableNote && cheaperButUnavailable && effectivePrice(cheaperButUnavailable) < effectivePrice(best))
      r.verdictNote = [r.verdictNote, unavailableNote].filter(Boolean).join(" ");
  }
}

// --- Coverage ("Checked" list) ------------------------------------------------------

interface SiteSpec {
  site: string;
  key: string;
  role: CheckedEntry["role"];
  domains: string[];
  aliases: string[];
}

function describeAttempt(a: FetchAttempt): string {
  const what = a.tool === "store_search" ? "store search" : a.purpose === "search" ? `${a.tool} (store search page)` : a.tool;
  if (!a.ok) return `${what}: ${a.httpStatus ? `HTTP ${a.httpStatus}` : (a.errorKind ?? "failed")}`;
  if (a.searchState) return `${what}: ${a.searchState === "no_results" ? "said no results" : a.searchState === "results" ? "showed results" : "loaded but unreadable (no results in the page HTML)"}`;
  return `${what}: read OK`;
}

/** Does this offer's seller count as the site itself (not a marketplace seller)? */
function sellerIsSite(o: Offer, s: SiteSpec): boolean | null {
  if (!o.seller) return null;
  const n = norm(o.seller);
  return s.aliases.some((a) => n.includes(norm(a))) || s.domains.some((d) => n.includes(norm(d.split(".")[0])));
}

function buildChecked(
  specs: SiteSpec[],
  coverage: Obj[],
  offers: Offer[],
  ev: Evidence,
  otherColors: OtherColorOffer[] = [],
): CheckedEntry[] {
  const pageDomain = ev.page ? registrableDomain(ev.page.url) : null;
  const marketplace: { spec: SiteSpec; offer: Offer }[] = [];

  const entries = specs.map((s): CheckedEntry => {
    const inDomains = (u: string | null | undefined) => {
      const d = u ? registrableDomain(u) : null;
      return !!d && s.domains.includes(d);
    };
    const model = coverage.find((c) => {
      if (c.domain && inDomains(String(c.domain))) return true;
      const n = String(c.site ?? "").toLowerCase();
      return s.aliases.some((a) => n.includes(a)) || (s.role === "manufacturer" && /manufacturer|official/.test(n));
    });
    const attempts = ev.fetchAttempts.filter((a) => a.domain && s.domains.includes(a.domain));
    const searches = ev.searchQueries.filter((q) =>
      s.role === "manufacturer"
        ? // The brand name is in nearly every query; only count store-targeted ones.
          queryMentions(q, [], s.domains) ||
          (queryMentions(q, s.aliases, []) && /\b(store|official|shop|direct)\b|site:/i.test(q))
        : queryMentions(q, s.aliases, s.domains),
    ).length;
    const onPage = !!pageDomain && s.domains.includes(pageDomain);
    // Amazon's row means "sold by Amazon": an unstated seller isn't enough.
    const strictSeller = s.key === "amazon";

    const onDomain = offers.filter((o) => o.price !== null && inDomains(o.url));
    const own: Offer[] = [];
    const unknownSeller: Offer[] = [];
    for (const o of onDomain) {
      const isSite = sellerIsSite(o, s);
      if (isSite === false) marketplace.push({ spec: s, offer: o });
      else if (isSite === null && strictSeller) unknownSeller.push(o);
      else own.push(o);
    }
    const byPrice = (a: Offer, b: Offer) => a.price! - b.price!;
    const confirmed = own.filter((o) => o.confirmed).sort(byPrice)[0];
    const lead = [
      ...own.filter((o) => !o.confirmed),
      ...unknownSeller,
      ...offers.filter((o) => o.price !== null && !inDomains(o.url) && matchesSite(o.retailer, s) && !isMarketplaceSeller(o)),
    ].sort(byPrice)[0];

    const parts: string[] = [];
    if (onPage) {
      const seller = ev.page?.seller;
      parts.push(
        !seller
          ? "the page you're viewing (seller not stated)"
          : strictSeller && !sellerIsSite({ seller } as Offer, s)
            ? `the page you're viewing is sold by ${seller}, not ${s.site.replace(/\s*\(.*\)$/, "")}`
            : `the page you're viewing (sold by ${seller})`,
      );
    }
    if (searches) parts.push(`${searches} targeted web search${searches === 1 ? "" : "es"}`);
    for (const a of attempts) parts.push(describeAttempt(a));
    const attempted = onPage || searches > 0 || attempts.length > 0;
    const okPageRead = attempts.some((a) => a.ok && a.purpose === "page");
    const realNotFound = attempts.find((a) => a.notFound);
    if (!attempted && lead) parts.push("price only seen in other sources; no targeted search or read");

    let status: CheckedStatus;
    let pick: Offer | undefined;
    if (confirmed) {
      status = "confirmed";
      pick = confirmed;
    } else if (lead) {
      status = "unconfirmed";
      pick = lead;
      if (unknownSeller.includes(lead)) parts.push("seller not confirmed as Amazon");
      else if (lead.issues.length) parts.push(lead.issues.join("; "));
    } else if (attempts.some((a) => a.errorKind === "not_permitted") && !attempts.some((a) => a.ok || a.notFound)) {
      status = "not_permitted";
    } else if (attempts.length && !attempts.some((a) => a.ok || a.notFound)) {
      status = "blocked";
    } else if (model?.outcome === "not_sold") {
      status = "not_sold";
    } else if (!attempted) {
      status = "not_attempted";
      if (model && model.outcome !== "not_attempted") parts.push(`agent reported "${model.outcome}" but no search or read was recorded`);
    } else if (realNotFound) {
      status = "no_listing";
    } else if (okPageRead && model?.outcome !== "no_listing" && model?.outcome !== "not_located") {
      status = "no_price";
    } else {
      // Searches (web or store) didn't surface it. That isn't proof it's not sold there.
      status = "not_located";
      if (model?.outcome === "no_listing")
        parts.push("agent reported no listing, but no store search or product URL confirmed it's absent");
    }

    const colors = otherColors.filter((o) => o.colorConfirmed && inDomains(o.url));
    if (colors.length)
      parts.push(`other colors: ${colors.map((o) => `${o.color} ${money(o)} (${o.availability === "unknown" ? "stock not readable" : o.availability})`).join(", ")}`);
    const note = isStr(model?.note) && model!.note.trim() ? ` — agent: ${model!.note.trim()}` : "";
    return {
      site: s.site,
      domain: s.domains[0] ?? (isStr(model?.domain) ? registrableDomain(model!.domain as string) : null),
      role: s.role,
      status,
      price: pick?.price ?? null,
      currency: pick?.currency ?? null,
      url: pick?.url ?? realNotFound?.url ?? attempts[0]?.url ?? null,
      label: pick?.label ?? null,
      detail: (parts.length ? parts.join("; ") : "nothing tried") + note,
      attempted,
    };
  });

  // Marketplace sellers on checklist sites get their own rows (one per seller).
  for (const { spec, offer } of marketplace) {
    const onPage = pageKeys(ev).has(urlKey(offer.url) ?? "");
    entries.push({
      site: `${spec.site.replace(/\s*\(.*\)$/, "")} marketplace: ${offer.seller}`,
      domain: spec.domains[0] ?? null,
      role: "other",
      status: offer.confirmed ? "confirmed" : "unconfirmed",
      price: offer.price,
      currency: offer.currency,
      url: offer.url,
      label: offer.label,
      detail: [onPage ? "the page you're viewing" : "", `sold by ${offer.seller}, not ${spec.site.replace(/\s*\(.*\)$/, "")}`, ...offer.issues]
        .filter(Boolean)
        .join("; "),
      attempted: true,
    });
  }

  // Other sites the agent actually read or tried to read (trackers, review sites, …).
  const others = new Map<string, FetchAttempt[]>();
  for (const a of ev.fetchAttempts) {
    if (!a.domain || specs.some((s) => s.domains.includes(a.domain!))) continue;
    others.set(a.domain, [...(others.get(a.domain) ?? []), a]);
  }
  for (const [domain, attempts] of others) {
    const ok = attempts.some((a) => a.ok);
    const fromHere = offers.filter((o) => o.price !== null && registrableDomain(o.url) === domain).sort((a, b) => a.price! - b.price!)[0];
    entries.push({
      site: domain + (isTrackerDomain(domain) ? " (tracker/deal site)" : ""),
      domain,
      role: "other",
      status: fromHere ? (fromHere.confirmed ? "confirmed" : "unconfirmed") : ok ? "no_price" : "blocked",
      price: fromHere?.price ?? null,
      currency: fromHere?.currency ?? null,
      url: fromHere?.url ?? attempts[0].url,
      label: fromHere?.label ?? null,
      detail: attempts.map(describeAttempt).join("; "),
      attempted: true,
    });
  }
  return entries;
}

function matchesSite(retailer: string, s: SiteSpec): boolean {
  if (s.role === "checklist") return checklistByName(retailer)?.domains[0] === s.domains[0];
  const r = retailer.toLowerCase();
  return s.aliases.some((a) => a.length >= 3 && r.includes(a));
}

/**
 * Checklist sites (and the manufacturer's store) that were never looked up on
 * their own domain: no store search and no page read there. The loop asks the
 * agent to do these direct lookups before it may submit.
 */
export function lookupGaps(input: unknown, ev: Evidence): { site: string; domain: string | null }[] {
  if (!isObj(input)) return [];
  const m = isObj(input.manufacturer) ? input.manufacturer : {};
  const coverage = Array.isArray(input.coverage) ? (input.coverage as Obj[]) : [];
  const pageDomain = ev.page ? registrableDomain(ev.page.url) : null;
  const mfrDomain = isStr(m.domain) ? m.domain : null;
  const sites = [
    { site: `${isStr(m.name) ? m.name : "Manufacturer"} official store`, domain: mfrDomain, domains: mfrDomain ? [registrableDomain(mfrDomain)] : [] },
    ...CHECKLIST.map((c) => ({ site: c.name, domain: c.domains[0], domains: c.domains })),
  ];
  return sites
    .filter(({ domain, domains }) => {
      if (!domain) return true;
      if (domains.includes(pageDomain)) return false;
      const reported = coverage.find((c) => isStr(c.domain) && domains.includes(registrableDomain(c.domain)));
      if (reported?.outcome === "not_sold") return false;
      return !ev.fetchAttempts.some((a) => a.domain && domains.includes(a.domain));
    })
    .map(({ site, domain }) => ({ site, domain }));
}

function historyNote(ev: Evidence): string {
  const h = ev.history;
  if (h === null) return "";
  if (h.length === 0) return "Price history: checked, no history recorded yet for this product.";
  const prices = h.map((o) => o.price);
  const since = new Date(Math.min(...h.map((o) => o.at))).toLocaleDateString();
  return `Price history: ${h.length} price${h.length === 1 ? "" : "s"} recorded by DealAgent since ${since}; low ${Math.min(...prices)}, high ${Math.max(...prices)}.`;
}

// --- Entry point --------------------------------------------------------------------

export function finalizeResult(toolName: string, input: unknown, ev: Evidence): AgentResult {
  validateShape(toolName, input);
  const i = input as Obj;
  const notes: string[] = [];

  if (toolName === "submit_product_check") {
    const m = i.manufacturer as Obj;
    const mfrName = String(m.name).trim();
    const mfrDomain = isStr(m.domain) && m.domain.trim() ? m.domain.trim() : null;
    const enforced = enforceOffers(i.offers as Obj[], ev, notes, mfrName ? { name: mfrName, domain: mfrDomain } : null, true);
    const offers = enforced.offers.filter((o) => o.variantKind !== "other color");
    const otherColors: OtherColorOffer[] = enforced.offers
      .filter((o) => o.variantKind === "other color")
      .map((o) => {
        const colorConfirmed = enforced.colorConfirmed.has(o);
        return {
          ...o,
          color: o.variant ?? "another color",
          colorConfirmed,
          countsTowardVerdict: ev.colorFlexible && colorConfirmed && isComparable(o, ev) && o.availability !== "out of stock",
        };
      })
      .sort((a, b) => Number(b.colorConfirmed) - Number(a.colorConfirmed) || (a.price ?? Infinity) - (b.price ?? Infinity));

    const mfrReg = mfrDomain ? registrableDomain(mfrDomain) : null;
    const specs: SiteSpec[] = [
      {
        site: `${mfrName || "Manufacturer"} official store`,
        key: "manufacturer",
        role: "manufacturer",
        domains: mfrReg ? [mfrReg] : [],
        aliases: mfrName ? [mfrName.toLowerCase()] : [],
      },
      ...CHECKLIST.map((c) => ({ site: c.name, key: c.key, role: "checklist" as const, domains: c.domains, aliases: c.aliases })),
    ];
    const checked = buildChecked(specs, i.coverage as Obj[], offers, ev, otherColors);

    // "Attempted" means a targeted search or a page read, not a price that
    // happened to show up in some other search; "doesn't sell this" is an allowed skip.
    const missing = checked
      .filter((c) => c.role !== "other" && !c.attempted && c.status !== "not_sold")
      .map((c) => c.site);
    const coverageWarnings: string[] = [];
    if (!checked[0].attempted) coverageWarnings.push("The manufacturer's own store was never attempted.");
    const missingRetailers = missing.filter((s) => s !== checked[0].site);
    if (missingRetailers.length) coverageWarnings.push(`Never attempted: ${missingRetailers.join(", ")}.`);

    const r: ProductCheckResult = {
      kind: "product_check",
      verdict: i.verdict as Verdict,
      verdictNote: null,
      reasoning: String(i.reasoning),
      offers,
      // The app reports price history itself; drop the agent's own remarks about it.
      warnings: [...coverageWarnings, ...(i.warnings as string[]).filter((w) => !/price history|recorded history/i.test(w)), ...notes],
      manufacturer: mfrName ? { name: mfrName, domain: mfrDomain } : null,
      checked,
      otherColors,
      colorFlexible: ev.colorFlexible,
      historyNote: historyNote(ev),
      thorough: ev.thorough,
    };
    enforceVerdict(r, ev);
    return r;
  }

  const r: ResearchResult = {
    kind: "research",
    summary: String(i.summary),
    picks: (i.picks as Obj[])
      .map((p) => ({
        rank: p.rank as number,
        name: String(p.name),
        why: String(p.why),
        offers: enforceOffers(p.offers as Obj[], ev, notes, null, false).offers,
      }))
      .sort((a, b) => a.rank - b.rank),
    caveats: [...new Set([...(i.caveats as string[]), ...notes])],
    sources: (i.sources as Obj[]).map((s) => ({ title: String(s.title), url: String(s.url) })),
  };
  return r;
}
