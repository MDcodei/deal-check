// fetch_page for the extension: fetch from the service worker (only for
// retailers the user enabled, i.e. ones we hold host permission for), then
// parse in the offscreen document. No cookies are sent, nothing is disguised:
// bot-blocked pages are reported as blocked.

import { FetchPageError } from "./agent/tools";
import { detectBlock } from "../shared/blocking";
import type { PageDigest } from "../shared/pageDigest";
import type { DigestRequest, DigestResponse } from "../shared/messages";

const OFFSCREEN_PATH = "src/offscreen/offscreen.html";
let creating: Promise<void> | null = null;

async function ensureOffscreen(): Promise<void> {
  const url = chrome.runtime.getURL(OFFSCREEN_PATH);
  const existing = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
    documentUrls: [url],
  });
  if (existing.length) return;
  if (!creating) {
    creating = chrome.offscreen
      .createDocument({
        url: OFFSCREEN_PATH,
        reasons: [chrome.offscreen.Reason.DOM_PARSER],
        justification: "Parse fetched retailer HTML to extract product data",
      })
      .finally(() => {
        creating = null;
      });
  }
  await creating;
}

export async function fetchPageInExtension(url: string): Promise<PageDigest> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new FetchPageError("invalid URL", "http");
  }
  if (parsed.protocol !== "https:") throw new FetchPageError("only https URLs are fetched", "not_permitted");

  const origin = `${parsed.protocol}//${parsed.hostname}/*`;
  const allowed = await chrome.permissions.contains({ origins: [origin] });
  if (!allowed) {
    throw new FetchPageError(`${parsed.hostname} is not in the user's enabled retailers`, "not_permitted");
  }

  let res: Response;
  try {
    res = await fetch(url, {
      credentials: "omit",
      redirect: "follow",
      headers: { accept: "text/html" },
      signal: AbortSignal.timeout(20_000),
    });
  } catch (e) {
    const msg = (e as Error).name === "TimeoutError" ? "timed out after 20s" : (e as Error).message;
    throw new FetchPageError(msg, "network");
  }
  const type = res.headers.get("content-type") ?? "";
  const html = await res.text();
  const block = detectBlock(html, res.status);
  if (block) throw new FetchPageError(`blocked by the site (${block})`, "blocked");
  if (!res.ok) throw new FetchPageError(`HTTP ${res.status}`, "http");
  if (type && !/html/i.test(type)) throw new FetchPageError(`not an HTML page (${type})`, "not_html");

  await ensureOffscreen();
  const req: DigestRequest = { target: "offscreen", type: "DIGEST_HTML", html, url: res.url || url };
  const out = (await chrome.runtime.sendMessage(req)) as DigestResponse | undefined;
  if (!out) throw new FetchPageError("page parser did not respond", "network");
  if (!out.ok) throw new FetchPageError(`could not parse page: ${out.error}`, "not_html");
  return out.digest;
}
