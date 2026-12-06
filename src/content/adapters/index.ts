// Cart steps run in the page: prepare (variant, quantity, pre-add reading),
// click Add to cart (policy-checked), confirm, and read the cart.

import { extractProduct } from "../../shared/extract";
import { clickVerdict, looksLikeSignIn } from "../../shared/shop/policy";
import type { ActionResponse, CartRead, ConfirmResult, ProductCheck, ShopAction } from "../../shared/shop/types";
import { accessibleName, pageRestriction, visible, visibleChallenge } from "../actions";
import { amazon } from "./amazon";
import { bestbuy } from "./bestbuy";
import { ADD_ERROR_RE, ADDED_RE, genericCartLines, txt, visibleDialogText } from "./common";
import { genericCartCount, sameVariant } from "./generic";
import { sony } from "./sony";
import { target } from "./target";
import type { Adapter } from "./types";
import { walmart } from "./walmart";

const ADAPTERS: Adapter[] = [bestbuy, walmart, target, sony, amazon];
const CART_COUNT_SELECTORS: Record<string, string[]> = {
  sony: [".custom-mini-cart__button"],
  walmart: ["#cart-button-header"],
  amazon: ["#nav-cart-count-container"],
  target: ['[data-test="@web/CartLink"]'],
  bestbuy: [".cart-link", '[data-lid="hdr_cart"]'],
};

let countBefore: number | null = null;

const MARKETING_RE = /\b(sign up|subscribe|newsletter|join our|get \d+% off|\d+% off your|exclusive (offers|savings|deals)|emails?|texts?|sms)\b/i;
const CONSENT_RE = /\b(cookies?|consent|privacy choices|your privacy|tracking technologies|manage preferences)\b/i;
const DISMISS_RE = /^(no,? thanks?|no thank you|not now|maybe later|close|close dialog|close modal|dismiss|×|✕|x)$/i;

/**
 * Close a marketing pop-up (email/SMS sign-up, discount offer) that covers the
 * page, by declining it. Never touches cookie/consent dialogs, never types.
 */
function dismissMarketingPopup(): string | null {
  const dialogs = [...document.querySelectorAll('[role="dialog"], [aria-modal="true"], [class*="modal" i], [id*="modal" i], [class*="popup" i]')].filter(
    (d) => visible(d) && (d as HTMLElement).innerText.length > 20,
  ) as HTMLElement[];
  for (const d of dialogs) {
    const t = d.innerText;
    if (!MARKETING_RE.test(t) || CONSENT_RE.test(t.slice(0, 600))) continue;
    const btn = [...d.querySelectorAll('button, [role="button"], a')].find((b) => {
      if (!visible(b)) return false;
      const n = (accessibleName(b) || b.getAttribute("title") || "").trim();
      return DISMISS_RE.test(n) && clickVerdict(n).ok;
    }) as HTMLElement | undefined;
    if (btn) {
      const what = t.replace(/\s+/g, " ").trim().slice(0, 60);
      btn.click();
      return `Closed a pop-up ("${what}…") by choosing "${accessibleName(btn) || "close"}".`;
    }
  }
  return null;
}

const adapter = () => ADAPTERS.find((a) => a.matches(location.hostname)) ?? null;
const fail = (error: string, code: "failed" | "not_found" | "blocked" = "failed"): ActionResponse => ({ ok: false, code, error });

function blocker(): "signin" | "challenge" | null {
  if (visibleChallenge()) return "challenge";
  const hasPw = [...document.querySelectorAll('input[type="password"]')].some(visible);
  if (pageRestriction() === "sign-in or account page" || pageRestriction() === "sign-in page") return "signin";
  return looksLikeSignIn(location.href, `${visibleDialogText()} ${hasPw ? "password" : ""}`, hasPw) ? "signin" : null;
}

function clickLater(el: HTMLElement) {
  el.scrollIntoView({ block: "center", behavior: "instant" as ScrollBehavior });
  setTimeout(() => el.click(), 80);
}

function setQuantity(ctrl: HTMLSelectElement | HTMLInputElement, qty: number): boolean {
  const v = String(qty);
  if (ctrl instanceof HTMLSelectElement) {
    const opt = [...ctrl.options].find((o) => o.value === v || o.text.trim() === v);
    if (!opt) return false;
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set?.call(ctrl, opt.value);
  } else {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(ctrl, v);
  }
  ctrl.dispatchEvent(new Event("input", { bubbles: true }));
  ctrl.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
}

