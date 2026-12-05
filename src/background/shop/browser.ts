// Tab control for the shopping agent: opening pages, making sure the content
// script is present, sending actions and waiting for pages to settle.

import contentScript from "../../content/index.ts?script";
import type { ActionResponse, PageSnapshot, ShopAction } from "../../shared/shop/types";

export class BrowserError extends Error {
  constructor(
    message: string,
    readonly code: "not_permitted" | "bad_url" | "no_tab" | "load_failed" | "no_script",
  ) {
    super(message);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function parseHttpUrl(url: string): URL {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new BrowserError(`Not a valid URL: ${url}`, "bad_url");
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new BrowserError("Only http(s) pages can be opened.", "bad_url");
  return u;
}

export async function hasHostAccess(url: string): Promise<boolean> {
  const u = parseHttpUrl(url);
  return chrome.permissions.contains({ origins: [`${u.protocol}//${u.host}/*`] });
}

/** Resolves when the tab finishes loading (or after the timeout), then lets client-side rendering settle. */
export async function waitForLoad(tabId: number, timeoutMs = 30000, settleMs = 1500): Promise<chrome.tabs.Tab> {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab) throw new BrowserError("The tab was closed.", "no_tab");
  if (tab.status !== "complete") {
    await new Promise<void>((resolve) => {
      const done = () => {
        chrome.tabs.onUpdated.removeListener(onUpd);
        clearTimeout(timer);
        resolve();
      };
      const onUpd = (id: number, info: chrome.tabs.OnUpdatedInfo) => {
        if (id === tabId && info.status === "complete") done();
      };
      const timer = setTimeout(done, timeoutMs);
      chrome.tabs.onUpdated.addListener(onUpd);
    });
  }
  await sleep(settleMs);
  const after = await chrome.tabs.get(tabId).catch(() => null);
  if (!after) throw new BrowserError("The tab was closed.", "no_tab");
  return after;
}

async function send(tabId: number, action: ShopAction): Promise<ActionResponse | undefined> {
  try {
    return (await chrome.tabs.sendMessage(tabId, { type: "SHOP_ACTION", action })) as ActionResponse | undefined;
  } catch {
    return undefined;
  }
}

export async function ensureScript(tabId: number): Promise<void> {
  if ((await send(tabId, { kind: "ping" }))?.ok) return;
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: [contentScript] });
  } catch (e) {
    const m = (e as Error).message;
    if (/error page/i.test(m))
      throw new BrowserError("The page didn't load (the site refused the connection or is down). Some stores refuse automated or unusual browser connections; try opening it yourself.", "load_failed");
    throw new BrowserError(`DealAgent can't run on this page: ${m}`, "no_script");
  }
  for (let i = 0; i < 12; i++) {
    await sleep(150);
    if ((await send(tabId, { kind: "ping" }))?.ok) return;
  }
  throw new BrowserError("DealAgent's page helper didn't start on this page.", "no_script");
}

export async function act(tabId: number, action: ShopAction): Promise<ActionResponse> {
  await ensureScript(tabId);
  const r = await send(tabId, action);
  return r ?? { ok: false, code: "failed", error: "The page didn't respond (it may have navigated). Read the page again." };
}

export async function snapshotTab(tabId: number, focus?: string): Promise<PageSnapshot> {
  const r = await act(tabId, { kind: "snapshot", focus });
  if (!r.ok || !r.snapshot) throw new BrowserError(r.ok ? "No page data." : r.error, "load_failed");
  return r.snapshot;
}

export async function openTab(url: string, opts: { tabId?: number | null; active?: boolean } = {}): Promise<number> {
  parseHttpUrl(url);
  if (!(await hasHostAccess(url)))
    throw new BrowserError(
      `DealAgent isn't allowed to open and read ${new URL(url).host}. You can allow it in Settings → Store access.`,
      "not_permitted",
    );
  let tabId = opts.tabId ?? null;
  if (tabId !== null && (await chrome.tabs.get(tabId).catch(() => null))) {
    await chrome.tabs.update(tabId, { url, active: opts.active ?? true });
  } else {
    const t = await chrome.tabs.create({ url, active: opts.active ?? true });
    if (t.id === undefined) throw new BrowserError("Couldn't open a tab.", "no_tab");
    tabId = t.id;
  }
  await sleep(300);
  await waitForLoad(tabId);
  return tabId;
}

/** After a click: wait for a navigation or in-page update to settle. */
export async function settleAfterAction(tabId: number): Promise<void> {
  await sleep(900);
  await waitForLoad(tabId, 20000, 1200);
}

/** A short, cheap description of the page after an action (dialogs matter: "Added to cart" sheets). */
export async function brief(tabId: number): Promise<{ url: string; title: string; dialog: string | null }> {
  const [res] = await chrome.scripting
    .executeScript({
      target: { tabId },
      func: () => {
        const dlg = [...document.querySelectorAll('[role="dialog"], [role="alertdialog"], [aria-modal="true"]')].find((d) => {
          const r = d.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        }) as HTMLElement | undefined;
        return { url: location.href, title: document.title, dialog: dlg ? dlg.innerText.replace(/\s+/g, " ").slice(0, 700) : null };
      },
    })
    .catch(() => [undefined]);
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  return (res?.result as { url: string; title: string; dialog: string | null } | undefined) ?? { url: tab?.url ?? "", title: tab?.title ?? "", dialog: null };
}
