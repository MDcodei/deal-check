// Product data extraction from a DOM Document.
//
// Order of preference: JSON-LD (schema.org Product/Offer) → microdata →
// Open Graph / product meta tags → site-specific DOM selectors.
//
// Rule: never guess a price. If a strategy is ambiguous (several different
// offer prices, a price range, an AggregateOffer "from" price) it yields
// nothing and we fall through to the next strategy, recording a note.
//
// This module is pure DOM code with no chrome.* calls so it can run in the
// content script, the offscreen document, and in Node (linkedom) for tests.

import type { ExtractedProduct, ExtractionSource, ItemCondition } from "./types";

// ---------------------------------------------------------------------------
// Price parsing
// ---------------------------------------------------------------------------

const SYMBOL_CURRENCY: [RegExp, string][] = [
  [/C\$|CA\$|CAD/i, "CAD"],
  [/A\$|AU\$|AUD/i, "AUD"],
  [/US\$|USD/i, "USD"],
  [/£|GBP/i, "GBP"],
  [/€|EUR/i, "EUR"],
  [/₹|INR|Rs\.?/i, "INR"],
  [/¥|JPY/i, "JPY"],
];

/** Currency from a symbol in the text; "$" is resolved using the hostname. */
export function currencyFromText(text: string, hostname = ""): string | null {
  for (const [re, code] of SYMBOL_CURRENCY) if (re.test(text)) return code;
  if (text.includes("$")) {
    if (/\.ca$/.test(hostname)) return "CAD";
    if (/\.com\.au$|\.au$/.test(hostname)) return "AUD";
    if (/\.com\.mx$/.test(hostname)) return "MXN";
    return "USD";
  }
  return null;
}

/**
 * Parse a single price. Returns null for anything that isn't clearly one
 * positive amount (ranges, "from", empty, zero, non-numeric).
 */
export function parsePrice(raw: unknown): number | null {
  if (typeof raw === "number") return Number.isFinite(raw) && raw > 0 ? round2(raw) : null;
  if (typeof raw !== "string") return null;
  const s = raw.replace(/ /g, " ").trim();
  if (!s) return null;
  const tokens = s.match(/\d[\d.,\s]*\d|\d/g);
  if (!tokens || tokens.length === 0) return null;
  // Two separate amounts ("$10 - $20", "$10 to $20") is a range: refuse.
  if (tokens.length > 1 && /\d\s*(?:-|–|—|to)\s*\D{0,4}\d/i.test(s)) return null;
  const n = parseNumberToken(tokens[0].replace(/\s/g, ""));
  return n !== null && n > 0 ? round2(n) : null;
}

