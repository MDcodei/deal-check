// Tool definitions exposed to Claude, and the dependency interface the loop
// uses to execute the client-side ones. The service worker and the Node test
// script each provide their own ToolDeps implementation.

import type Anthropic from "@anthropic-ai/sdk";
import type { PageDigest } from "../../shared/pageDigest";
import type { PriceObservation, Preferences } from "../../shared/types";

type Tool = Anthropic.Beta.BetaToolUnion;

export type AgentMode = "product_check" | "research";

export interface ToolDeps {
  /** Fetch and digest a retailer page. Throws FetchPageError on failure. */
  fetchPage(url: string): Promise<PageDigest>;
  getPriceHistory(url: string): Promise<PriceObservation[]>;
  getPreferences(): Promise<Preferences>;
  updatePreferences(change: PreferenceChange): Promise<Preferences>;
}

export class FetchPageError extends Error {
  constructor(
    message: string,
    readonly kind: "not_permitted" | "blocked" | "refused" | "timeout" | "http" | "network" | "not_html",
  ) {
    super(message);
  }
}

export type PreferenceField =
  | "preferredRetailers"
  | "avoidedRetailers"
  | "likedBrands"
  | "dislikedBrands"
  | "budgetNotes"
  | "otherNotes"
  | "avoidMarketplaceSellers";

export interface PreferenceChange {
  field: PreferenceField;
  action: "add" | "remove" | "set";
  value: string;
}

// --- Schemas shared by the submit tools -----------------------------------

const nullable = (t: "string" | "number") => ({ anyOf: [{ type: t }, { type: "null" }] });

const OFFER_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["retailer", "price", "currency", "shipping", "url", "label", "seller", "condition", "note"],
  properties: {
    retailer: { type: "string", description: "Retailer name, e.g. 'Best Buy'." },
    price: { ...nullable("number"), description: "Item price as seen in the source. null if not found." },
    currency: { ...nullable("string"), description: "ISO currency code, e.g. USD." },
    shipping: {
      ...nullable("number"),
      description: "Shipping cost explicitly stated by the source (0 if stated free). null if not stated.",
    },
    url: { type: "string", description: "Exact URL the price came from." },
    label: {
      type: "string",
      enum: ["verified on page", "fetched from retailer page", "from third-party tracker", "from search snippet"],
    },
    seller: { ...nullable("string"), description: "Seller name if stated (e.g. third-party marketplace seller)." },
    condition: { ...nullable("string"), description: "new / used / refurbished / open-box, if stated." },
    note: { ...nullable("string"), description: "Short caveat, e.g. 'bundle', 'different color'." },
  },
} as const;

export const SUBMIT_PRODUCT_CHECK: Tool = {
  name: "submit_product_check",
  description:
    "Submit the final verdict for the product the user is viewing. Call exactly once, when research is done.",
  strict: true,
  input_schema: {
    type: "object",
    additionalProperties: false,
    required: ["verdict", "reasoning", "offers", "warnings", "manufacturer", "coverage"],
    properties: {
      verdict: { type: "string", enum: ["Good deal", "Wait", "Better elsewhere", "Not enough data"] },
      reasoning: { type: "string", description: "2-3 sentences explaining the verdict." },
      offers: { type: "array", items: OFFER_SCHEMA, description: "Alternative offers for the same item." },
      warnings: { type: "array", items: { type: "string" } },
      manufacturer: {
        type: "object",
        additionalProperties: false,
        required: ["name", "domain"],
        properties: {
          name: { type: "string", description: "Brand / manufacturer, e.g. 'Sony'." },
          domain: { ...nullable("string"), description: "Domain of its official US store, e.g. 'electronics.sony.com'." },
        },
      },
      coverage: {
        type: "array",
        description: "One entry per checklist site (manufacturer first, then the retailers in order).",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["site", "domain", "outcome", "price", "currency", "url", "note"],
          properties: {
            site: { type: "string" },
            domain: nullable("string"),
            outcome: {
              type: "string",
              enum: ["price_found", "blocked", "no_listing", "not_sold", "no_price", "not_attempted"],
            },
            price: nullable("number"),
            currency: nullable("string"),
            url: { ...nullable("string"), description: "Page the price or outcome came from." },
            note: { type: "string", description: "What you tried and what happened, briefly." },
          },
        },
      },
    },
  },
};

