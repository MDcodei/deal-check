// Content script: extracts product data from the page the user is viewing,
// on request from the side panel / service worker. It only clicks, selects or
// types for a shopping task the user started (see actions.ts), and every such
// action passes the hard-stop policy in shared/shop/policy.ts on the real
// element first. It never fills personal, address, payment or sign-in fields.

import { extractProduct } from "../shared/extract";
import type { ExtractedProduct } from "../shared/types";
import type { ShopActionMessage } from "../shared/shop/types";
import { runAction } from "./actions";

export interface ExtractRequest {
  type: "EXTRACT_PRODUCT";
}

chrome.runtime.onMessage.addListener((msg: ExtractRequest, _sender, sendResponse) => {
  if (msg?.type !== "EXTRACT_PRODUCT") return false;
  try {
    const product: ExtractedProduct = extractProduct(document, location.href);
    sendResponse({ ok: true, product });
  } catch (e) {
    sendResponse({ ok: false, error: (e as Error).message });
  }
  return false;
});

chrome.runtime.onMessage.addListener((msg: ShopActionMessage, sender, sendResponse) => {
  if (msg?.type !== "SHOP_ACTION" || sender.id !== chrome.runtime.id || sender.tab) return false;
  runAction(msg.action).then(sendResponse, (e) => sendResponse({ ok: false, code: "failed", error: (e as Error).message }));
  return true;
});