export async function cartAction(a: ShopAction): Promise<ActionResponse> {
  const ad = adapter();
  if (!ad) return fail(`DealAgent has no add-to-cart adapter for ${location.hostname}.`, "not_found");

  if (a.kind === "cart_prepare") {
    const notes: string[] = [];
    const b = blocker();
    const p = extractProduct(document, location.href);
    const check: ProductCheck = {
      title: p.title,
      price: ad.price?.() ?? p.price,
      seller: ad.seller() ?? p.seller,
      variant: ad.currentVariant(),
      stock: "unknown",
      stockText: null,
      variantAction: "not_needed",
      quantityAction: "not_needed",
      addButton: null,
      blocker: b,
      notes,
    };
    if (b) return { ok: true, data: check };
    const dismissed = dismissMarketingPopup();
    if (dismissed) {
      notes.push(dismissed);
      await new Promise((r) => setTimeout(r, 600));
    }

    if (a.variant) {
      const titleHas = sameVariant(p.title ?? document.title, a.variant) || new RegExp(`\\b${a.variant}\\b`, "i").test(p.title ?? "");
      if (sameVariant(check.variant, a.variant) || (!check.variant && titleHas)) check.variantAction = "ok";
      else {
        const ctrl = ad.variantControl(a.variant);
        if (!ctrl) check.variantAction = "not_found";
        else {
          const name = accessibleName(ctrl) || ctrl.getAttribute("aria-label") || a.variant;
          const v = clickVerdict(name);
          if (!v.ok) return fail(v.reason, "blocked");
          clickLater(ctrl);
          check.variantAction = "switching";
          notes.push(`Selected "${name}".`);
          return { ok: true, data: check };
        }
      }
    }

    const qctrl = ad.quantityControl();
    if (a.quantity > 1) {
      if (qctrl && setQuantity(qctrl, a.quantity)) check.quantityAction = "ok";
      else check.quantityAction = "not_found";
    } else if (qctrl && qctrl.value && qctrl.value !== "1") {
      check.quantityAction = setQuantity(qctrl, 1) ? "ok" : "not_found";
    }

    const st = ad.stock();
    check.stock = st.stock;
    check.stockText = st.text;
    const btn = ad.addButton();
    check.addButton = btn ? accessibleName(btn) : null;
    return { ok: true, data: check };
  }

  if (a.kind === "cart_click_add") {
    const r = pageRestriction();
    if (r) return fail(`This is a ${r}; DealAgent doesn't act here.`, "blocked");
    const b = blocker();
    if (b) return { ok: false, code: "signin", error: b === "challenge" ? "The site is showing a human-verification check." : "The site is asking you to sign in." };
    dismissMarketingPopup();
    const btn = ad.addButton();
    if (!btn) return fail(`Couldn't find the Add to cart button on ${ad.name}. The page may have changed or the item can't be added; please add it yourself.`, "not_found");
    const name = accessibleName(btn);
    const v = clickVerdict(name);
    if (!v.ok) return fail(v.reason, "blocked");
    if ((btn as HTMLButtonElement).disabled || btn.getAttribute("aria-disabled") === "true") return fail(`${ad.name}'s "${name}" button is disabled (often: out of stock or an option isn't selected).`);
    countBefore = genericCartCount(CART_COUNT_SELECTORS[ad.id]);
    clickLater(btn);
    return { ok: true, note: `Clicked "${name}" on ${ad.name}.` };
  }

  if (a.kind === "cart_confirm") {
    const until = Date.now() + Math.min(a.timeoutMs, 15000);
    let res: ConfirmResult = { state: "unknown", text: "" };
    while (Date.now() < until) {
      await new Promise((r) => setTimeout(r, 400));
      const b = blocker();
      if (b) {
        res = { state: b, text: b === "signin" ? "The site asked you to sign in or continue as guest." : "The site showed a human-verification check." };
        break;
      }
      const c = ad.confirmation();
      const dlg = visibleDialogText();
      if (c || ADDED_RE.test(dlg)) {
        res = { state: "added", text: (c ?? dlg).slice(0, 200) };
        break;
      }
      const now = genericCartCount(CART_COUNT_SELECTORS[ad.id]);
      if (countBefore !== null && now !== null && now > countBefore) {
        res = { state: "added", text: `Cart count went from ${countBefore} to ${now}.` };
        break;
      }
      const err = ad.addError() ?? (ADD_ERROR_RE.test(dlg) ? dlg.match(ADD_ERROR_RE)![0] : null);
      if (err) {
        res = { state: "error", text: err };
        break;
      }
    }
    return { ok: true, data: res };
  }

  if (a.kind === "cart_read") {
    const b = blocker();
    let lines = ad.cartLines().filter((l) => l.title);
    let method: CartRead["method"] = "adapter";
    if (!lines.length) {
      lines = genericCartLines(a.titleHint);
      method = "generic";
    }
    const out: CartRead = { lines, method, blocker: b };
    return { ok: true, data: out, note: txt(document.querySelector("h1")).slice(0, 80) };
  }
  return fail("Unknown cart step.");
}
