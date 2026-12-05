// Amazon (opt-in; Amazon may block or challenge automation).
import type { CartLine } from "../../shared/shop/types";
import type { Adapter } from "./types";
import { $, $$, addButtonFrom, money, sellerIn, txt } from "./common";
import { sameVariant } from "./generic";
import { visible } from "../actions";

export const amazon: Adapter = {
  id: "amazon",
  name: "Amazon",
  matches: (h) => /(^|\.)amazon\.com$/.test(h),
  addButton: () => addButtonFrom(["#add-to-cart-button", "#add-to-cart-button-ubb"]),
  currentVariant: () => txt($("#variation_color_name .selection")) || txt($("#inline-twister-expanded-dimension-text-color_name")) || null,
  variantControl: (v) =>
    $$('#variation_color_name li, #tp-inline-twister-dim-values-container li, [id^="color_name_"]').find((li) =>
      sameVariant((li.getAttribute("title") ?? "").replace(/^click to select\s*/i, "") || li.querySelector("img")?.getAttribute("alt"), v),
    ) ?? null,
  quantityControl: () => $("select#quantity") as HTMLSelectElement | null,
  price: () => money(txt($("#corePrice_feature_div .a-offscreen, #corePriceDisplay_desktop_feature_div .a-offscreen"))),
  seller: () => txt($("#sellerProfileTriggerId")) || txt($("#merchantInfoFeature_feature_div .offer-display-feature-text-message")) || null,
  stock() {
    const a = txt($("#availability"));
    if (/currently unavailable|out of stock/i.test(a)) return { stock: "out of stock", text: a };
    if (a) return { stock: "in stock", text: a.slice(0, 120) };
    return { stock: "unknown", text: null };
  },
  confirmation: () => {
    const el = $$("#NATC_SMART_WAGON_CONF_MSG_SUCCESS, #sw-atc-confirmation, #attachDisplayAddBaseAlert, #huc-v2-order-row-confirm-text").find(visible);
    return el ? txt(el) : null;
  },
  addError: () => null,
  cartLines(): CartLine[] {
    return $$('#sc-active-cart .sc-list-item[data-asin], [data-name="Active Items"] .sc-list-item[data-asin]').map((el) => ({
      title: txt($(".sc-product-title, .sc-grid-item-product-title", el)),
      price: money(txt($(".sc-product-price, .sc-item-price-block", el))),
      quantity: Number(el.getAttribute("data-quantity")) || Number(txt($(".a-dropdown-prompt", el))) || Number(($('input[name="quantityBox"]', el) as HTMLInputElement | null)?.value) || null,
      seller: sellerIn(txt(el)),
      variant: txt($(".sc-product-variation", el)).replace(/^colou?r:\s*/i, "") || null,
    }));
  },
};
