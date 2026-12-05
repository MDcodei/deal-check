// Target. Color chips are buttons labeled "Color, Black, selected";
// the shipping Add to cart is [data-test="shippingButton"]. A "Sign in to buy
// now" button sits next to it and is always refused by the policy.
import type { CartLine } from "../../shared/shop/types";
import type { Adapter } from "./types";
import { $, $$, addButtonFrom, money, quantityIn, sellerIn, txt, colorIn } from "./common";
import { sameVariant } from "./generic";

export const target: Adapter = {
  id: "target",
  name: "Target",
  matches: (h) => /(^|\.)target\.com$/.test(h),
  addButton: () => addButtonFrom(['button[data-test="shippingButton"]', 'button[id^="addToCartButtonOrTextIdFor"]']),
  currentVariant() {
    const b = $$('button[aria-label^="Color, " i]').find((x) => /selected\s*$/i.test(x.getAttribute("aria-label") ?? ""));
    return b ? b.getAttribute("aria-label")!.replace(/^color,\s*/i, "").replace(/,\s*selected\s*$/i, "").trim() : null;
  },
  variantControl: (v) =>
    $$('button[aria-label^="Color, " i]').find((x) => sameVariant(x.getAttribute("aria-label")!.replace(/^color,\s*/i, "").split(/,| - /)[0], v)) ?? null,
  quantityControl: () => $('select[id*="quantity" i], select[data-test*="quantity" i]') as HTMLSelectElement | null,
  price: () => money(txt($('[data-test="product-price"]'))),
  seller() {
    return sellerIn(txt($('[data-test="@web/ProductDetailPage/SoldAndShippedBy"], [data-test*="soldBy" i]')) || txt(document.querySelector("main"))) ?? "Target";
  },
  stock() {
    const ship = $("#SHIPPING")?.getAttribute("aria-label") ?? "";
    if (/not available|out of stock/i.test(ship)) {
      const pick = $("#PICKUP")?.getAttribute("aria-label") ?? "";
      return { stock: /not available/i.test(pick) || !pick ? "out of stock" : "pickup only", text: `Shipping: ${ship}` };
    }
    if (ship) return { stock: "in stock", text: ship.replace(/,\s*selected$/i, "") };
    return { stock: "unknown", text: null };
  },
  confirmation() {
    const d = $$('[role="dialog"], [data-test*="addToCartModal" i]').map(txt).find((t) => /added to cart/i.test(t));
    return d ?? null;
  },
  addError: () => null,
  cartLines(): CartLine[] {
    return $$('[data-test="cartItem"]').map((el) => ({
      title: txt($('[data-test="cartItem-title"], a[href*="/p/"]', el)),
      price: money(txt($('[data-test="cartItem-price"]', el)) || txt(el)),
      quantity: quantityIn(el),
      seller: sellerIn(txt(el)) ?? "Target",
      variant: colorIn(txt(el)),
    }));
  },
};
