// Turns a parsed retailer page into a compact digest for the agent:
// structured product data (via the extractor) plus cleaned visible text.
// Runs in the offscreen document (DOMParser) and in Node tests (linkedom).

import { extractProduct } from "./extract";
import { extractVariantData, type VariantData } from "./pageData";
import type { ExtractedProduct } from "./types";

export interface PageDigest {
  url: string;
  /** The document's <title>. */
  pageTitle: string | null;
  product: ExtractedProduct;
  text: string;
  truncated: boolean;
  /** Same-site links with visible text (for search pages: candidate product URLs). */
  links: { text: string; url: string }[];
  /** The site's own search form as a URL template with "{q}", if the page has one. */
  searchTemplate: string | null;
  /**
   * Links to sibling variants of this product (e.g. color swatches whose URLs
   * differ only at the end, like …/wh1000xm5-b vs …/wh1000xm5-p), with labels.
   */
  variantLinks: { label: string; url: string }[];
  /**
   * Per-variant price / stock / delivery from data the page embeds (inline
   * JSON, JSON-LD), labeled with swatch names where the data has none.
   */
  variantData: VariantData[];
}

const NOISE = "script,style,noscript,svg,iframe,template,header,footer,nav,form,[aria-hidden='true']";

export function digestDocument(doc: Document, url: string, maxChars = 6000): PageDigest {
  // Extract before stripping anything — JSON-LD lives in <script> tags.
  const product = extractProduct(doc, url);
  const root = (doc.querySelector("main") ?? doc.querySelector("#dp") ?? doc.body) as Element | null;
  let text = "";
  if (root) {
    const clone = root.cloneNode(true) as Element;
    clone.querySelectorAll(NOISE).forEach((el) => el.remove());
    text = (clone.textContent ?? "").replace(/[ \t\r\f\v]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();
  }
  const truncated = text.length > maxChars;
  const variantLinks = collectVariantLinks(doc, url);
  return {
    url,
    pageTitle: doc.title?.trim() || null,
    product,
    text: truncated ? text.slice(0, maxChars) : text,
    truncated,
    links: collectLinks(doc, url),
    searchTemplate: findSearchTemplate(doc, url),
    variantLinks,
    variantData: extractVariantData(doc, url).map((v) => ({
      ...v,
      label: v.label ?? variantLinks.find((l) => samePath(l.url, v.url))?.label ?? null,
    })),
  };
}

function samePath(a: string, b: string): boolean {
  try {
    const x = new URL(a);
    const y = new URL(b);
    return x.hostname === y.hostname && x.pathname.replace(/\/+$/, "") === y.pathname.replace(/\/+$/, "");
  } catch {
    return false;
  }
}

function collectVariantLinks(doc: Document, base: string, max = 12): { label: string; url: string }[] {
  let here: URL;
  try {
    here = new URL(base);
  } catch {
    return [];
  }
  const path = here.pathname.replace(/\/+$/, "");
  const out = new Map<string, string>();
  for (const a of Array.from(doc.querySelectorAll("a[href]"))) {
    let u: URL;
    try {
      u = new URL(a.getAttribute("href")!, base);
    } catch {
      continue;
    }
    if (u.hostname !== here.hostname) continue;
    const p = u.pathname.replace(/\/+$/, "");
    if (p === path || Math.abs(p.length - path.length) > 4 || path.length < 12) continue;
    let i = 0;
    while (i < p.length && p[i] === path[i]) i++;
    if (i < Math.max(p.length, path.length) - 4) continue; // must differ only near the end
    const label = (
      a.getAttribute("aria-label") ||
      a.getAttribute("title") ||
      a.querySelector("img")?.getAttribute("alt") ||
      a.textContent ||
      ""
    )
      .replace(/#[0-9a-f]{3,8}\s*\|?/gi, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 80);
    u.hash = "";
    if (!out.has(u.href)) out.set(u.href, label);
    if (out.size >= max) break;
  }
  return [...out].map(([url, label]) => ({ label, url }));
}

const LINK_NOISE = "header,footer,nav,[aria-hidden='true']";

function siteOf(host: string): string {
  return host.toLowerCase().replace(/^www\./, "").split(".").slice(-2).join(".");
}

function collectLinks(doc: Document, base: string, max = 80): { text: string; url: string }[] {
  let site: string;
  try {
    site = siteOf(new URL(base).hostname);
  } catch {
    return [];
  }
  const seen = new Set<string>();
  const out: { text: string; url: string }[] = [];
  for (const a of Array.from(doc.querySelectorAll("a[href]"))) {
    if (a.closest(LINK_NOISE)) continue;
    const text = (a.textContent ?? "").replace(/\s+/g, " ").trim();
    if (text.length < 8 || text.length > 200) continue;
    let u: URL;
    try {
      u = new URL(a.getAttribute("href")!, base);
    } catch {
      continue;
    }
    if (u.protocol !== "https:" || siteOf(u.hostname) !== site) continue;
    u.hash = "";
    const key = u.href;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ text, url: key });
    if (out.length >= max) break;
  }
  return out;
}

const SEARCH_INPUT = "input[type='search'],input[name='q'],input[name='query'],input[name='search'],input[name='searchTerm'],input[name='keyword'],input[name='k'],input[name='st'],input[name='text']";

function findSearchTemplate(doc: Document, base: string): string | null {
  for (const form of Array.from(doc.querySelectorAll("form"))) {
    if ((form.getAttribute("method") ?? "get").toLowerCase() !== "get") continue;
    const input = form.querySelector(SEARCH_INPUT);
    const name = input?.getAttribute("name");
    if (!name) continue;
    try {
      const action = new URL(form.getAttribute("action") || base, base);
      if (action.protocol !== "https:") continue;
      action.search = "";
      return `${action.href}?${encodeURIComponent(name)}={q}`;
    } catch {
      continue;
    }
  }
  return null;
}
