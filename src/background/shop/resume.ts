// Resume a cart add that paused for sign-in / guest choice or a verification
// check. The add was already approved; resuming re-runs the same checks
// (variant, price, seller, stock) and still stops at the cart. Expires after
// 30 minutes; the panel can cancel it.

import { restrictedUrl } from "../../shared/shop/policy";
import { retailerById } from "../../shared/shop/retailers";
import { getPendingCart, getSettings, setLastCartOutcome, setPendingCart } from "../../shared/storage";
import { addToCart } from "./cartFlow";

const ALARM = "dealagent-cart-expiry";
const MAX_ATTEMPTS = 4;
let busy = false;

async function expire() {
  const p = await getPendingCart();
  if (!p || p.expiresAt > Date.now()) return false;
  await setPendingCart(null);
  const r = retailerById(p.retailer);
  await setLastCartOutcome({
    status: "failed",
    retailer: p.retailer,
    retailerName: r.name,
    productUrl: p.productUrl,
    cartUrl: r.cartUrl,
    message: `The pending add to your ${r.name} cart expired after 30 minutes. Nothing was added.`,
    diffs: [],
    line: null,
    verified: false,
    at: Date.now(),
  });
  return true;
}

async function onPageLoaded(tabId: number, url: string) {
  if (busy) return;
  const p = await getPendingCart();
  if (!p || p.status !== "waiting_signin") return;
  if (await expire()) return;
  const r = retailerById(p.retailer);
  let host = "";
  try {
    host = new URL(url).hostname;
  } catch {
    return;
  }
  if (!r.host.test(host)) return;
  if (restrictedUrl(url)) return; // still on the sign-in / account page
  if (p.tabId === tabId && p.quietUntil && Date.now() < p.quietUntil) return;
  const s = (await getSettings()).shop;
  if (!s.addToCart || (p.retailer === "amazon" && !s.amazonEnabled)) return;
  if (p.attempts >= MAX_ATTEMPTS) {
    await setPendingCart(null);
    await setLastCartOutcome({
      status: "failed", retailer: p.retailer, retailerName: r.name, productUrl: p.productUrl, cartUrl: r.cartUrl,
      message: `Stopped retrying the ${r.name} add after ${MAX_ATTEMPTS} attempts. Please add it yourself.`,
      diffs: [], line: null, verified: false, at: Date.now(),
    });
    return;
  }

  busy = true;
  try {
    await setPendingCart({ ...p, status: "resuming" });
    // Reuse the task's own tab (or one already on the product page); never hijack another tab you're browsing.
    const onProduct = (() => {
      try {
        const a = new URL(url), b = new URL(p.productUrl);
        return a.host === b.host && a.pathname === b.pathname;
      } catch {
        return false;
      }
    })();
    const useTab = tabId === p.tabId || onProduct ? tabId : null;
    await addToCart({ tabId: useTab, productUrl: p.productUrl, quantity: p.quantity, expected: p.expected, approvedAt: p.approvedAt }, () => {});
    // addToCart re-saves the intent if it's still blocked, or clears it.
    const after = await getPendingCart();
    if (after?.status === "resuming") await setPendingCart({ ...after, status: "waiting_signin" });
  } catch (e) {
    const after = await getPendingCart();
    if (after) await setPendingCart({ ...after, status: "waiting_signin", attempts: after.attempts + 1, quietUntil: Date.now() + 8000 });
    console.warn("DealAgent resume failed:", (e as Error).message);
  } finally {
    busy = false;
  }
}

export function registerResume() {
  chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
    if (info.status === "complete" && tab.url) void onPageLoaded(tabId, tab.url);
  });
  chrome.storage.onChanged.addListener((ch) => {
    const p = ch.pendingCart?.newValue as { expiresAt: number } | null | undefined;
    if (ch.pendingCart) {
      if (p) chrome.alarms.create(ALARM, { when: p.expiresAt + 500 });
      else chrome.alarms.clear(ALARM);
    }
  });
  chrome.alarms.onAlarm.addListener((a) => {
    if (a.name === ALARM) void expire();
  });
}
