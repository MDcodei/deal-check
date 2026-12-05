// Content script: extracts product data from the page the user is viewing,
// on request from the side panel / service worker. Read-only — it never
// clicks, types, or submits anything on the page.

import { extractProduct } from "../shared/extract";
import type { ExtractedProduct } from "../shared/types";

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
