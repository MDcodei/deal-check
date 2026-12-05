// A retailer adapter: the selectors and page knowledge for one store's
// product page and cart. Adapters never guess: if a control isn't found by
// its known selectors or exact label, they report that.

import type { CartLine } from "../../shared/shop/types";

export interface Adapter {
  id: string;
  name: string;
  matches(host: string): boolean;
  /** The main product's Add to cart button (not carousel/recommendation buttons). */
  addButton(): HTMLElement | null;
  /** The variant shown on the page, e.g. "Black". */
  currentVariant(): string | null;
  /** A control that switches to the wanted variant (swatch), if the page has one. */
  variantControl(variant: string): HTMLElement | null;
  /** Quantity <select> in the buy box, if any. */
  quantityControl(): HTMLSelectElement | HTMLInputElement | null;
  seller(): string | null;
  /** The buy-box price as displayed (null if not rendered yet). */
  price?(): number | null;
  /** Delivery/shipping availability for this variant. */
  stock(): { stock: "in stock" | "out of stock" | "pickup only" | "unknown"; text: string | null };
  /** Store-specific "added" confirmation (dialog, toast, header count). */
  confirmation(): string | null;
  /** Store-specific error after clicking add ("select a size", "out of stock"…). */
  addError(): string | null;
  /** Cart page line items read with store-specific selectors. Empty if not recognized. */
  cartLines(): CartLine[];
}
