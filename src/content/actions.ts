// Shopping actions executed in the page, on request from the service worker
// (which only sends them for a task the user started, after approval where
// required). Every action re-checks the hard-stop policy against the real
// element here, so a stale or misleading description can't slip through.

import { extractProduct } from "../shared/extract";
import { clickVerdict, guardPageText, looksLikeSignIn, optionVerdict, restrictedUrl, typeVerdict, type FieldInfo } from "../shared/shop/policy";
import type { ActionResponse, ElementRef, PageSnapshot, ShopAction } from "../shared/shop/types";
import { cartAction } from "./adapters";

const REF_ATTR = "data-dealagent-ref";
const MAX_ELEMENTS = 150;
const MAX_TEXT = 6000;

const INTERACTIVE =
  'a[href], button, input:not([type="hidden"]), select, textarea, [role="button"], [role="link"], [role="radio"], [role="tab"], [role="option"], [role="checkbox"], [role="combobox"], [role="searchbox"], [role="menuitem"], [role="switch"], [aria-pressed]';

const refs = new Map<string, Element>();

export function visible(el: Element): boolean {
  const r = el.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return false;
  const cs = getComputedStyle(el);
  if (cs.visibility === "hidden" || cs.display === "none" || Number(cs.opacity) === 0) return false;
  return !el.closest('[aria-hidden="true"], [inert]');
}

const clean = (s: string | null | undefined, n = 100) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

export function accessibleName(el: Element): string {
  const aria = el.getAttribute("aria-label");
  if (aria?.trim()) return clean(aria);
  const by = el.getAttribute("aria-labelledby");
  if (by) {
    const t = by
      .split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent ?? "")
      .join(" ");
    if (t.trim()) return clean(t);
  }
  if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) {
    const lab = el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`)?.textContent : el.closest("label")?.textContent;
    if (lab?.trim()) return clean(lab);
    if (el instanceof HTMLInputElement && ["submit", "button"].includes(el.type)) return clean(el.value);
    return clean(el.getAttribute("placeholder") ?? el.getAttribute("title") ?? el.getAttribute("name"));
  }
  const text = (el as HTMLElement).innerText;
  if (text?.trim()) return clean(text);
  const img = el.querySelector("img[alt]")?.getAttribute("alt");
  return clean(img ?? el.getAttribute("title") ?? "");
}

function roleOf(el: Element): string {
  const r = el.getAttribute("role");
  if (r) return r;
  if (el instanceof HTMLAnchorElement) return "link";
  if (el instanceof HTMLSelectElement) return "select";
  if (el instanceof HTMLTextAreaElement) return "textbox";
  if (el instanceof HTMLInputElement) {
    if (["submit", "button", "reset"].includes(el.type)) return "button";
    if (el.type === "search") return "searchbox";
    if (["radio", "checkbox", "number"].includes(el.type)) return el.type === "number" ? "spinbutton" : el.type;
    return "textbox";
  }
  return "button";
}

function fieldInfo(el: HTMLInputElement | HTMLTextAreaElement): FieldInfo {
  const lab = el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`)?.textContent : el.closest("label")?.textContent;
  return {
    type: el instanceof HTMLInputElement ? el.type : "textarea",
    name: el.name ?? "",
    id: el.id ?? "",
    autocomplete: el.getAttribute("autocomplete") ?? "",
    placeholder: el.getAttribute("placeholder") ?? "",
    ariaLabel: el.getAttribute("aria-label") ?? "",
    role: el.getAttribute("role") ?? "",
    labelText: lab ?? "",
    inputMode: el.getAttribute("inputmode") ?? "",
  };
}

const SENSITIVE_INPUTS =
  'input[type="password"], input[autocomplete^="cc-"], input[autocomplete*="street-address"], input[autocomplete*="address-line"], input[autocomplete="one-time-code"], input[name*="cardnumber" i], input[name*="cvv" i]';

const CHALLENGE_TEXT =
  /press (&|and) hold|confirm you(’|')?re (a )?human|robot or human\?|verify (that )?you(’|')?re (a )?human|are you a (human|robot)|type the characters you see|enter the characters you see|unusual traffic|pardon our interruption|access denied/i;
