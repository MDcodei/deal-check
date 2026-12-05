// Retailers where DealAgent may act (click/select/type/add to cart).
// Everywhere else the shopping agent can only read.

import type { RetailerId } from "./types";

export interface RetailerInfo {
  id: RetailerId;
  name: string;
  /** Matches the page hostname. */
  host: RegExp;
  origin: string;
  cartUrl: string;
  /** The store sells only its own stock (no marketplace sellers), so the cart's seller is the store. */
  firstPartyOnly?: boolean;
  /** Shown before acting there. */
  warning?: string;
}

export const RETAILERS: RetailerInfo[] = [
  { id: "bestbuy", name: "Best Buy", host: /(^|\.)bestbuy\.com$/, origin: "https://www.bestbuy.com", cartUrl: "https://www.bestbuy.com/cart" },
  { id: "walmart", name: "Walmart", host: /(^|\.)walmart\.com$/, origin: "https://www.walmart.com", cartUrl: "https://www.walmart.com/cart" },
  { id: "target", name: "Target", host: /(^|\.)target\.com$/, origin: "https://www.target.com", cartUrl: "https://www.target.com/cart" },
  { id: "sony", name: "Sony Electronics", host: /^electronics\.sony\.com$/, origin: "https://electronics.sony.com", cartUrl: "https://electronics.sony.com/cart", firstPartyOnly: true },
  {
    id: "amazon",
    name: "Amazon",
    host: /(^|\.)amazon\.com$/,
    origin: "https://www.amazon.com",
    cartUrl: "https://www.amazon.com/gp/cart/view.html",
    warning: "Amazon may block or challenge automated actions (captchas, sign-in prompts). It's off unless you turn it on in Settings.",
  },
];

export function retailerForUrl(url: string | null | undefined): RetailerInfo | null {
  if (!url) return null;
  try {
    const h = new URL(url).hostname.toLowerCase();
    return RETAILERS.find((r) => r.host.test(h)) ?? null;
  } catch {
    return null;
  }
}

export const retailerById = (id: RetailerId) => RETAILERS.find((r) => r.id === id)!;
