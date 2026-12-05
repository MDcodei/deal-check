// The DealAgent loop: a manual tool-use loop over the Messages API with
// Anthropic's server-side web search / web fetch plus our client tools.
//
// - Up to MAX_TOOL_ROUNDS rounds of tool use, then the model must submit.
// - Streams each request so trace events appear live.
// - Cost is recorded after every request (so a failed run still counts
//   toward the monthly cap), and the cap is checked before every request.
// - The final answer arrives as a strict-schema submit_* tool call, which is
//   validated and evidence-checked before it's returned.

import Anthropic from "@anthropic-ai/sdk";
import type { AgentResult, ExtractedProduct, RunUsage, TraceEvent } from "../../shared/types";
import { MODEL, costOf } from "../../shared/pricing";
import { buildSystemPrompt } from "./systemPrompt";
import {
  type AgentMode,
  type PreferenceChange,
  type ToolDeps,
  FetchPageError,
  SUBMIT_TOOL_NAMES,
  toolsFor,
} from "./tools";
import { type Evidence, ValidationError, finalizeResult, urlKey } from "./validate";

export const MAX_TOOL_ROUNDS = 8;

type Msg = Anthropic.Beta.BetaMessageParam;
type Block = Anthropic.Beta.BetaContentBlock;
type ToolResult = Anthropic.Beta.BetaToolResultBlockParam;

export interface RunInput {
  mode: AgentMode;
  /** Research goal, or an optional note for a product check. */
  userText: string;
  /** Product data extracted from the page being viewed (product_check only). */
  page?: ExtractedProduct | null;
}

export interface LoopDeps {
  apiKey: string;
  tools: ToolDeps;
  onTrace: (e: TraceEvent) => void;
  /** Throw AgentError("budget") if the monthly cap has been reached. */
  checkBudget: () => Promise<void>;
  recordCost: (usd: number) => Promise<void>;
  signal?: AbortSignal;
}

export interface RunOutput {
  result: AgentResult;
  usage: RunUsage;
}

export type AgentErrorCode =
  | "auth"
  | "rate_limit"
  | "overloaded"
  | "budget"
  | "api"
  | "network"
  | "refusal"
  | "no_result"
  | "aborted";

export class AgentError extends Error {
  usage?: RunUsage;
  constructor(
    message: string,
    readonly code: AgentErrorCode,
  ) {
    super(message);
  }
}

function emptyUsage(): RunUsage {
  return {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    webSearches: 0,
    pageReadsAttempted: 0,
    pageReadsFailed: 0,
    costUsd: 0,
  };
}

function hostOf(u: unknown): string {
  try {
    return new URL(String(u)).hostname.replace(/^www\./, "");
  } catch {
    return String(u);
  }
}

function mapError(e: unknown): AgentError {
  if (e instanceof AgentError) return e;
  if (e instanceof Anthropic.APIUserAbortError) return new AgentError("Stopped.", "aborted");
  if (e instanceof Anthropic.APIConnectionTimeoutError)
    return new AgentError("The request to Anthropic timed out. Try again.", "network");
  if (e instanceof Anthropic.APIConnectionError)
    return new AgentError("Couldn't reach the Anthropic API. Check your connection.", "network");
  if (e instanceof Anthropic.AuthenticationError)
    return new AgentError("Your Anthropic API key was rejected. Check it in Settings.", "auth");
  if (e instanceof Anthropic.PermissionDeniedError)
    return new AgentError("Your API key doesn't have permission for this request.", "auth");
  if (e instanceof Anthropic.RateLimitError)
    return new AgentError("Rate limited by the Anthropic API. Wait a minute and try again.", "rate_limit");
  if (e instanceof Anthropic.APIError) {
    if (e.status === 529) return new AgentError("Anthropic's API is overloaded right now. Try again shortly.", "overloaded");
    return new AgentError(`Anthropic API error (${e.status ?? "unknown"}): ${e.message}`, "api");
  }
  return new AgentError(`Unexpected error: ${(e as Error)?.message ?? String(e)}`, "api");
}

