// Ask the content script in the active tab for product data. If no content
// script is listening (page loaded before install, or a retailer enabled after
// load), inject it — which only works where we have host permission.

import contentScript from "../content/index.ts?script";
import type { ExtractResponse } from "./messages";
import type { ExtractedProduct } from "./types";

async function ask(tabId: number): Promise<ExtractedProduct | null> {
  const res = (await chrome.tabs.sendMessage(tabId, { type: "EXTRACT_PRODUCT" })) as
    | { ok: true; product: ExtractedProduct }
    | { ok: false; error: string }
    | undefined;
  if (!res) return null;
  if (!res.ok) throw new Error(res.error);
  return res.product;
}

export async function extractActiveTab(): Promise<ExtractResponse> {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab?.id) return { ok: false, reason: "no_tab", message: "No active tab." };
  if (tab.url && !/^https?:/i.test(tab.url)) {
    return { ok: false, reason: "unsupported_page", message: "Open a product page on a store's website.", tabUrl: tab.url };
  }

  try {
    const p = await ask(tab.id);
    if (p) return { ok: true, product: p, tabUrl: p.url };
  } catch {
    // No receiver — fall through to injection.
  }

  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: [contentScript] });
    // Give the injected loader a moment to import the module.
    for (let i = 0; i < 10; i++) {
      await new Promise((r) => setTimeout(r, 150));
      try {
        const p = await ask(tab.id);
        if (p) return { ok: true, product: p, tabUrl: p.url };
      } catch {
        /* not ready yet */
      }
    }
    return { ok: false, reason: "error", message: "The page didn't respond. Try reloading it." };
  } catch {
    return {
      ok: false,
      reason: "not_enabled",
      message: "DealAgent can't read this site. If it's a store, add it under Settings → Retailers.",
    };
  }
}
