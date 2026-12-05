// "Add to cart" clicked directly in the panel (offer cards, product card).
// The user's click is the approval; no API calls are made.

import { getSettings } from "../../shared/storage";
import { retailerForUrl } from "../../shared/shop/retailers";
import type { CartExpectation, CartOutcome } from "../../shared/shop/types";
import { addToCart } from "./cartFlow";

export interface CartAddMessage {
  type: "CART_ADD";
  productUrl: string;
  quantity: number;
  expected: CartExpectation;
}

const fail = (message: string, productUrl: string): CartOutcome => ({
  status: "failed",
  retailer: "bestbuy",
  retailerName: "the store",
  productUrl,
  cartUrl: productUrl,
  message,
  diffs: [],
  line: null,
  verified: false,
  at: Date.now(),
});

export function registerDirectCart() {
  chrome.runtime.onMessage.addListener((msg: CartAddMessage, sender, sendResponse) => {
    if (msg?.type !== "CART_ADD") return false;
    // Only DealAgent's own pages (side panel), never web pages or content scripts.
    if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL(""))) return false;
    (async () => {
      const s = (await getSettings()).shop;
      const r = retailerForUrl(msg.productUrl);
      if (!s.addToCart) return fail("Add to cart is turned off in Settings.", msg.productUrl);
      if (!r) return fail("DealAgent can add to cart on Best Buy, Walmart, Target and Sony Electronics (Amazon if enabled).", msg.productUrl);
      if (r.id === "amazon" && !s.amazonEnabled) return fail("Amazon add to cart is off in Settings (Amazon may block or challenge automation).", msg.productUrl);
      return addToCart(
        { tabId: null, productUrl: msg.productUrl, quantity: Math.max(1, Math.min(10, msg.quantity | 0)), expected: msg.expected, approvedAt: Date.now() },
        () => {},
      );
    })().then(sendResponse, (e) => sendResponse(fail((e as Error).message, msg.productUrl)));
    return true;
  });
}
