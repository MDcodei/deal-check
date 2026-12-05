// Deterministic add-to-cart flow through a retailer adapter. No API calls.
// 1. open the product page, select the variant and quantity, read it;
// 2. refuse to add if title/variant/price/seller/stock differ from what was approved;
// 3. click Add to cart (policy-checked in the page), wait for confirmation;
// 4. open the cart, find the line, verify title/variant/price/seller/quantity.
// Ends at the cart. Never goes further.

import { retailerForUrl } from "../../shared/shop/retailers";
import { restrictedUrl } from "../../shared/shop/policy";
import type { CartDiff, CartOutcome, CartRead, ConfirmResult, ProductCheck } from "../../shared/shop/types";
import { cartDiffs, preAddDiffs, titlesMatch, usd } from "../../shared/shop/verify";
import { getPendingCart, setLastCartOutcome, setPendingCart } from "../../shared/storage";

export const INTENT_TTL_MS = 30 * 60 * 1000;
import { act, ensureScript, openTab, settleAfterAction, waitForLoad } from "./browser";
import type { AddToCartRequest } from "./loop";

const describe = (d: CartDiff[]) => d.map((x) => `${x.field}: expected ${x.expected}, found ${x.found}`).join("; ");

export async function addToCart(req: AddToCartRequest, onStep: (t: string) => void): Promise<CartOutcome> {
  const r = retailerForUrl(req.productUrl);
  const base = (patch: Partial<CartOutcome> & Pick<CartOutcome, "status" | "message">): CartOutcome => ({
    retailer: r?.id ?? "bestbuy",
    retailerName: r?.name ?? "the store",
    productUrl: req.productUrl,
    cartUrl: r?.cartUrl ?? req.productUrl,
    diffs: [],
    line: null,
    verified: false,
    at: Date.now(),
    ...patch,
  });
  let usedTab: number | null = null;
  const finish = async (o: CartOutcome) => {
    if (o.status === "waiting_signin") {
      const reason = /verification/i.test(o.message) ? "challenge" : "signin";
      const prev = await getPendingCart();
      await setPendingCart({
        id: prev?.productUrl === req.productUrl ? prev.id : String(Date.now()),
        retailer: o.retailer,
        productUrl: req.productUrl,
        quantity: req.quantity,
        expected: req.expected,
        createdAt: prev?.productUrl === req.productUrl ? prev.createdAt : Date.now(),
        expiresAt: prev?.productUrl === req.productUrl ? prev.expiresAt : Date.now() + INTENT_TTL_MS,
        status: "waiting_signin",
        reason,
        tabId: usedTab,
        quietUntil: Date.now() + 8000,
        attempts: (prev?.productUrl === req.productUrl ? prev.attempts : 0) + 1,
        approvedAt: req.approvedAt,
      });
      o.message += reason === "signin"
        ? " DealAgent will add it automatically when you're back on the store (for 30 minutes), or cancel in the panel."
        : " Once it's done, DealAgent will continue automatically (for 30 minutes), or cancel in the panel.";
    } else {
      const prev = await getPendingCart();
      if (prev?.productUrl === req.productUrl) await setPendingCart(null);
    }
    await setLastCartOutcome(o).catch(() => {});
    return o;
  };
  if (!r) return finish(base({ status: "failed", message: "Not a supported store for add to cart." }));
  if (restrictedUrl(req.productUrl)) return finish(base({ status: "failed", message: "That URL isn't a product page." }));

  // 1. Product page.
  onStep(`Opening the product page on ${r.name}…`);
  let tabId: number;
  const current = req.tabId !== null ? await chrome.tabs.get(req.tabId).catch(() => null) : null;
  if (current?.id !== undefined && current.url && sameProductUrl(current.url, req.productUrl)) {
    tabId = current.id;
  } else {
    tabId = await openTab(req.productUrl, { tabId: current?.id ?? null });
  }
  usedTab = tabId;

  let check: ProductCheck | null = null;
  for (let i = 0; i < 3; i++) {
    const res = await act(tabId, { kind: "cart_prepare", variant: req.expected.variant, quantity: req.quantity });
    if (!res.ok) return finish(base({ status: "failed", message: res.error }));
    check = res.data as ProductCheck;
    // Client-rendered prices/buttons can lag the load event: give them a moment.
    if (check.variantAction !== "switching" && !check.blocker && (check.price === null || !check.addButton) && i < 2) {
      await new Promise((r) => setTimeout(r, 2000));
      continue;
    }
    if (check.variantAction !== "switching") break;
    onStep(`Selecting ${req.expected.variant}…`);
    await settleAfterAction(tabId);
  }
  if (!check) return finish(base({ status: "failed", message: "Couldn't read the product page." }));
  if (check.blocker)
    return finish(
      base({
        status: "waiting_signin",
        message:
          check.blocker === "challenge"
            ? `${r.name} is showing a human-verification check. Complete it yourself in the tab; DealAgent never gets around these.`
            : `${r.name} is asking you to sign in or continue as guest. Do that yourself in the tab.`,
      }),
    );

  for (const n of check.notes) onStep(n);
  const pre = preAddDiffs(req.expected, req.quantity, check);
  if (pre.length)
    return finish(base({ status: "mismatch", diffs: pre, message: `Didn't add to cart: the product page differs from what you approved. ${describe(pre)}.` }));
  if (!check.addButton)
    return finish(base({ status: "failed", message: `Couldn't find the Add to cart button on ${r.name}. The page may have changed; please add it yourself.` }));

  // 2. Add.
  onStep(`Clicking "${check.addButton}"…`);
  const click = await act(tabId, { kind: "cart_click_add" });
  if (!click.ok) {
    if (click.code === "signin") return finish(base({ status: "waiting_signin", message: `${r.name}: ${click.error} Do that yourself in the tab.` }));
    return finish(base({ status: "failed", message: click.error }));
  }
  await new Promise((res) => setTimeout(res, 1200));
  let confirm: ConfirmResult = { state: "unknown", text: "" };
  const tabNow = await chrome.tabs.get(tabId).catch(() => null);
  if (tabNow && restrictedUrl(tabNow.url) === "sign-in or account page")
    return finish(base({ status: "waiting_signin", message: `${r.name} asked you to sign in or continue as guest. Do that yourself in the tab.` }));
  try {
    await ensureScript(tabId);
    const c = await act(tabId, { kind: "cart_confirm", timeoutMs: 9000 });
    if (c.ok) confirm = c.data as ConfirmResult;
  } catch {
    /* page navigated (e.g. straight to the cart); the cart read decides */
  }
  if (confirm.state === "signin" || confirm.state === "challenge") return finish(base({ status: "waiting_signin", message: `${r.name}: ${confirm.text} Do that yourself in the tab.` }));
  if (confirm.state === "error") return finish(base({ status: "failed", message: `${r.name} didn't add it: "${confirm.text}".` }));

  // 3. Verify in the cart.
  onStep(`Checking the ${r.name} cart…`);
  await openTab(r.cartUrl, { tabId });
  await waitForLoad(tabId, 20000, 1500);
  const read = await act(tabId, { kind: "cart_read", titleHint: req.expected.title || check.title || "" });
  const cart = read.ok ? (read.data as CartRead) : null;
  const line = cart?.lines.find((l) => titlesMatch(req.expected.title || check!.title || "", l.title)) ?? null;
  if (!line) {
    const why = cart?.blocker ? ` (${r.name} is showing a ${cart.blocker === "signin" ? "sign-in" : "verification"} page)` : "";
    return finish(
      base({
        status: confirm.state === "added" ? "unverified" : "failed",
        message:
          confirm.state === "added"
            ? `${r.name} confirmed the add ("${confirm.text.slice(0, 80)}"), but DealAgent couldn't find the item when reading the cart${why}. Check the cart yourself.`
            : `DealAgent couldn't confirm the item was added: it isn't readable in the ${r.name} cart${why}. Check the cart yourself before trying again.`,
      }),
    );
  }
  if (!line.seller && r.firstPartyOnly) line.seller = r.name; // e.g. Sony's own store has no marketplace sellers
  const { diffs, unverified } = cartDiffs(req.expected, req.quantity, line);
  if (diffs.length)
    return finish(
      base({
        status: "mismatch",
        diffs,
        line,
        message: `Added, but the cart doesn't match what you approved: ${describe(diffs)}. DealAgent stopped here; review the cart and decide.`,
      }),
    );
  const how = cart!.method === "generic" ? " (read with DealAgent's general cart reader)" : "";
  return finish(
    base({
      status: unverified.length ? "unverified" : "added",
      line,
      verified: !unverified.length,
      message: unverified.length
        ? `Added to the ${r.name} cart. Matched title${line.price !== null ? ` and price ${usd(line.price)}` : ""}${how}, but ${unverified.join(", ")}. Check those yourself.`
        : `Added to the ${r.name} cart and verified: ${line.title.slice(0, 80)}, ${usd(line.price)}, qty ${line.quantity}${line.seller ? `, sold by ${line.seller}` : ""}${how}.`,
    }),
  );
}

function sameProductUrl(a: string, b: string): boolean {
  try {
    const x = new URL(a);
    const y = new URL(b);
    return x.host === y.host && x.pathname.replace(/\/$/, "") === y.pathname.replace(/\/$/, "");
  } catch {
    return false;
  }
}