export const SUBMIT_RESEARCH: Tool = {
  name: "submit_research",
  description: "Submit the final ranked recommendation for a research question. Call exactly once.",
  strict: true,
  input_schema: {
    type: "object",
    additionalProperties: false,
    required: ["summary", "picks", "caveats", "sources"],
    properties: {
      summary: { type: "string", description: "2-4 sentence answer to the user's goal." },
      picks: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["rank", "name", "why", "offers"],
          properties: {
            rank: { type: "integer" },
            name: { type: "string" },
            why: { type: "string" },
            offers: { type: "array", items: OFFER_SCHEMA },
          },
        },
      },
      caveats: { type: "array", items: { type: "string" } },
      sources: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["title", "url"],
          properties: { title: { type: "string" }, url: { type: "string" } },
        },
      },
    },
  },
};

// --- Client tools ---------------------------------------------------------

export const FETCH_PAGE: Tool = {
  name: "fetch_page",
  description:
    "Fetch a retailer product page directly from the user's browser and return structured product data " +
    "(title, price, currency, seller, availability, condition, was-price, from JSON-LD/meta/DOM) plus " +
    "cleaned page text. Only works for retailers the user has enabled; otherwise returns not_permitted — " +
    "use web_fetch for those. Bot-blocked pages return an error rather than content.",
  strict: true,
  input_schema: {
    type: "object",
    additionalProperties: false,
    required: ["url"],
    properties: { url: { type: "string", description: "Absolute https URL of a product page." } },
  },
};

export const GET_PRICE_HISTORY: Tool = {
  name: "get_price_history",
  description:
    "Return price observations this extension has actually recorded for a product URL (from price " +
    "tracking). Empty if nothing has been recorded. Never infer history that isn't returned here.",
  strict: true,
  input_schema: {
    type: "object",
    additionalProperties: false,
    required: ["url"],
    properties: { url: { type: "string" } },
  },
};

export const GET_PREFERENCES: Tool = {
  name: "get_preferences",
  description: "Return the user's stored shopping preferences.",
  strict: true,
  input_schema: { type: "object", additionalProperties: false, required: [], properties: {} },
};

export const UPDATE_PREFERENCES: Tool = {
  name: "update_preferences",
  description:
    "Persist a preference the user has explicitly stated (e.g. 'never show me Temu' → add 'Temu' to " +
    "avoidedRetailers). Only call when the user states a preference; never infer one. " +
    "For avoidMarketplaceSellers use action 'set' with value 'true' or 'false'.",
  strict: true,
  input_schema: {
    type: "object",
    additionalProperties: false,
    required: ["field", "action", "value"],
    properties: {
      field: {
        type: "string",
        enum: [
          "preferredRetailers",
          "avoidedRetailers",
          "likedBrands",
          "dislikedBrands",
          "budgetNotes",
          "otherNotes",
          "avoidMarketplaceSellers",
        ],
      },
      action: { type: "string", enum: ["add", "remove", "set"] },
      value: { type: "string" },
    },
  },
};

// --- Server tools (run on Anthropic's side) --------------------------------

export interface ModeLimits {
  toolRounds: number;
  searches: number;
  fetches: number;
}

export function limitsFor(mode: AgentMode, thorough: boolean): ModeLimits {
  if (mode === "research") return { toolRounds: 8, searches: 10, fetches: 10 };
  return thorough ? { toolRounds: 14, searches: 26, fetches: 24 } : { toolRounds: 8, searches: 14, fetches: 14 };
}

export function serverTools(limits: ModeLimits): Tool[] {
  return [
    {
      type: "web_search_20260318",
      name: "web_search",
      max_uses: limits.searches,
      user_location: { type: "approximate", country: "US" },
    },
    {
      type: "web_fetch_20260318",
      name: "web_fetch",
      max_uses: limits.fetches,
      // Prices change quickly; always fetch a fresh copy.
      use_cache: false,
      max_content_tokens: 10000,
    },
  ];
}

export function toolsFor(mode: AgentMode, limits: ModeLimits): Tool[] {
  return [
    ...serverTools(limits),
    FETCH_PAGE,
    GET_PRICE_HISTORY,
    GET_PREFERENCES,
    UPDATE_PREFERENCES,
    mode === "product_check" ? SUBMIT_PRODUCT_CHECK : SUBMIT_RESEARCH,
  ];
}

export const SUBMIT_TOOL_NAMES = new Set(["submit_product_check", "submit_research"]);
