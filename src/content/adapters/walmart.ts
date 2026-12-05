// Walmart. The buy-box button is [data-automation-id="atc"]; the many
// carousel buttons are [data-automation-id="add-to-cart"] and are never used.
// Marketplace sellers are common: the seller is read from the buy box.
import type { Adapter } from "./types";
import { $, $$, addButtonFrom, colorIn, money, txt } from "./common";
import { genericCartCount, genericVariantControl } from "./generic";

export const walmart: Adapter = {
  id: "walmart",
  name: "Walmart",
  matches: (h) => /(^|\.)walmart\.com$/.test(h),
  addButton: () => addButtonFrom(['[data-automation-id="atc"]']),
  currentVariant() {
    const sel = $$('[data-testid*="variant" i] [aria-checked="true"], [data-testid*="variant" i] [aria-pressed="true"]')[0];
    return sel ? (sel.getAttribute("aria-label") ?? txt(sel)) : colorIn(txt($("#main-title")));
  },
  variantControl: (v) => genericVariantControl(v),
  quantityControl: () => null,
  price: () => money(txt($('[itemprop="price"][data-seo-id="hero-price"], [data-testid="price-wrap"] [itemprop="price"]'))),
  seller: () => txt($('[data-testid="seller-name-link"]')) || (/sold (and shipped )?by walmart/i.test(txt($('[data-testid="sold-and-shipped-by"]'))) ? "Walmart.com" : null),
  stock() {
    const box = txt($('[data-testid="ip-sold-and-shipped-by-module"]')?.closest("section") ?? $("main"));
    if (/out of stock|unavailable/i.test(txt($('[data-testid="add-to-cart-section"]') ?? null)) || (!walmart.addButton() && /out of stock/i.test(box)))
      return { stock: "out of stock", text: "Out of stock" };
    const ship = $$('[data-testid*="fulfillment" i], [data-seo-id*="fulfillment" i]').map(txt).find((t) => /shipping|delivery/i.test(t));
    if (walmart.addButton()) return { stock: "in stock", text: ship?.slice(0, 120) ?? null };
    return { stock: "unknown", text: null };
  },
  confirmation() {
    const panel = $$('[role="dialog"], [data-testid*="atc" i], [aria-live]').map(txt).find((t) => /added to cart|in your cart/i.test(t));
    return panel ?? null;
  },
  addError: () => null,
  cartLines: () => [],
};
export const walmartCartCount = () => genericCartCount(["#cart-button-header"]);