// Challenge pop-ups only: reCAPTCHA's always-present badge/anchor frames and
// small Turnstile widgets on normal pages don't count.
const CHALLENGE_FRAMES = 'iframe[src*="recaptcha/api2/bframe"], iframe[src*="recaptcha/enterprise/bframe"], iframe[src*="hcaptcha.com"][src*="challenge"], iframe[src*="challenges.cloudflare.com"], iframe[src*="captcha-delivery.com"], iframe[id*="captcha" i], iframe[name*="captcha" i]';

/**
 * A human-verification challenge that is actually showing (not just present
 * in the HTML, which some sites always include). DealAgent never tries to get
 * past these; the user does.
 */
export function visibleChallenge(): string | null {
  const big = (e: Element) => {
    const r = e.getBoundingClientRect();
    return r.width >= 250 && r.height >= 250;
  };
  if ([...document.querySelectorAll(CHALLENGE_FRAMES)].some(big)) return "human-verification challenge";
  const text = document.body.innerText;
  const m = text.match(CHALLENGE_TEXT);
  if (!m) return null;
  // Challenge text counts when the challenge widget exists, when it's inside a
  // visible dialog/overlay, or when it's essentially the whole page.
  if (document.querySelector("#px-captcha, #px-captcha-wrapper, [id^='px-captcha']")) return `human-verification challenge ("${m[0]}")`;
  const overlay = [...document.querySelectorAll('[role="dialog"], [aria-modal="true"], [role="alertdialog"], div[style*="position: fixed"], div[style*="z-index"]')].some(
    (d) => visible(d) && CHALLENGE_TEXT.test((d as HTMLElement).innerText ?? ""),
  );
  if (overlay || text.length < 3000) return `human-verification challenge ("${m[0]}")`;
  return null;
}

/** Why this page is read-only for DealAgent, if it is. */
export function pageRestriction(): string | null {
  const byUrl = restrictedUrl(location.href);
  if (byUrl) return byUrl;
  const sensitive = [...document.querySelectorAll(SENSITIVE_INPUTS)].filter(visible);
  if (sensitive.some((e) => (e as HTMLInputElement).type === "password")) return "sign-in page";
  if (sensitive.length) return "page with payment, address or code fields";
  return null;
}

function formIsSensitive(form: HTMLFormElement | null): boolean {
  if (!form) return false;
  if (restrictedUrl(form.getAttribute("action"))) return true;
  return !!form.querySelector(SENSITIVE_INPUTS);
}

function verdictFor(el: Element, name: string): string | undefined {
  const href = el instanceof HTMLAnchorElement ? el.href : null;
  const form = (el as HTMLButtonElement).form ?? el.closest("form");
  if (formIsSensitive(form)) return "Part of a sign-in, address or payment form.";
  const v = clickVerdict(name, { href, formAction: form?.getAttribute("action") });
  return v.ok ? undefined : v.reason;
}

function stateOf(el: Element): string | undefined {
  const s: string[] = [];
  if ((el as HTMLButtonElement).disabled || el.getAttribute("aria-disabled") === "true") s.push("disabled");
  if (el.getAttribute("aria-selected") === "true" || el.getAttribute("aria-pressed") === "true" || el.getAttribute("aria-checked") === "true")
    s.push("selected");
  if ((el as HTMLInputElement).checked) s.push("checked");
  if (el.getAttribute("aria-expanded") === "true") s.push("expanded");
  return s.length ? s.join(",") : undefined;
}

function shortHref(href: string): string {
  try {
    const u = new URL(href);
    return (u.host === location.host ? "" : u.host) + u.pathname.slice(0, 80) + (u.search.length < 40 ? u.search : "");
  } catch {
    return href.slice(0, 80);
  }
}

