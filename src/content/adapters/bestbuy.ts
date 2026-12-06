// Best Buy. Add to cart is button.add-to-cart-button with a
// data-button-state ("ADD_TO_CART", "SOLD_OUT", "CHECK_STORES"…).
import type { Adapter } from "./types";
import { $, $$, addButtonFrom, money, sellerIn, txt } from "./common";
import { genericVariantControl } from "./generic";

export const bestbuy: Adapter = {
  id: "bestbuy",
  name: "Best Buy",
  matches: (h) => /(^|\.)bestbuy\.com$/.test(h),
  addButton: () => addButtonFrom(['button.add-to-cart-button[data-button-state="ADD_TO_CART"]', "button.add-to-cart-button", 'button[data-test-id="add-to-cart"]']),
  currentVariant() {
    const sel = $$('[class*="variation" i] [aria-checked="true"], [class*="variation" i] [aria-pressed="true"], [class*="variation" i] .selected');
    return sel[0] ? (sel[0].getAttribute("aria-label") ?? sel[0].getAttribute("title") ?? txt(sel[0])) : null;
  },
  variantControl: (v) => genericVariantControl(v),
  quantityControl: () => $('select[aria-label*="quantity" i], select[id*="quantity" i]') as HTMLSelectElement | null,
  price: () => money(txt($('[data-testid="customer-price"] span, .priceView-customer-price span'))),
  seller: () => sellerIn(txt($("main"))) ?? "Best Buy",
  stock() {
    const st = $("button.add-to-cart-button")?.getAttribute("data-button-state") ?? "";
    if (/SOLD_OUT|COMING_SOON|UNAVAILABLE/.test(st)) return { stock: "out of stock", text: st.toLowerCase().replace(/_/g, " ") };
    if (/CHECK_STORES/.test(st)) return { stock: "pickup only", text: "check stores" };
    if (st === "ADD_TO_CART") {
      const ship = $$('[class*="fulfillment" i]').map(txt).find((t) => /shipping|get it by|delivery/i.test(t));
      return { stock: "in stock", text: ship?.slice(0, 120) ?? null };
    }
    return { stock: "unknown", text: null };
  },
  confirmation: () => $$('[role="dialog"], .c-modal-window').map(txt).find((t) => /added to cart/i.test(t)) ?? null,
  addError: () => null,
  cartLines: () => [],
};