function parseNumberToken(t: string): number | null {
  const lastDot = t.lastIndexOf(".");
  const lastComma = t.lastIndexOf(",");
  const lastSep = Math.max(lastDot, lastComma);
  let normalized: string;
  if (lastSep === -1) {
    normalized = t;
  } else {
    const decimals = t.length - lastSep - 1;
    const sepChar = t[lastSep];
    if (decimals === 1 || decimals === 2) {
      // Last separator is the decimal mark; all others are grouping.
      const intPart = t.slice(0, lastSep).replace(/[.,]/g, "");
      normalized = `${intPart}.${t.slice(lastSep + 1)}`;
    } else if (decimals === 3) {
      // "1,299" → grouping. "1.299" is also grouping in EU style.
      normalized = t.replace(/[.,]/g, "");
    } else {
      // Unusual shape (e.g. "12.3456"). Accept only plain dotted decimals.
      if (sepChar === "." && lastComma === -1) normalized = t;
      else return null;
    }
  }
  const n = Number(normalized);
  return Number.isFinite(n) ? n : null;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

type Json = Record<string, unknown>;

function asArray<T>(v: T | T[] | undefined | null): T[] {
  if (v === undefined || v === null) return [];
  return Array.isArray(v) ? v : [v];
}

function str(v: unknown): string | null {
  if (typeof v === "string") {
    const t = decodeEntities(v).replace(/\s+/g, " ").trim();
    return t || null;
  }
  if (typeof v === "number") return String(v);
  return null;
}

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function typesOf(node: Json): string[] {
  return asArray(node["@type"] as string | string[]).map((t) => String(t).replace(/^.*[/#]/, ""));
}

function nameOf(v: unknown): string | null {
  if (typeof v === "string") return str(v);
  if (v && typeof v === "object") return str((v as Json).name);
  return null;
}

function text(doc: Document, selector: string): string | null {
  const el = doc.querySelector(selector);
  if (!el) return null;
  const t = (el.textContent ?? "").replace(/\s+/g, " ").trim();
  return t || null;
}

function attr(doc: Document, selector: string, name: string): string | null {
  const v = doc.querySelector(selector)?.getAttribute(name);
  return v ? v.trim() || null : null;
}

function meta(doc: Document, ...keys: string[]): string | null {
  for (const k of keys) {
    const v =
      attr(doc, `meta[property="${k}"]`, "content") ?? attr(doc, `meta[name="${k}"]`, "content");
    if (v) return decodeEntities(v);
  }
  return null;
}

function conditionFrom(v: string | null | undefined): ItemCondition {
  if (!v) return null;
  const s = v.toLowerCase();
  if (/refurb|renewed|reconditioned/.test(s)) return "refurbished";
  if (/open[- ]?box/.test(s)) return "open-box";
  if (/used|pre-?owned|second[- ]hand/.test(s)) return "used";
  if (/damaged/.test(s)) return "damaged";
  if (/newcondition|\bnew\b/.test(s)) return "new";
  return null;
}

function availabilityFrom(v: unknown): string | null {
  const s = str(v);
  if (!s) return null;
  return s.replace(/^.*[/#]/, ""); // "https://schema.org/InStock" → "InStock"
}

// ---------------------------------------------------------------------------
// Strategy results
// ---------------------------------------------------------------------------

interface Partial {
  title?: string | null;
  price?: number | null;
  currency?: string | null;
  seller?: string | null;
  availability?: string | null;
  condition?: ItemCondition;
  wasPrice?: number | null;
  brand?: string | null;
  sku?: string | null;
  gtin?: string | null;
  mpn?: string | null;
}

// ---------------------------------------------------------------------------
// JSON-LD
// ---------------------------------------------------------------------------

function collectJsonLdNodes(doc: Document, notes: string[]): Json[] {
  const out: Json[] = [];
  const visit = (v: unknown) => {
    if (Array.isArray(v)) return v.forEach(visit);
    if (!v || typeof v !== "object") return;
    const node = v as Json;
    out.push(node);
    if (node["@graph"]) visit(node["@graph"]);
  };
  doc.querySelectorAll('script[type="application/ld+json"]').forEach((s) => {
    const raw = s.textContent ?? "";
    if (!raw.trim()) return;
    try {
      visit(JSON.parse(raw));
    } catch {
      // Some sites ship JSON-LD with stray control characters; try once more.
      try {
        visit(JSON.parse(raw.replace(/[\u0000-\u001f]+/g, " ")));
      } catch {
        notes.push("A JSON-LD block on the page could not be parsed.");
      }
    }
  });
  return out;
}

function offerPrice(offer: Json): { price: number | null; currency: string | null } {
  let price = parsePrice(offer.price as unknown);
  let currency = str(offer.priceCurrency);
  if (price === null) {
    for (const spec of asArray(offer.priceSpecification as Json | Json[])) {
      const p = parsePrice(spec?.price);
      if (p !== null) {
        price = p;
        currency = currency ?? str(spec.priceCurrency);
        break;
      }
    }
  }
  return { price, currency };
}

function fromJsonLd(doc: Document, pageUrl: string, notes: string[]): Partial | null {
  const nodes = collectJsonLdNodes(doc, notes);
  let products = nodes.filter((n) => typesOf(n).some((t) => t === "Product" || t === "ProductGroup"));
  if (products.length === 0) return null;

  // Expand ProductGroup variants; pick the one matching the current URL/SKU.
  const variants: Json[] = [];
  for (const p of products) for (const v of asArray(p.hasVariant as Json | Json[])) if (v) variants.push(v);
  if (variants.length) {
    const match = variants.find((v) => {
      const u = str(v.url) ?? str((asArray(v.offers as Json | Json[])[0] ?? {}).url);
      return u ? sameProductUrl(u, pageUrl) : false;
    });
    if (match) products = [match, ...products];
  }

  const product = products[0];
  const result: Partial = {
    title: str(product.name),
    brand: nameOf(product.brand),
    sku: str(product.sku),
    gtin: str(product.gtin13 ?? product.gtin12 ?? product.gtin14 ?? product.gtin8 ?? product.gtin),
    mpn: str(product.mpn),
    condition: conditionFrom(str(product.itemCondition)),
  };

  const offers = asArray(product.offers as Json | Json[]).filter(Boolean);
  const single: Json[] = [];
  for (const o of offers) {
    if (typesOf(o).includes("AggregateOffer")) {
      const lo = parsePrice(o.lowPrice);
      const hi = parsePrice(o.highPrice);
      const nested = asArray(o.offers as Json | Json[]).filter(Boolean);
      if (nested.length) single.push(...nested);
      else if (lo !== null && (hi === null || hi === lo) && Number(o.offerCount ?? 1) <= 1) {
        single.push({ ...o, price: lo });
      } else if (lo !== null) {
        notes.push(`Structured data only gives a price range starting at ${lo}; not used as the price.`);
      }
    } else {
      single.push(o);
    }
  }

  const priced = single
    .map((o) => ({ o, ...offerPrice(o) }))
    .filter((x) => x.price !== null);
  if (priced.length) {
    const distinct = new Set(priced.map((x) => x.price));
    let chosen = priced[0];
    if (distinct.size > 1) {
      const byUrl = priced.find((x) => {
        const u = str(x.o.url);
        return u ? sameProductUrl(u, pageUrl) : false;
      });
      if (byUrl) chosen = byUrl;
      else {
        notes.push(
          `Structured data lists ${distinct.size} different offer prices; not choosing one automatically.`,
        );
        return { ...result, price: null };
      }
    }
    result.price = chosen.price;
    result.currency = chosen.currency;
    result.seller = nameOf(chosen.o.seller);
    result.availability = availabilityFrom(chosen.o.availability);
    result.condition = conditionFrom(str(chosen.o.itemCondition)) ?? result.condition;
  }
  return result;
}

function sameProductUrl(a: string, b: string): boolean {
  try {
    const ua = new URL(a, b);
    const ub = new URL(b);
    return ua.hostname.replace(/^www\./, "") === ub.hostname.replace(/^www\./, "") &&
      ua.pathname.replace(/\/$/, "") === ub.pathname.replace(/\/$/, "") &&
      (ua.search === "" || ua.search === ub.search);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Microdata (itemprop) and meta tags
// ---------------------------------------------------------------------------

function fromMicrodata(doc: Document): Partial | null {
  const scope = doc.querySelector('[itemtype*="schema.org/Product"]');
  if (!scope) return null;
  const pick = (prop: string) => {
    const el = scope.querySelector(`[itemprop="${prop}"]`);
    if (!el) return null;
    return el.getAttribute("content") ?? el.getAttribute("href") ?? el.textContent;
  };
  const prices = Array.from(scope.querySelectorAll('[itemprop="price"]'))
    .map((el) => parsePrice(el.getAttribute("content") ?? el.textContent))
    .filter((p): p is number => p !== null);
  const distinct = new Set(prices);
  return {
    title: str(pick("name")),
    price: distinct.size === 1 ? prices[0] : null,
    currency: str(pick("priceCurrency")),
    availability: availabilityFrom(pick("availability")),
    condition: conditionFrom(pick("itemCondition")),
    brand: str(pick("brand")),
    sku: str(pick("sku")),
  };
}

function fromMeta(doc: Document): Partial | null {
  const amount = meta(doc, "product:price:amount", "og:price:amount", "twitter:data1");
  const price = amount && !/[a-z]{4,}/i.test(amount) ? parsePrice(amount) : null;
  return {
    title: meta(doc, "og:title", "twitter:title"),
    price,
    currency: meta(doc, "product:price:currency", "og:price:currency"),
    availability: meta(doc, "product:availability", "og:availability"),
    condition: conditionFrom(meta(doc, "product:condition")),
    brand: meta(doc, "product:brand", "og:brand"),
  };
}

// ---------------------------------------------------------------------------
// Site-specific DOM selectors
// ---------------------------------------------------------------------------

interface SiteRule {
  match: RegExp;
  title: string[];
  price: string[];
  wasPrice: string[];
  seller: (doc: Document) => string | null;
  availability?: string[];
  /** Elements whose text is checked for used/renewed/open-box wording. */
  condition?: string[];
}

const SITES: SiteRule[] = [
  {
    match: /(^|\.)amazon\./,
    title: ["#productTitle", "#title"],
    price: [
      "#corePriceDisplay_desktop_feature_div .priceToPay .a-offscreen",
      "#corePriceDisplay_desktop_feature_div .apexPriceToPay .a-offscreen",
      "#corePrice_desktop .apexPriceToPay .a-offscreen",
      "#corePrice_feature_div .a-price .a-offscreen",
      "#apex_desktop .priceToPay .a-offscreen",
      "#price_inside_buybox",
      "#newBuyBoxPrice",
    ],
    wasPrice: [
      "#corePriceDisplay_desktop_feature_div .basisPrice .a-offscreen",
      "#corePrice_desktop .a-text-price[data-a-strike] .a-offscreen",
      "#corePriceDisplay_desktop_feature_div .a-text-price .a-offscreen",
    ],
    seller: (doc) =>
      text(doc, "#sellerProfileTriggerId") ??
      text(doc, '#merchantInfoFeature_feature_div .offer-display-feature-text-message') ??
      text(doc, '[offer-display-feature-name="desktop-merchant-info"] .offer-display-feature-text-message') ??
      sellerFromText(text(doc, "#merchant-info")),
    condition: ["#productTitle", "#usedBuySection", "#renewedProgramDescriptionAtf_feature_div"],
    availability: ["#availability", "#outOfStock"],
  },
  {
    match: /(^|\.)bestbuy\.com$/,
    title: [".sku-title h1", "h1.heading-5", "h1"],
    price: [
      '[data-testid="customer-price"] span:first-child',
      ".priceView-customer-price span:first-child",
      '[data-testid="large-price"] [aria-hidden="true"]',
    ],
    wasPrice: [
      '[data-testid="regular-price"]',
      ".pricing-price__regular-price",
    ],
    seller: (doc) => sellerFromText(text(doc, '[data-testid="marketplace-seller-info"]')),
    condition: [".sku-title h1", "h1"],
  },
  {
    match: /(^|\.)walmart\.com$/,
    title: ["#main-title", 'h1[itemprop="name"]', "h1"],
    price: [
      '[data-seo-id="hero-price"]',
      '[data-testid="price-wrap"] [itemprop="price"]',
      'span[itemprop="price"]',
    ],
    wasPrice: [
      '[data-testid="price-wrap"] .strike',
      '[data-seo-id="strike-through-price"]',
    ],
    seller: (doc) =>
      text(doc, '[data-testid="product-seller-info"] a') ??
      sellerFromText(text(doc, '[data-testid="product-seller-info"]')),
    condition: ["#main-title", "h1"],
  },
  {
    match: /(^|\.)target\.com$/,
    title: ['[data-test="product-title"]', "h1"],
    price: ['[data-test="product-price"]'],
    wasPrice: ['[data-test="product-regular-price"]'],
    seller: (doc) => sellerFromText(text(doc, '[data-test="targetPlusExtraInfoSection"]')),
    condition: ['[data-test="product-title"]'],
  },
];

function sellerFromText(t: string | null): string | null {
  if (!t) return null;
  const m = t.match(/sold (?:and shipped )?by\s*:?\s*([^.|\n]+?)(?:\s+and fulfilled|\s*\.|$)/i);
  return m ? m[1].trim() : null;
}

function firstPrice(doc: Document, selectors: string[]): { price: number; raw: string } | null {
  for (const sel of selectors) {
    for (const el of Array.from(doc.querySelectorAll(sel))) {
      const raw = (el.getAttribute("content") ?? el.textContent ?? "").trim();
      // Sale-price rows often read "Now $X"; strip leading words.
      const p = parsePrice(raw.replace(/^(now|price|sale)\s*:?\s*/i, ""));
      if (p !== null) return { price: p, raw };
    }
  }
  return null;
}

function fromSite(doc: Document, hostname: string): (Partial & { rawPrice?: string }) | null {
  const site = SITES.find((s) => s.match.test(hostname));
  if (!site) return null;
  let title: string | null = null;
  for (const sel of site.title) if ((title = text(doc, sel))) break;
  const p = firstPrice(doc, site.price);
  const w = firstPrice(doc, site.wasPrice);
  let condition: ItemCondition = null;
  for (const sel of site.condition ?? []) {
    const c = conditionFrom(text(doc, sel));
    if (c && c !== "new") {
      condition = c;
      break;
    }
  }
  let availability: string | null = null;
  for (const sel of site.availability ?? []) {
    const t = text(doc, sel);
    if (t) {
      availability = /currently unavailable|out of stock|sold out/i.test(t)
        ? "OutOfStock"
        : /in stock/i.test(t)
          ? "InStock"
          : t.slice(0, 80);
      break;
    }
  }
  return {
    title,
    availability,
    price: p?.price ?? null,
    rawPrice: p?.raw,
    currency: p ? currencyFromText(p.raw, hostname) : null,
    wasPrice: w?.price ?? null,
    seller: site.seller(doc),
    condition,
  };
}

// ---------------------------------------------------------------------------
// Main entry
// ---------------------------------------------------------------------------

/** The product's main image for display: og/twitter image, or Amazon's landing image. */
function findImage(doc: Document, pageUrl: string): string | null {
  const raw =
    meta(doc, "og:image:secure_url", "og:image", "twitter:image") ??
    attr(doc, "#landingImage", "data-old-hires") ??
    attr(doc, "#landingImage", "src") ??
    attr(doc, 'link[rel="image_src"]', "href");
  if (!raw) return null;
  const abs = absolutize(raw, pageUrl);
  return abs && /^https:\/\//i.test(abs) ? abs : null;
}

export function extractProduct(doc: Document, pageUrl: string): ExtractedProduct {
  const notes: string[] = [];
  let hostname = "";
  try {
    hostname = new URL(pageUrl).hostname.replace(/^www\./, "");
  } catch {
    /* leave empty */
  }

  const strategies: [ExtractionSource, Partial | null][] = [
    ["json-ld", safe(() => fromJsonLd(doc, pageUrl, notes), notes)],
    ["microdata", safe(() => fromMicrodata(doc), notes)],
    ["meta", safe(() => fromMeta(doc), notes)],
    ["dom", safe(() => fromSite(doc, hostname), notes)],
  ];

  const firstOf = <K extends keyof Partial>(k: K): Partial[K] | null => {
    for (const [, r] of strategies) {
      const v = r?.[k];
      if (v !== undefined && v !== null && v !== "") return v;
    }
    return null;
  };

  let price: number | null = null;
  let currency: string | null = null;
  let priceSource: ExtractionSource | null = null;
  for (const [src, r] of strategies) {
    if (r?.price != null) {
      price = r.price;
      currency = r.currency ?? null;
      priceSource = src;
      break;
    }
  }

  // Cross-check structured price against the visible on-page price.
  const dom = strategies[3][1];
  if (price !== null && priceSource !== "dom" && dom?.price != null && dom.price !== price) {
    notes.push(
      `Structured data says ${price} but the page displays ${dom.price}; using the displayed price.`,
    );
    price = dom.price;
    currency = dom.currency ?? currency;
    priceSource = "dom";
  }
  if (price !== null && !currency) {
    notes.push("Price found but the currency is not stated on the page.");
  }

  const title = firstOf("title") ?? str(doc.title);
  const condition = (strategies.map(([, r]) => r?.condition).find((c) => c && c !== "new") ??
    firstOf("condition") ??
    conditionFrom(title)) as ItemCondition;

  const wasPrice = dom?.wasPrice ?? null;
  const canonical = attr(doc, 'link[rel="canonical"]', "href");

  return {
    url: pageUrl,
    image: findImage(doc, pageUrl),
    canonicalUrl: canonical ? absolutize(canonical, pageUrl) : null,
    hostname,
    title,
    price,
    currency: currency ? currency.toUpperCase() : null,
    priceSource,
    seller: firstOf("seller") as string | null,
    availability: firstOf("availability") as string | null,
    condition,
    wasPrice: wasPrice !== null && price !== null && wasPrice > price ? wasPrice : null,
    brand: firstOf("brand") as string | null,
    sku: firstOf("sku") as string | null,
    gtin: firstOf("gtin") as string | null,
    mpn: firstOf("mpn") as string | null,
    notes,
    extractedAt: Date.now(),
  };
}

function safe<T>(fn: () => T, notes: string[]): T | null {
  try {
    return fn();
  } catch (e) {
    notes.push(`Extractor step failed: ${(e as Error).message}`);
    return null;
  }
}

function absolutize(href: string, base: string): string {
  try {
    return new URL(href, base).toString();
  } catch {
    return href;
  }
}

/** True when the page looks like a single product page we can report on. */
export function looksLikeProductPage(p: ExtractedProduct): boolean {
  return p.title !== null && (p.price !== null || p.priceSource !== null || p.sku !== null || p.gtin !== null);
}