function firstUserMessage(input: RunInput): string {
  if (input.mode === "research") return input.userText;
  const p = input.page;
  const pageData = p
    ? JSON.stringify(
        {
          url: p.url,
          canonicalUrl: p.canonicalUrl,
          title: p.title,
          price: p.price,
          currency: p.currency,
          priceSource: p.priceSource,
          seller: p.seller,
          availability: p.availability,
          condition: p.condition,
          displayedWasPrice: p.wasPrice,
          brand: p.brand,
          sku: p.sku,
          gtin: p.gtin,
          mpn: p.mpn,
          extractionNotes: p.notes,
        },
        null,
        2,
      )
    : "null";
  return [
    "I'm viewing a product page. This data was extracted from the page itself:",
    "```json",
    pageData,
    "```",
    p?.price == null ? "No price could be extracted from the page; don't invent one." : "",
    p?.brand ? `Also check ${p.brand}'s own online store for a confirmed price if it sells this item directly.` : "",
    "Is this a good deal? Find the same item at other retailers.",
    input.userText ? `My note: ${input.userText}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export async function runAgent(input: RunInput, deps: LoopDeps): Promise<RunOutput> {
  const usage = emptyUsage();
  const trace = (text: string, tool?: string) =>
    deps.onTrace(tool ? { type: "tool", tool, text, at: Date.now() } : { type: "status", text, at: Date.now() });

  try {
    return await run(input, deps, usage, trace);
  } catch (e) {
    const err = mapError(e);
    err.usage = usage;
    deps.onTrace({ type: "error", text: err.message, at: Date.now() });
    throw err;
  }
}

async function run(
  input: RunInput,
  deps: LoopDeps,
  usage: RunUsage,
  trace: (text: string, tool?: string) => void,
): Promise<RunOutput> {
  const client = new Anthropic({
    apiKey: deps.apiKey,
    // Personal-use extension: the key lives in the user's own browser storage.
    dangerouslyAllowBrowser: true,
    maxRetries: 2,
    timeout: 5 * 60 * 1000,
  });

  const prefs = await deps.tools.getPreferences();
  const system = buildSystemPrompt(input.mode, prefs);
  const tools = toolsFor(input.mode);
  const submitName = input.mode === "product_check" ? "submit_product_check" : "submit_research";

  const evidence: Evidence = { page: input.page ?? null, fetchedUrls: new Set(), searchUrls: new Set(), prefs };
  const messages: Msg[] = [{ role: "user", content: firstUserMessage(input) }];
  let containerId: string | undefined;
  let toolRounds = 0;
  let requests = 0;
  let nudged = false;
  const maxRequests = MAX_TOOL_ROUNDS + 3; // tool rounds + pause_turn slack + final submit

  trace(input.mode === "research" ? "Planning research…" : "Checking this product…");

  while (true) {
    if (deps.signal?.aborted) throw new AgentError("Stopped.", "aborted");
    if (++requests > maxRequests) throw new AgentError("The agent didn't finish within its step limit.", "no_result");
    await deps.checkBudget();

    const stream = client.beta.messages.stream(
      {
        model: MODEL,
        max_tokens: 16000,
        system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
        tools,
        messages,
        output_config: { effort: "medium" },
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        ...(containerId ? { container: containerId } : {}),
      },
      { signal: deps.signal },
    );
    stream.on("contentBlock", (b) => traceBlock(b, trace));

    const msg = await stream.finalMessage();

    // Usage & cost (record immediately so the cap stays accurate).
    const u = msg.usage;
    const cost = costOf(u);
    usage.inputTokens += u.input_tokens ?? 0;
    usage.outputTokens += u.output_tokens ?? 0;
    usage.cacheReadTokens += u.cache_read_input_tokens ?? 0;
    usage.cacheWriteTokens += u.cache_creation_input_tokens ?? 0;
    usage.webSearches += u.server_tool_use?.web_search_requests ?? 0;
    usage.costUsd += cost;
    await deps.recordCost(cost);

    collectEvidence(msg.content, evidence, usage);
    if (msg.container?.id) containerId = msg.container.id;
    messages.push({ role: "assistant", content: msg.content as Anthropic.Beta.BetaContentBlockParam[] });

    if (msg.stop_reason === "refusal") {
      throw new AgentError("Claude declined to complete this request.", "refusal");
    }
    if (msg.stop_reason === "pause_turn") {
      // Server-side tools hit their per-turn limit; resend to let it resume.
      continue;
    }

    const toolUses = msg.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");

    if (toolUses.length === 0) {
      if (nudged) throw new AgentError("The agent ended without submitting a result.", "no_result");
      nudged = true;
      messages.push({ role: "user", content: `Please call ${submitName} now with your final answer.` });
      continue;
    }

    const truncated = msg.stop_reason === "max_tokens";
    const lastRound = toolRounds >= MAX_TOOL_ROUNDS;
    const results: ToolResult[] = [];
    let validationFailed = false;

    // Submission first: if valid, we're done (other tool calls are moot).
    const submit = toolUses.find((t) => SUBMIT_TOOL_NAMES.has(t.name));
    if (submit && !truncated) {
      trace("Checking the results…");
      try {
        const result = finalizeResult(submit.name, submit.input, evidence);
        trace("Done.");
        return { result, usage };
      } catch (e) {
        if (!(e instanceof ValidationError)) throw e;
        validationFailed = true;
        trace("Result didn't pass validation; asking the agent to fix it.");
        results.push({ type: "tool_result", tool_use_id: submit.id, is_error: true, content: e.message });
      }
    }

    const others = toolUses.filter((t) => t !== submit || truncated);
    if (others.length) toolRounds++;
    const executed = await Promise.all(
      others.map(async (t): Promise<ToolResult> => {
        if (truncated) return errorResult(t.id, "Your output was cut off (max_tokens). Please retry more concisely.");
        if (lastRound) return errorResult(t.id, `Tool limit reached. Call ${submitName} now with what you have.`);
        return executeClientTool(t, deps, evidence, trace, usage);
      }),
    );
    results.push(...executed);

    const content: Anthropic.Beta.BetaContentBlockParam[] = [...results];
    const remaining = MAX_TOOL_ROUNDS - toolRounds;
    if (remaining <= 1 || validationFailed) {
      content.push({
        type: "text",
        text:
          remaining <= 0
            ? `No tool rounds left. Call ${submitName} now with what you have, noting any gaps.`
            : `${remaining} tool round left. Wrap up and call ${submitName}.`,
      });
    }
    messages.push({ role: "user", content });
  }
}

function errorResult(id: string, message: string): ToolResult {
  return { type: "tool_result", tool_use_id: id, is_error: true, content: message };
}

async function executeClientTool(
  t: Anthropic.Beta.BetaToolUseBlock,
  deps: LoopDeps,
  ev: Evidence,
  trace: (text: string, tool?: string) => void,
  usage: RunUsage,
): Promise<ToolResult> {
  const input = (t.input ?? {}) as Record<string, unknown>;
  const ok = (data: unknown): ToolResult => ({ type: "tool_result", tool_use_id: t.id, content: JSON.stringify(data) });
  try {
    switch (t.name) {
      case "fetch_page": {
        const url = String(input.url ?? "");
        if (!/^https?:\/\//i.test(url)) return errorResult(t.id, "url must be an absolute http(s) URL");
        trace(`Reading ${hostOf(url)}…`, "fetch_page");
        usage.pageReadsAttempted++;
        let d;
        try {
          d = await deps.tools.fetchPage(url);
        } catch (e) {
          usage.pageReadsFailed++;
          throw e;
        }
        const key = urlKey(d.url);
        if (key) ev.fetchedUrls.add(key);
        const reqKey = urlKey(url);
        if (reqKey) ev.fetchedUrls.add(reqKey);
        const p = d.product;
        trace(p.price != null ? `Read ${hostOf(url)}: found ${p.currency ?? ""} ${p.price}` : `Read ${hostOf(url)}: no price found`, "fetch_page");
        return ok({
          url: d.url,
          product: {
            title: p.title,
            price: p.price,
            currency: p.currency,
            priceSource: p.priceSource,
            seller: p.seller,
            availability: p.availability,
            condition: p.condition,
            displayedWasPrice: p.wasPrice,
            brand: p.brand,
            sku: p.sku,
            gtin: p.gtin,
            notes: p.notes,
          },
          pageText: d.text,
          pageTextTruncated: d.truncated,
        });
      }
      case "get_price_history": {
        trace("Checking recorded price history…", "get_price_history");
        const obs = await deps.tools.getPriceHistory(String(input.url ?? ""));
        return ok(
          obs.length
            ? { observations: obs.map((o) => ({ ...o, at: new Date(o.at).toISOString() })) }
            : { observations: [], message: "This extension has not recorded any prices for this URL." },
        );
      }
      case "get_preferences": {
        trace("Loading your preferences…", "get_preferences");
        return ok(await deps.tools.getPreferences());
      }
      case "update_preferences": {
        const change = input as unknown as PreferenceChange;
        trace(`Saving preference: ${change.action} ${change.field} "${change.value}"`, "update_preferences");
        const updated = await deps.tools.updatePreferences(change);
        ev.prefs = updated;
        return ok({ saved: true, preferences: updated });
      }
      default:
        return errorResult(t.id, `Unknown tool ${t.name}`);
    }
  } catch (e) {
    if (e instanceof FetchPageError) {
      const url = String(input.url ?? "");
      trace(`Couldn't read ${hostOf(url)} directly (${e.kind}); falling back`, "fetch_page");
      return errorResult(
        t.id,
        `fetch_page failed (${e.kind}): ${e.message}. ` +
          `Fall back now: call web_fetch on this exact URL: ${url} ` +
          `If that also fails, look for a confirmed price elsewhere (e.g. the manufacturer's own store) ` +
          `and label any price you only saw in search results as "from search snippet".`,
      );
    }
    return errorResult(t.id, `Tool failed: ${(e as Error).message}`);
  }
}