export function snapshot(focus?: string): PageSnapshot {
  for (const el of document.querySelectorAll(`[${REF_ATTR}]`)) el.removeAttribute(REF_ATTR);
  refs.clear();

  const focusWords = (focus ?? "").toLowerCase().split(/\W+/).filter((w) => w.length > 2);
  const seen = new Set<string>();
  const all: { el: Element; item: ElementRef; score: number }[] = [];
  let n = 0;
  for (const found of document.querySelectorAll(INTERACTIVE)) {
    let el: Element = found;
    let proxyFor: HTMLInputElement | null = null;
    if (!visible(found)) {
      // Custom radios/checkboxes: the real input is hidden and its label is what people click.
      if (!(found instanceof HTMLInputElement && ["radio", "checkbox"].includes(found.type))) continue;
      const lab = (found.id ? document.querySelector(`label[for="${CSS.escape(found.id)}"]`) : null) ?? found.closest("label");
      if (!lab || !visible(lab)) continue;
      el = lab;
      proxyFor = found;
    }
    const inChrome = el.closest("footer, nav, header, [role=contentinfo], [role=navigation]");
    const role = proxyFor ? proxyFor.type : roleOf(el);
    if (inChrome && !/search/.test(role) && !/cart|bag/i.test(el.getAttribute("aria-label") ?? "")) continue;
    const name = accessibleName(el);
    if (!name && !(el instanceof HTMLInputElement)) continue;
    const href = el instanceof HTMLAnchorElement ? shortHref(el.href) : undefined;
    const key = `${role}|${name}|${href ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const item: ElementRef = { ref: "", role, name };
    if (href) item.href = href;
    if (el instanceof HTMLSelectElement) {
      item.value = el.selectedOptions[0]?.text.trim();
      item.options = [...el.options].slice(0, 20).map((o) => clean(o.text, 40));
    } else if (el instanceof HTMLInputElement && !["submit", "button", "radio", "checkbox"].includes(el.type)) {
      // Never report what's typed in a field except search/quantity values.
      item.value = typeVerdict(fieldInfo(el), "x").ok || /qty|quantity/i.test(name) ? clean(el.value, 40) : undefined;
    }
    const st = stateOf(proxyFor ?? el);
    if (st) item.state = st;
    if (role !== "textbox" && role !== "searchbox") {
      const b = verdictFor(el, name);
      if (b) item.blocked = b;
    }
    const lname = name.toLowerCase();
    const score = (focusWords.some((w) => lname.includes(w)) ? 0 : 1) + (/cart|bag|quantity|qty|color|size|style|option/.test(lname) ? 0 : 0.5);
    all.push({ el, item, score: score + n++ / 100000 });
  }
  const chosen = all.sort((a, b) => a.score - b.score).slice(0, MAX_ELEMENTS);
  chosen.sort((a, b) => (a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
  chosen.forEach((c, i) => {
    c.item.ref = `e${i + 1}`;
    c.el.setAttribute(REF_ATTR, c.item.ref);
    refs.set(c.item.ref, c.el);
  });

  const root = document.querySelector("main") ?? document.body;
  const raw = (root as HTMLElement).innerText.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  let summary = "";
  try {
    const p = extractProduct(document, location.href);
    summary =
      `Product data read from the page: ${JSON.stringify({ title: p.title, price: p.price, currency: p.currency, seller: p.seller, availability: p.availability, condition: p.condition })}\n\n`;
  } catch {
    /* not a product page */
  }
  const guarded = guardPageText(raw.slice(0, MAX_TEXT));
  const hasPassword = [...document.querySelectorAll('input[type="password"]')].some(visible);
  return {
    url: location.href,
    title: document.title,
    text: summary + guarded.text,
    elements: chosen.map((c) => c.item),
    restricted: pageRestriction(),
    signInWall: looksLikeSignIn(location.href, raw, hasPassword),
    botCheck: visibleChallenge(),
    injectionFlags: guarded.flagged,
    truncated: raw.length > MAX_TEXT || all.length > MAX_ELEMENTS,
  };
}

function find(ref: string, name: string): Element | ActionResponse {
  const el = refs.get(ref) ?? document.querySelector(`[${REF_ATTR}="${CSS.escape(ref)}"]`);
  if (!el || !el.isConnected) return { ok: false, code: "stale", error: `Element ${ref} is gone (the page changed). Read the page again.` };
  const now = accessibleName(el);
  if (name && now.toLowerCase() !== name.toLowerCase() && !now.toLowerCase().startsWith(name.toLowerCase().slice(0, 30)))
    return { ok: false, code: "stale", error: `Element ${ref} is now "${now}", not "${name}". Read the page again.` };
  return el;
}

const blocked = (error: string): ActionResponse => ({ ok: false, code: "blocked", error });

/** Clicks asynchronously so the reply is sent before any navigation. */
function clickLater(el: HTMLElement) {
  el.scrollIntoView({ block: "center", behavior: "instant" as ScrollBehavior });
  setTimeout(() => el.click(), 60);
}

function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) {
  const proto = Object.getPrototypeOf(el);
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

export async function runAction(a: ShopAction): Promise<ActionResponse> {
  switch (a.kind) {
    case "ping":
      return { ok: true };
    case "snapshot":
      return { ok: true, snapshot: snapshot(a.focus) };
    case "click": {
      const r = pageRestriction();
      if (r) return blocked(`This is a ${r}. DealAgent doesn't act on these pages; it's your turn.`);
      const el = find(a.ref, a.name);
      if (!(el instanceof Element)) return el;
      const reason = verdictFor(el, accessibleName(el));
      if (reason) return blocked(reason);
      if ((el as HTMLButtonElement).disabled || el.getAttribute("aria-disabled") === "true") return { ok: false, code: "failed", error: `"${a.name}" is disabled.` };
      clickLater(el as HTMLElement);
      return { ok: true, note: `Clicked "${accessibleName(el)}".` };
    }
    case "select": {
      const r = pageRestriction();
      if (r) return blocked(`This is a ${r}. DealAgent doesn't act on these pages.`);
      const el = find(a.ref, a.name);
      if (!(el instanceof Element)) return el;
      if (!(el instanceof HTMLSelectElement)) return { ok: false, code: "failed", error: "That element isn't a dropdown. For swatches or buttons, use click." };
      const want = a.option.trim().toLowerCase();
      const opt = [...el.options].find((o) => o.text.trim().toLowerCase() === want || o.value.toLowerCase() === want) ??
        [...el.options].find((o) => o.text.trim().toLowerCase().startsWith(want));
      if (!opt) return { ok: false, code: "not_found", error: `No option "${a.option}". Options: ${[...el.options].map((o) => o.text.trim()).join(", ")}` };
      const v = optionVerdict(opt.text);
      if (!v.ok) return blocked(v.reason);
      if (formIsSensitive(el.form)) return blocked("That dropdown is part of a sign-in, address or payment form.");
      setNativeValue(el, opt.value);
      return { ok: true, note: `Selected "${opt.text.trim()}".` };
    }
    case "type": {
      const r = pageRestriction();
      if (r) return blocked(`This is a ${r}. DealAgent never types on these pages.`);
      const el = find(a.ref, a.name);
      if (!(el instanceof Element)) return el;
      if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return { ok: false, code: "failed", error: "That element isn't a text field." };
      const v = typeVerdict(fieldInfo(el), a.text);
      if (!v.ok) return blocked(v.reason);
      el.focus();
      setNativeValue(el, a.text);
      if (a.submit) {
        const form = el.form;
        if (form && !formIsSensitive(form)) setTimeout(() => form.requestSubmit(), 60);
        else {
          for (const type of ["keydown", "keypress", "keyup"])
            el.dispatchEvent(new KeyboardEvent(type, { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true }));
        }
      }
      return { ok: true, note: `Typed "${a.text}"${a.submit ? " and submitted the search" : ""}.` };
    }
    case "wait_for": {
      const until = Date.now() + Math.min(a.timeoutMs, 15000);
      const want = a.text.toLowerCase();
      while (Date.now() < until) {
        if (document.body.innerText.toLowerCase().includes(want)) return { ok: true, note: `"${a.text}" appeared.` };
        await new Promise((r) => setTimeout(r, 300));
      }
      return { ok: false, code: "timeout", error: `"${a.text}" didn't appear within ${Math.round(a.timeoutMs / 1000)}s.` };
    }
    case "cart_prepare":
    case "cart_click_add":
    case "cart_confirm":
    case "cart_read":
      return cartAction(a);
  }
}
