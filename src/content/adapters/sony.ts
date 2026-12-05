// Sony Electronics (electronics.sony.com). Angular storefront; colors are
// separate product URLs (…/wh1000xm5-b, …-p); Add to Cart is a form submit
// labeled "Add to Cart - <product> | <color>".
import type { Adapter } from "./types";
import { $, $$, addButtonFrom, txt } from "./common";
import { genericCartCount, sameVariant } from "./generic";

export const sony: Adapter = {
  id: "sony",
  name: "Sony Electronics",
  matches: (h) => h === "electronics.sony.com",
  addButton: () => addButtonFrom(['form button[type="submit"][aria-label^="Add to Cart" i]', 'button.sony-btn[aria-label^="Add to Cart" i]']),
  currentVariant() {
    const sel = $('[class*="custom-variant-color-selector"].selected-variant a[aria-label], .selected-variant a[aria-label]');
    if (sel) return sel.getAttribute("aria-label");
    const parts = document.title.split("|").map((s) => s.trim());
    return parts.length >= 3 ? parts[1] : null;
  },
  variantControl: (v) =>
    $$('[class*="custom-variant-color-selector"] a[aria-label]').find((a) => sameVariant(a.getAttribute("aria-label"), v) && a.getAttribute("aria-label")!.length <= v.length + 12) ?? null,
  quantityControl: () => $('select[aria-label*="quantity" i], select[name*="quantity" i], input[aria-label*="quantity" i]') as HTMLSelectElement | null,
  seller: () => "Sony",
  stock() {
    const delivery = txt($("#shipping-timeline"));
    const pickupOk = $$(".pdp-best-buy__delivery-option").some((o) => /pickup/i.test(txt(o)) && !/not available|out of stock/i.test(txt(o)));
    if (/out of stock|not available|unavailable/i.test(delivery)) return { stock: pickupOk ? "pickup only" : "out of stock", text: `Delivery: ${delivery}` };
    if (delivery) return { stock: "in stock", text: `Delivery: ${delivery}` };
    return { stock: "unknown", text: null };
  },
  confirmation() {
    const mini = $(".custom-mini-cart__button");
    const label = mini?.getAttribute("aria-label") ?? txt(mini);
    return /\b[1-9]\d*\s+items?\b/i.test(label) && $$('[class*="mini-cart"]').some((e) => /added/i.test(txt(e))) ? label : null;
  },
  addError: () => null,
  cartLines: () => [],
};
export const sonyCartCount = () => genericCartCount([".custom-mini-cart__button"]);
