// Message protocol between the side panel and the service worker.
// Agent runs use a long-lived port ("agent") so trace events can stream and
// closing the panel cancels the run.

import type { AgentResult, ExtractedProduct, RunUsage, TraceEvent } from "./types";
import type { PageDigest } from "./pageDigest";
import type { ActivityEntry, CartOutcome, ShopTurn } from "./shop/types";

export const AGENT_PORT = "agent";

export type PanelToWorker =
  | { type: "RUN"; mode: "product_check" | "research"; userText: string; page: ExtractedProduct | null; thorough?: boolean; colorFlexible?: boolean }
  | { type: "CANCEL" }
  | { type: "PING" };

export type WorkerToPanel =
  | { type: "TRACE"; event: TraceEvent }
  | { type: "RESULT"; result: AgentResult; usage: RunUsage }
  | { type: "ERROR"; code: string; message: string; usage?: RunUsage };

export type ExtractResponse =
  | { ok: true; product: ExtractedProduct; tabUrl: string }
  | { ok: false; reason: "no_tab" | "unsupported_page" | "not_enabled" | "error"; message: string; tabUrl?: string };

/** Service worker → offscreen document. */
export interface DigestRequest {
  target: "offscreen";
  type: "DIGEST_HTML";
  html: string;
  url: string;
}
export type DigestResponse = { ok: true; digest: PageDigest } | { ok: false; error: string };

// --- Shopping agent (port "shop") ---------------------------------------------

export const SHOP_PORT = "shop";

export type PanelToShop =
  | { type: "SHOP_RUN"; goal: string; history: ShopTurn[] }
  | { type: "DECIDE"; id: string; approve: boolean }
  | { type: "CANCEL" }
  | { type: "PING" };

export type ShopToPanel =
  | { type: "ACTIVITY"; entry: ActivityEntry }
  | { type: "TEXT"; text: string; at: number }
  | { type: "APPROVAL"; entry: ActivityEntry }
  | { type: "DONE"; status: string; summary: string; cartUrl: string | null; usage: RunUsage; cart: CartOutcome[] }
  | { type: "ERROR"; code: string; message: string; usage?: RunUsage };
