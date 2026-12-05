// Helpers shared by the retailer adapters.

import { clickVerdict } from "../../shared/shop/policy";
import type { CartLine } from "../../shared/shop/types";
import { accessibleName, visible } from "../actions";

export const $$ = (sel: string, root: ParentNode = document) => [...root.querySelectorAll(sel)] as HTMLElement[];
export const $ = (sel: string, root: ParentNode = document) => root.querySelector(sel) as HTMLElement | null;
export const txt = (el: Element | null | undefined) => (el as HTMLElement | null)?.innerText?.replace(/\s+/g, " ").trim() ?? "";

export function money(s: string | null | undefined): number | null {
  const m = (s ?? "").replace(/,/g, "").match(/\$\s*(\d+(?:\.\d{1,2})?)/);
  return m ? Number(m[1]) : null;
}

const ADD_RE = /^\s*add to (cart|bag|basket)\b/i;

/** First visible, enabled element matching a selector whose label says "Add to cart" and passes the policy. */
export function addButtonFrom(selectors: string[]): HTMLElement | null {
  for (const sel of selectors) {
    for (const el of $$(sel)) {
      if (!visible(el)) continue;
      const name = accessibleName(el);
      if (!ADD_RE.test(name)) continue;
      if (!clickVerdict(name).ok) continue;
      return el;
    }
  }
  return null;
}

export function visibleDialogText(): string {
  return $$('[role="dialog"], [role="alertdialog"], [aria-modal="true"], [role="status"], [role="alert"]')
    .filter(visible)
    .map(txt)
    .join(" | ")
    .slice(0, 1500);
}

export const ADDED_RE = /\b(added to (your )?(cart|bag|basket)|item added|added!|added\s+\d+\s+item|in your cart|was added)\b/i;
export const ADD_ERROR_RE =
  /\b(please select|select an? (option|size|color|style)|out of stock|sold out|currently unavailable|not available for (delivery|shipping)|couldn'?t add|could not add|unable to add|limit \d+ per|quantity limit|something went wrong)\b/i;

/** Read the quantity from a cart line container: select, input, or "Qty: N" text. */
export function quantityIn(root: Element): number | null {
  const sel = root.querySelector('select[name*="qty" i], select[name*="quantity" i], select[aria-label*="quantity" i], select[id*="quantity" i]') as HTMLSelectElement | null;
  if (sel) return Number(sel.value) || Number(sel.selectedOptions[0]?.text) || null;
  const inp = root.querySelector('input[name*="qty" i], input[name*="quantity" i], input[aria-label*="quantity" i]') as HTMLInputElement | null;
  if (inp && /^\d+$/.test(inp.value)) return Number(inp.value);
  const m = txt(root as HTMLElement).match(/\b(?:qty|quantity)\s*:?\s*(\d{1,2})\b/i);
  return m ? Number(m[1]) : null;
}

export function sellerIn(text: string): string | null {
  const m = text.match(/\b(?:sold(?: and shipped)? by|ships from and sold by|sold & shipped by)\s*:?\s*([A-Z0-9][\w&'.\- ]{1,40}?)(?=\s*(?:\||\.|,|$|\n|fulfilled|shipped|ships|\$|qty|quantity|\d))/i);
  return m ? m[1].trim() : null;
}

const COLOR_WORDS = /\b(black|white|silver|gr[ae]y|blue|navy|midnight( blue)?|smoky pink|pink|rose|red|green|gold|beige|sand|purple|platinum|graphite|cream|titanium|starlight)\b/i;
export const colorIn = (t: string) => t.match(COLOR_WORDS)?.[0] ?? null;

/** Significant tokens of a product title: model numbers first. */
export function titleTokens(title: string): { models: string[]; words: string[] } {
  const norm = title.toLowerCase().replace(/[‐‑–—]/g, "-");
  const models = [...new Set(norm.match(/\b[a-z]*\d[\w-]*\b/g) ?? [])].filter((t) => t.length >= 3 && /[a-z]/.test(t)).map((t) => t.replace(/-/g, ""));
  const words = norm.split(/[^a-z0-9]+/).filter((w) => w.length > 3 && !/^(with|wireless|the|and|for|new|best)$/.test(w));
  return { models, words };
}

export function titleMatches(expected: string, found: string): boolean {
  const e = titleTokens(expected);
  const f = found.toLowerCase().replace(/[‐‑–—-]/g, "");
  if (e.models.length) return e.models.every((m) => f.includes(m));
  const hits = e.words.filter((w) => f.includes(w)).length;
  return e.words.length > 0 && hits / e.words.length >= 0.6;
}

/**
 * Generic cart reader: finds the smallest blocks on the page that contain the
 * product's model/title tokens and a price, and reads title, price, quantity,
 * seller and color from each. Used when an adapter's own selectors find nothing.
 */
export function genericCartLines(titleHint: string): CartLine[] {
  const t = titleTokens(titleHint);
  const want = (s: string) => {
    const n = s.toLowerCase().replace(/[‐‑–—-]/g, "");
    return t.models.length ? t.models.every((m) => n.includes(m)) : t.words.filter((w) => n.includes(w)).length >= Math.max(2, t.words.length * 0.6);
  };
  const main = (document.querySelector("main") ?? document.body) as HTMLElement;
  const blocks = $$("li, article, section, div, tr", main).filter((el) => {
    const s = txt(el);
    return s.length > 20 && s.length < 1500 && want(s) && /\$\s*\d/.test(s) && visible(el);
  });
  // Keep innermost blocks that still contain a price.
  const inner = blocks.filter((b) => !blocks.some((o) => o !== b && b.contains(o)));
  const lines: CartLine[] = [];
  for (const b of inner.slice(0, 5)) {
    // Widen to the closest ancestor that also has a quantity control, if the block lacks one.
    let el: HTMLElement = b;
    for (let up = b.parentElement, i = 0; up && i < 4 && quantityIn(el) === null; up = up.parentElement, i++) {
      if (txt(up).length > 2500) break;
      if (quantityIn(up) !== null) el = up;
    }
    const s = txt(el);
    const titleEl = $$("a, h2, h3, h4, [class*='title' i], [data-test*='title' i]", el).find((x) => want(txt(x)));
    lines.push({
      title: titleEl ? txt(titleEl) : s.slice(0, 120),
      price: money(s),
      quantity: quantityIn(el),
      seller: sellerIn(s),
      variant: colorIn(titleEl ? `${txt(titleEl)} ${s}` : s),
    });
  }
  return lines;
}