function collectEvidence(content: Block[], ev: Evidence, usage: RunUsage) {
  for (const b of content) {
    if (b.type === "server_tool_use" && b.name === "web_fetch") usage.pageReadsAttempted++;
    if (b.type === "web_fetch_tool_result" && b.content.type !== "web_fetch_result") usage.pageReadsFailed++;
    if (b.type === "web_search_tool_result" && Array.isArray(b.content)) {
      for (const r of b.content) {
        const k = urlKey(r.url);
        if (k) ev.searchUrls.add(k);
      }
    } else if (b.type === "web_fetch_tool_result" && b.content.type === "web_fetch_result") {
      const k = urlKey(b.content.url);
      if (k) ev.fetchedUrls.add(k);
    }
  }
}

function traceBlock(b: Block, trace: (text: string, tool?: string) => void) {
  switch (b.type) {
    case "server_tool_use":
      if (b.name === "web_search") trace(`Searching "${String((b.input as { query?: string }).query ?? "")}"…`, "web_search");
      else if (b.name === "web_fetch") trace(`Reading ${hostOf((b.input as { url?: string }).url)}…`, "web_fetch");
      break;
    case "web_search_tool_result":
      if (Array.isArray(b.content)) trace(`Found ${b.content.length} results`, "web_search");
      else trace(`Search failed (${b.content.error_code})`, "web_search");
      break;
    case "web_fetch_tool_result":
      if (b.content.type === "web_fetch_result") trace(`Read ${hostOf(b.content.url)}`, "web_fetch");
      else trace(`Couldn't read page (${b.content.error_code})`, "web_fetch");
      break;
  }
}
