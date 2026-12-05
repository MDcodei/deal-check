// Pure comparison of an approved cart intent against the product page and
// the cart line. Used by the cart flow and by the offline tests.

import type { CartDiff, CartExpectation, CartLine, ProductCheck } from "./types";

const norm = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[‐‑–—-]/g, "").replace(/\s+/g, " ").trim();
export const usd = (n: number | null) => (n === null ? "not shown" : `$${n.toFixed(2)}`);

function modelTokens(title: string): string[] {
  return [...new Set(title.toLowerCase().replace(/[‐‑–—]/g, "-").match(/\b[a-z]*\d[\w-]*\b/g) ?? [])]
    .filter((t) => t.length >= 3 && /[a-z]/.test(t))
    .map((t) => t.replace(/-/g, ""));
}

export function titlesMatch(expected: string, found: string): boolean {
  const models = modelTokens(expected);
  const f = norm(found);
  if (models.length) return models.every((m) => f.includes(m));
  const words = norm(expected).split(/[^a-z0-9]+/).filter((w) => w.length > 3);
  return words.length > 0 && words.filter((w) => f.includes(w)).length / words.length >= 0.6;
}

const variantMatch = (want: string, found: string | null) => {
  if (!found) return false;
  const a = norm(want);
  const b = norm(found);
  return a === b || a.includes(b) || b.includes(a);
};

const sellerMatch = (want: string, found: string) => {
  const a = norm(want).replace(/\.com|\binc\b|electronics/g, "").trim();
  const b = norm(found).replace(/\.com|\binc\b|electronics/g, "").trim();
  return !!a && !!b && (a.includes(b) || b.includes(a));
};

/** Differences between what was approved and what the product page shows, before adding. */
export function preAddDiffs(exp: CartExpectation, qty: number, c: ProductCheck): CartDiff[] {
  const d: CartDiff[] = [];
  if (c.title && !titlesMatch(exp.title, c.title)) d.push({ field: "title", expected: exp.title, found: c.title });
  if (exp.variant && c.variantAction === "not_found" && !variantMatch(exp.variant, c.variant) && !norm(c.title).includes(norm(exp.variant)))
    d.push({ field: "variant", expected: exp.variant, found: c.variant ?? "couldn't find that option on the page" });
  if (exp.variant && c.variant && !variantMatch(exp.variant, c.variant) && c.variantAction !== "ok")
    d.push({ field: "variant", expected: exp.variant, found: c.variant });
  if (exp.price !== null && c.price !== null && Math.abs(exp.price - c.price) > 0.009) d.push({ field: "price", expected: usd(exp.price), found: usd(c.price) });
  if (exp.price !== null && c.price === null) d.push({ field: "price", expected: usd(exp.price), found: "no price readable on the page" });
  if (exp.seller && c.seller && !sellerMatch(exp.seller, c.seller)) d.push({ field: "seller", expected: exp.seller, found: c.seller });
  if (c.stock === "out of stock") d.push({ field: "stock", expected: "in stock for delivery", found: c.stockText ?? "out of stock" });
  if (c.stock === "pickup only") d.push({ field: "stock", expected: "in stock for delivery", found: `${c.stockText ?? "delivery unavailable"}; only store pickup is available` });
  if (qty > 1 && c.quantityAction === "not_found") d.push({ field: "quantity", expected: String(qty), found: "no quantity control on the page; set it in the cart yourself" });
  return d;
}

/** Differences between what was approved and the cart line. */
export function cartDiffs(exp: CartExpectation, qty: number, line: CartLine): { diffs: CartDiff[]; unverified: string[] } {
  const d: CartDiff[] = [];
  const unverified: string[] = [];
  if (!titlesMatch(exp.title, line.title)) d.push({ field: "title", expected: exp.title, found: line.title });
  if (exp.variant) {
    if (line.variant && !variantMatch(exp.variant, line.variant) && !norm(line.title).includes(norm(exp.variant)))
      d.push({ field: "variant", expected: exp.variant, found: line.variant });
    else if (!line.variant && !norm(line.title).includes(norm(exp.variant))) unverified.push("color/variant isn't shown in the cart");
  }
  if (exp.price !== null) {
    if (line.price === null) unverified.push("price isn't readable in the cart");
    else if (Math.abs(line.price - exp.price) > 0.009 && Math.abs(line.price - exp.price * qty) > 0.009)
      d.push({ field: "price", expected: usd(exp.price), found: usd(line.price) });
  }
  if (exp.seller) {
    if (line.seller && !sellerMatch(exp.seller, line.seller)) d.push({ field: "seller", expected: exp.seller, found: line.seller });
    else if (!line.seller) unverified.push("seller isn't shown in the cart");
  }
  if (line.quantity === null) unverified.push("quantity isn't readable in the cart");
  else if (line.quantity !== qty)
    d.push({ field: "quantity", expected: String(qty), found: `${line.quantity}${line.quantity > qty ? " (it may already have been in your cart)" : ""}` });
  return { diffs: d, unverified };
}

