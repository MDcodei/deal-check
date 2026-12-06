// Reads per-variant price / stock / delivery data that a store already embeds
// in its own HTML (inline JSON state such as Angular's ng-state or Next.js
// __NEXT_DATA__, and schema.org JSON-LD). No extra requests: only what the
// page itself ships. Used when the visible text doesn't show stock because
// the page renders it with JavaScript.

import type { Availability } from "./types";

export interface VariantData {
  /** Absolute URL of the variant's own product page. */
  url: string;
  /** Color / variant name if the data (or a swatch link) names it. */
  label: string | null;
  code: string | null;
  price: number | null;
  currency: string | null;
  stock: Exclude<Availability, "unknown">;
  /** Delivery message as the store wrote it, e.g. "Est. Delivery Dec 16-17". */
  delivery: string | null;
  source: "inline JSON" | "JSON-LD";
}

const MAX_SCRIPT_CHARS = 4_000_000;
const MAX_NODES = 300_000;

export function stockFrom(v: unknown): VariantData["stock"] | null {
  if (typeof v === "boolean") return v ? "in stock" : "out of stock";
  if (typeof v !== "string") return null;
  const s = v.toLowerCase().replace(/^https?:\/\/schema\.org\//, "").replace(/[\s_-]/g, "");
  if (/^(instock|available|onlineonly|inStock)$/i.test(s)) return "in stock";
  if (/^(outofstock|soldout|unavailable|discontinued|notavailable)$/.test(s)) return "out of stock";
  if (/^(lowstock|limitedavailability|limited)$/.test(s)) return "limited stock";
  if (/^(preorder|presale|backorder|backordered)$/.test(s)) return "preorder";
  if (/^(instoreonly|pickuponly)$/.test(s)) return "pickup only";
  return null;
}

function num(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v) && v > 0) return v;
  if (typeof v === "string" && /^\d+(\.\d+)?$/.test(v.trim())) return Number(v);
  return null;
}

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

function fromObject(o: Record<string, unknown>, base: URL, source: VariantData["source"]): VariantData | null {
  const offers = (Array.isArray(o.offers) ? o.offers[0] : o.offers) as Record<string, unknown> | undefined;
  const stockObj = (o.stock && typeof o.stock === "object" ? o.stock : null) as Record<string, unknown> | null;
  const stock =
    stockFrom(stockObj?.stockLevelStatus) ??
    stockFrom(stockObj?.status) ??
    stockFrom(o.stockStatus) ??
    stockFrom(o.availabilityStatus) ??
    stockFrom(o.inventoryStatus) ??
    stockFrom(o.availability) ??
    stockFrom(offers?.availability) ??
    stockFrom(o.inStock) ??
    stockFrom(o.isInStock);
  if (!stock) return null;
  const rawUrl = str(o.url) ?? str(o.productUrl) ?? str(o.canonicalUrl) ?? str(offers?.url);
  if (!rawUrl) return null;
  let url: URL;
  try {
    url = new URL(rawUrl, base);
  } catch {
    return null;
  }
  if (url.hostname !== base.hostname || url.pathname.length < 2) return null;
  url.hash = "";
  const priceData = o.priceData as Record<string, unknown> | undefined;
  const priceObj = o.price && typeof o.price === "object" ? (o.price as Record<string, unknown>) : undefined;
  const shipping = stockObj?.shippingDetails as Record<string, unknown> | undefined;
  return {
    url: url.href,
    label: str(o.color) ?? str(o.colour) ?? str(o.variantName) ?? null,
    code: str(o.code) ?? str(o.sku) ?? null,
    price: num(priceData?.value) ?? num(priceObj?.value) ?? num(o.price) ?? num(offers?.price) ?? num(o.salePrice),
    currency: str(priceData?.currencyIso) ?? str(priceObj?.currencyIso) ?? str(offers?.priceCurrency) ?? null,
    stock,
    delivery:
      str(shipping?.dateMessageDesktop) ?? str(shipping?.dateMessage) ?? str(o.deliveryMessage) ?? str(o.estimatedDelivery) ?? null,
    source,
  };
}

/** All variants (including the page's own) with stock info found in embedded data. */
export function extractVariantData(doc: Document, pageUrl: string): VariantData[] {
  let base: URL;
  try {
    base = new URL(pageUrl);
  } catch {
    return [];
  }
  const byPath = new Map<string, VariantData>();
  const score = (v: VariantData) => (v.price !== null ? 2 : 0) + (v.delivery ? 1 : 0) + (v.label ? 1 : 0);

  for (const s of Array.from(doc.querySelectorAll("script[type='application/json'],script[type='application/ld+json']"))) {
    const text = s.textContent ?? "";
    if (!text || text.length > MAX_SCRIPT_CHARS) continue;
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      continue;
    }
    const source: VariantData["source"] = s.getAttribute("type") === "application/ld+json" ? "JSON-LD" : "inline JSON";
    let nodes = 0;
    const stack: unknown[] = [json];
    while (stack.length && nodes++ < MAX_NODES) {
      const o = stack.pop();
      if (!o || typeof o !== "object") continue;
      if (Array.isArray(o)) {
        for (const x of o) stack.push(x);
        continue;
      }
      const rec = o as Record<string, unknown>;
      const v = fromObject(rec, base, source);
      if (v) {
        const u = new URL(v.url);
        const key = u.pathname.replace(/\/+$/, "") + u.search;
        const prev = byPath.get(key);
        if (!prev || score(v) > score(prev)) byPath.set(key, { ...v, label: v.label ?? prev?.label ?? null });
      }
      for (const x of Object.values(rec)) if (x && typeof x === "object") stack.push(x);
    }
  }
  return [...byPath.values()];
}
