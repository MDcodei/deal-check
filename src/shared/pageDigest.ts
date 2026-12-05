// Turns a parsed retailer page into a compact digest for the agent:
// structured product data (via the extractor) plus cleaned visible text.
// Runs in the offscreen document (DOMParser) and in Node tests (linkedom).

import { extractProduct } from "./extract";
import type { ExtractedProduct } from "./types";

export interface PageDigest {
  url: string;
  product: ExtractedProduct;
  text: string;
  truncated: boolean;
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
  return { url, product, text: truncated ? text.slice(0, maxChars) : text, truncated };
}
