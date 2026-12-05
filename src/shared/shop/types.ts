// Shopping-agent types shared by the service worker, content script and panel.

export type RetailerId = "bestbuy" | "walmart" | "target" | "sony" | "amazon";

export interface ElementRef {
  ref: string;
  role: string;
  name: string;
  /** Current value / selected option, for inputs and selects. */
  value?: string;
  options?: string[];
  state?: string;
  href?: string;
  /** Present when the hard-stop policy forbids acting on this element. */
  blocked?: string;
}

export interface PageSnapshot {
  url: string;
  title: string;
  text: string;
  elements: ElementRef[];
  /** Why this page is read-only for DealAgent (checkout, sign-in…), if it is. */
  restricted: string | null;
  signInWall: boolean;
  botCheck: string | null;
  /** Sentences removed by the prompt-injection guard. */
  injectionFlags: string[];
  truncated: boolean;
}

export type ShopAction =
  | { kind: "snapshot"; focus?: string }
  | { kind: "click"; ref: string; name: string }
  | { kind: "select"; ref: string; name: string; option: string }
  | { kind: "type"; ref: string; name: string; text: string; submit: boolean }
  | { kind: "wait_for"; text: string; timeoutMs: number }
  | { kind: "cart_prepare"; variant: string | null; quantity: number }
  | { kind: "cart_click_add" }
  | { kind: "cart_confirm"; timeoutMs: number }
  | { kind: "cart_read"; titleHint: string }
  | { kind: "ping" };

export type ActionResponse =
  | { ok: true; snapshot?: PageSnapshot; note?: string; data?: unknown }
  | { ok: false; error: string; code: "blocked" | "not_found" | "stale" | "failed" | "timeout" | "signin" };

export interface ShopActionMessage {
  type: "SHOP_ACTION";
  action: ShopAction;
}

export interface ShopTurn {
  role: "user" | "agent";
  text: string;
}

// --- Activity log ------------------------------------------------------------------

export type ActionStatus = "planned" | "awaiting_approval" | "approved" | "denied" | "running" | "done" | "blocked" | "failed";

export interface ActivityEntry {
  id: string;
  at: number;
  tool: string;
  /** Human-readable description of the action, e.g. 'Click "Add to cart" on target.com'. */
  summary: string;
  url?: string;
  write: boolean;
  status: ActionStatus;
  /** Outcome or reason (denials, hard-stop reasons, errors). */
  detail?: string;
  autoApproved?: boolean;
}

// --- Cart intents ------------------------------------------------------------------

export interface CartExpectation {
  title: string;
  variant: string | null;
  price: number | null;
  seller: string | null;
}

export interface CartIntent {
  id: string;
  retailer: RetailerId;
  productUrl: string;
  quantity: number;
  expected: CartExpectation;
  createdAt: number;
  expiresAt: number;
  status: "waiting_signin" | "resuming";
  /** What the user needs to do: sign in / choose guest, or complete a verification check. */
  reason: "signin" | "challenge";
  tabId: number | null;
  /** Ignore page loads in this tab until then (our own navigation while retrying). */
  quietUntil?: number;
  attempts: number;
  /** The approval that authorized this add (kept so a resume doesn't re-ask). */
  approvedAt: number;
}

export interface CartLine {
  title: string;
  price: number | null;
  quantity: number | null;
  seller: string | null;
  variant: string | null;
}

export interface CartDiff {
  field: "title" | "variant" | "price" | "seller" | "quantity" | "stock";
  expected: string;
  found: string;
}

/** What the adapter read on the product page before adding. */
export interface ProductCheck {
  title: string | null;
  price: number | null;
  seller: string | null;
  variant: string | null;
  /** Can this be added for delivery/shipping right now? */
  stock: "in stock" | "out of stock" | "pickup only" | "unknown";
  stockText: string | null;
  /** "switching" means a variant swatch was clicked and the page is changing. */
  variantAction: "ok" | "switching" | "not_found" | "not_needed";
  quantityAction: "ok" | "not_found" | "not_needed";
  addButton: string | null;
  blocker: "signin" | "challenge" | null;
  notes: string[];
}

export interface ConfirmResult {
  state: "added" | "signin" | "challenge" | "error" | "unknown";
  text: string;
}

export interface CartRead {
  lines: CartLine[];
  method: "adapter" | "generic";
  blocker: "signin" | "challenge" | null;
}

export interface CartOutcome {
  /** "unverified": the site confirmed the add but DealAgent couldn't read the cart to check it. */
  status: "added" | "unverified" | "mismatch" | "failed" | "waiting_signin";
  retailer: RetailerId;
  retailerName: string;
  productUrl: string;
  cartUrl: string;
  message: string;
  diffs: CartDiff[];
  line: CartLine | null;
  verified: boolean;
  at: number;
}

// --- Shop settings -------------------------------------------------------------------

export interface ShopSettings {
  /** Chat shopping agent on/off. */
  enabled: boolean;
  /** Clicking / selecting / typing in pages (off = read-only research). */
  browserActions: boolean;
  /** add_to_cart through retailer adapters. */
  addToCart: boolean;
  /** Skip the approval prompt for add_to_cart within the limit and retailer list. */
  autoApproveCart: boolean;
  /** Merchandise limit per task for auto-approved adds (USD). */
  autoApproveLimitUsd: number;
  autoApproveRetailers: RetailerId[];
  /** Amazon actions are off by default: Amazon may block or challenge automation. */
  amazonEnabled: boolean;
  /** Max tool calls per task. */
  maxSteps: number;
  /** Max API spend per task (USD). */
  taskCapUsd: number;
}

export const DEFAULT_SHOP_SETTINGS: ShopSettings = {
  enabled: true,
  browserActions: true,
  addToCart: true,
  autoApproveCart: false,
  autoApproveLimitUsd: 300,
  autoApproveRetailers: [],
  amazonEnabled: false,
  maxSteps: 30,
  taskCapUsd: 0.75,
};
