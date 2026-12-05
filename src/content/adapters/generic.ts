// Fallbacks used by several adapters.

import { clickVerdict } from "../../shared/shop/policy";
import { accessibleName, visible } from "../actions";
import { $$, txt } from "./common";

const IN_CAROUSEL = '[class*="carousel" i], [data-testid*="carousel" i], [aria-roledescription="carousel"], [aria-label*="recommend" i], [aria-label*="sponsored" i]';

export const sameVariant = (a: string | null | undefined, b: string | null | undefined) => {
  if (!a || !b) return false;
  const x = a.toLowerCase().trim();
  const y = b.toLowerCase().trim();
  return x === y || x.includes(y) || y.includes(x);
};

/** A swatch/chip/option whose label is the variant ("Black", "Color, Black", "Black - $398"). */
export function genericVariantControl(variant: string): HTMLElement | null {
  const v = variant.toLowerCase().trim();
  const re = new RegExp(`^(colou?r|style|finish|size)?[,:]?\\s*${v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
  for (const el of $$('button, a[href], label, [role="radio"], [role="option"], input[type="radio"]')) {
    if (el.closest(IN_CAROUSEL) || !visible(el)) continue;
    const name = accessibleName(el) || el.getAttribute("title") || "";
    if (re.test(name.trim()) && clickVerdict(name).ok) return el;
  }
  return null;
}

/** Header cart count from an aria-label/text like "Cart contains 2 items" or "cart, 2 items". */
export function genericCartCount(selectors: string[] = []): number | null {
  for (const el of [...selectors.flatMap((s) => $$(s)), ...$$('[aria-label*="cart" i]')]) {
    const s = `${el.getAttribute("aria-label") ?? ""} ${txt(el)}`;
    if (/no items/i.test(s)) return 0;
    const m = s.match(/(\d+)\s*items?\b/i) ?? s.match(/\bcart\D{0,12}(\d+)\b/i);
    if (m) return Number(m[1]);
  }
  return null;
}

export const notInCarousel = (el: Element) => !el.closest(IN_CAROUSEL);
