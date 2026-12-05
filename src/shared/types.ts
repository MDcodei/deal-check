// Shared types used across content script, service worker, offscreen
// document, side panel and settings page.

/** Where a price came from. Every price rendered in the UI carries one. */
export type PriceLabel =
  | "verified on page"
  | "fetched from retailer page"
  | "from third-party tracker"
  | "from search snippet";

export type ExtractionSource = "json-ld" | "meta" | "microdata" | "dom";

export type ItemCondition = "new" | "used" | "refurbished" | "open-box" | "damaged" | null;

/** Product data pulled from a real page. Any field we can't find is null. */
export interface ExtractedProduct {
  url: string;
  /** Product image URL (display only; never sent to the agent). */
  image?: string | null;
  canonicalUrl: string | null;
  hostname: string;
  title: string | null;
  price: number | null;
  currency: string | null;
  /** Strategy that produced `price`. null when no price was found. */
  priceSource: ExtractionSource | null;
  seller: string | null;
  availability: string | null;
  condition: ItemCondition;
  /** A "was"/"list"/"typical" price displayed next to the current price. */
  wasPrice: number | null;
  brand: string | null;
  sku: string | null;
  gtin: string | null;
  mpn: string | null;
  /** Human-readable notes about ambiguity or conflicts found while extracting. */
  notes: string[];
  extractedAt: number;
}

export interface Offer {
  retailer: string;
  price: number | null;
  currency: string | null;
  /** Shipping cost as stated by the source; null if not stated. */
  shipping: number | null;
  /** price + shipping when both are known, otherwise null. */
  totalCost: number | null;
  url: string;
  label: PriceLabel;
  seller: string | null;
  condition: string | null;
  note: string | null;
  /** Variant as shown at the source (color / model / capacity), if stated. */
  variant: string | null;
  /** Same variant as the product being checked? Code checks can force "different". */
  variantMatch: "same" | "different" | "unknown";
  /** "range" and "metadata" prices never count as confirmed on their own. */
  priceKind: "single" | "range" | "metadata";
  availability: Availability;
  /** Delivery / pickup details as stated, e.g. "Est. delivery Dec 16-17". */
  fulfillment: string | null;
  /**
   * Confirmed on the seller's own page, same variant, a single displayed price.
   * Only confirmed offers can support a verdict (and only if not out of stock).
   */
  confirmed: boolean;
  /** Why it isn't confirmed, or other code-detected problems. */
  issues: string[];
  /** How the price was verified, in plain words (shown next to the label). */
  verifiedBy: string;
  /** Same variant, or the same model in another color, or another model. */
  variantKind: "same" | "other color" | "other model" | "unknown";
  /** Where the stock status came from; null when it couldn't be read. */
  stockSource: "page data" | "page text" | "agent" | null;
}

/** Same model, different color, found on a seller's own page. */
export interface OtherColorOffer extends Offer {
  color: string;
  /** Price confirmed for that color on the seller's own page. */
  colorConfirmed: boolean;
  /** Counted toward the verdict (only when "Color is flexible" is on). */
  countsTowardVerdict: boolean;
}

export type Availability = "in stock" | "out of stock" | "pickup only" | "limited stock" | "preorder" | "unknown";

export type Verdict = "Good deal" | "Wait" | "Better elsewhere" | "Not enough data";

export type CheckedStatus =
  | "confirmed" // price read on the seller's own page
  | "unconfirmed" // price only from search snippets or trackers
  | "blocked" // page couldn't be read (bot protection, timeout, error)
  | "not_permitted" // DealAgent isn't allowed to read this site yet
  | "no_listing" // the store's own search / product URL returned a real not-found
  | "not_located" // couldn't find it via web search or a readable store search; not proof it's absent
  | "not_sold" // doesn't sell this product type (agent's judgment)
  | "no_price" // attempted, no price found
  | "not_attempted";

export interface CheckedEntry {
  site: string;
  domain: string | null;
  role: "manufacturer" | "checklist" | "other";
  status: CheckedStatus;
  price: number | null;
  currency: string | null;
  url: string | null;
  label: PriceLabel | null;
  /** What was tried and what happened, from the extension's own records. */
  detail: string;
  /** A targeted search or a page read for this site was recorded (or it's the viewed page). */
  attempted: boolean;
}

export interface ProductCheckResult {
  kind: "product_check";
  verdict: Verdict;
  /** Set when the evidence check changed or hedged the agent's verdict. */
  verdictNote: string | null;
  reasoning: string;
  offers: Offer[];
  warnings: string[];
  manufacturer: { name: string; domain: string | null } | null;
  checked: CheckedEntry[];
  /** Same model in other colors, from sellers' own pages. Never confirms a verdict unless colorFlexible. */
  otherColors: OtherColorOffer[];
  colorFlexible: boolean;
  /** Deterministic line about this extension's recorded price history. */
  historyNote: string;
  thorough: boolean;
}

export interface ResearchPick {
  rank: number;
  name: string;
  why: string;
  offers: Offer[];
}

export interface ResearchResult {
  kind: "research";
  summary: string;
  picks: ResearchPick[];
  caveats: string[];
  sources: { title: string; url: string }[];
}

export type AgentResult = ProductCheckResult | ResearchResult;

export interface RunUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  /** Searches billed by the API. */
  webSearches: number;
  /** Page reads attempted via fetch_page or web_fetch, and how many failed. */
  pageReadsAttempted: number;
  pageReadsFailed: number;
  costUsd: number;
}

export type TraceEvent =
  | { type: "status"; text: string; at: number }
  | { type: "tool"; tool: string; text: string; at: number }
  | { type: "error"; text: string; at: number };

export interface Preferences {
  preferredRetailers: string[];
  avoidedRetailers: string[];
  avoidMarketplaceSellers: boolean;
  likedBrands: string[];
  dislikedBrands: string[];
  /** Free-form budget habits, e.g. "usually spends under $200 on headphones". */
  budgetNotes: string[];
  /** Other stated preferences the agent recorded. */
  otherNotes: string[];
}

export interface PriceObservation {
  at: number;
  price: number;
  currency: string | null;
  label: PriceLabel;
  sourceUrl: string;
}

export interface TrackedItem {
  id: string;
  url: string;
  title: string;
  targetPrice: number;
  currency: string | null;
  createdAt: number;
  lastCheckedAt: number | null;
  lastError: string | null;
  lowestSeen: number | null;
}
