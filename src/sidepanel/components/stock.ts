import type { Availability } from "../../shared/types";

/** Display mapping for the extracted page's raw availability (schema.org values or text). */
export function availabilityOfPage(raw: string | null): Availability {
  const a = (raw ?? "").toLowerCase();
  if (!a) return "unknown";
  if (/outofstock|soldout|discontinued|out of stock|sold out/.test(a)) return "out of stock";
  if (/instoreonly|in store only|pickup only/.test(a)) return "pickup only";
  if (/limited/.test(a)) return "limited stock";
  if (/preorder|pre-order|presale/.test(a)) return "preorder";
  if (/instock|in stock|onlineonly|available/.test(a)) return "in stock";
  return "unknown";
}
