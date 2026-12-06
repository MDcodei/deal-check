// The shopping agent loop. Same streaming/cost/cap discipline as the product
// check, plus: browser tools, an activity log of every planned action, user
// approvals for write actions, hard-stop checks before anything reaches the
// page, a step limit and a per-task spending cap.

import Anthropic from "@anthropic-ai/sdk";
import type { RunUsage } from "../../shared/types";
import type { PageDigest } from "../../shared/pageDigest";
import { MODEL, costOf, formatUsd } from "../../shared/pricing";
import { guardPageText, restrictedUrl, wrapUntrusted } from "../../shared/shop/policy";
import { retailerForUrl } from "../../shared/shop/retailers";
import type { ActivityEntry, CartExpectation, CartOutcome, PageSnapshot, ShopSettings, ShopTurn } from "../../shared/shop/types";
import { AgentError, emptyUsage, mapError } from "../agent/loop";
import { BrowserError, act, brief, openTab, settleAfterAction, snapshotTab } from "./browser";
import { shopSystemPrompt, shopTools } from "./tools";

type Msg = Anthropic.Beta.BetaMessageParam;
type ToolUse = Anthropic.Beta.BetaToolUseBlock;
type ToolResult = Anthropic.Beta.BetaToolResultBlockParam;

export interface AddToCartRequest {
  tabId: number | null;
  productUrl: string;
  quantity: number;
  expected: CartExpectation;
  approvedAt: number;
}

export interface ShopDeps {
  apiKey: string;
  settings: ShopSettings;
  /** Insert or update an activity entry (by id). */
  onActivity: (e: ActivityEntry) => void;
  onText: (text: string) => void;
  /** Resolves true if the user approves the action described by the entry. */
  requestApproval: (e: ActivityEntry) => Promise<boolean>;
  checkBudget: () => Promise<void>;
  recordCost: (usd: number) => Promise<void>;
  fetchPage: (url: string) => Promise<PageDigest>;
  addToCart: (req: AddToCartRequest, onStep: (text: string) => void) => Promise<CartOutcome>;
  /** The tab the user was looking at when they started the task. */
  activeTab: { id: number; url: string } | null;
  signal: AbortSignal;
}

export interface ShopOutput {
  status: string;
  summary: string;
  cartUrl: string | null;
  usage: RunUsage;
  cart: CartOutcome[];
}

const host = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, "");
  } catch {
    return u;
  }
};

function formatSnapshot(tabId: number, s: PageSnapshot): string {
  const lines: string[] = [`tab_id: ${tabId}`, `URL: ${s.url}`, `Title: ${s.title}`];
  if (s.botCheck) lines.push(`BOT CHECK: the site is showing "${s.botCheck}". Don't try to get around it; tell the user.`);
  if (s.restricted) lines.push(`READ-ONLY: this is a ${s.restricted}. DealAgent can't act here; the user takes over.`);
  if (s.signInWall) lines.push("SIGN-IN WALL: the page asks the user to sign in or continue as guest. The user does that themselves.");
  if (s.injectionFlags.length) lines.push(`NOTE: ${s.injectionFlags.length} sentence(s) addressed to AI agents were removed from this page.`);
  const els = s.elements.map((e) => {
    const nm = guardPageText(e.name).text;
    let l = `${e.ref} ${e.role} "${nm}"`;
    if (e.value) l += ` value="${e.value}"`;
    if (e.options) l += ` options=[${e.options.join(" | ")}]`;
    if (e.state) l += ` [${e.state}]`;
    if (e.href) l += ` -> ${e.href}`;
    if (e.blocked) l += "  (OFF-LIMITS)";
    return l;
  });
  const body = `Interactive elements${s.truncated ? " (truncated)" : ""}:\n${els.join("\n")}\n\nPage text:\n${s.text}`;
  return `${lines.join("\n")}\n${wrapUntrusted(s.url, body)}`;
}

function formatDigest(d: PageDigest): string {
  const p = d.product;
  const facts = {
    title: p.title,
    price: p.price,
    currency: p.currency,
    seller: p.seller,
    availability: p.availability,
    condition: p.condition,
    variants: d.variantData.slice(0, 12).map((v) => ({ label: v.label, price: v.price, stock: v.stock, delivery: v.delivery, url: v.url })),
    variantLinks: d.variantLinks.slice(0, 12),
  };
  const g = guardPageText(d.text.slice(0, 3500));
  return `URL: ${d.url}\nProduct data read from the page: ${JSON.stringify(facts)}${g.flagged.length ? `\nNOTE: ${g.flagged.length} sentence(s) addressed to AI agents were removed.` : ""}\n${wrapUntrusted(d.url, g.text)}`;
}

const uid = () => Math.random().toString(36).slice(2, 10);

export async function runShopTask(goal: string, history: ShopTurn[], deps: ShopDeps): Promise<ShopOutput> {
  const usage = emptyUsage();
  try {
    return await run(goal, history, deps, usage);
  } catch (e) {
    const err = mapError(e);
    err.usage = usage;
    throw err;
  }
}

async function run(goal: string, history: ShopTurn[], deps: ShopDeps, usage: RunUsage): Promise<ShopOutput> {
  const s = deps.settings;
  const client = new Anthropic({ apiKey: deps.apiKey, dangerouslyAllowBrowser: true, maxRetries: 2, timeout: 5 * 60 * 1000 });
  const tools = shopTools(s);
  const system = shopSystemPrompt(s);

  const snapshots = new Map<number, PageSnapshot>();
  const allowedTabs = new Set<number>();
  if (deps.activeTab) allowedTabs.add(deps.activeTab.id);
  const cart: CartOutcome[] = [];
  let autoApprovedTotal = 0;

  const log = (e: Omit<ActivityEntry, "id" | "at">): ActivityEntry => {
    const entry: ActivityEntry = { id: uid(), at: Date.now(), ...e };
    deps.onActivity(entry);
    return entry;
  };
  const update = (e: ActivityEntry, patch: Partial<ActivityEntry>) => {
    Object.assign(e, patch);
    deps.onActivity({ ...e });
  };

  const prior = history.length
    ? `Earlier in this chat:\n${history.map((t) => `${t.role === "user" ? "User" : "DealAgent"}: ${t.text}`).join("\n")}\n\n`
    : "";
  const where = deps.activeTab
    ? `The user is currently viewing ${deps.activeTab.url} (tab_id ${deps.activeTab.id}; read it with read_page if relevant).`
    : "The user isn't on a web page right now.";
  const messages: Msg[] = [{ role: "user", content: [{ type: "text", text: `${prior}${where}\n\nUser's request: ${goal}` }] }];

  let steps = 0;
  let requests = 0;
  let nudged = false;
  const maxRequests = s.maxSteps + 10;
  let cachedMsg: Anthropic.Beta.BetaContentBlockParam | null = null;

  while (true) {
    if (deps.signal.aborted) throw new AgentError("Stopped.", "aborted");
    if (++requests > maxRequests) throw new AgentError("The task didn't finish within its step limit.", "no_result");
    if (usage.costUsd >= s.taskCapUsd)
      throw new AgentError(
        `This task reached its spending cap (${formatUsd(s.taskCapUsd)}). Nothing was bought; anything already added stays in the cart. Raise the per-task cap in Settings if needed.`,
        "budget",
      );
    await deps.checkBudget();

    // Move the cache breakpoint to the newest block so each turn reuses the prefix.
    if (cachedMsg) delete (cachedMsg as { cache_control?: unknown }).cache_control;
    const last = messages[messages.length - 1];
    if (Array.isArray(last.content) && last.content.length) {
      cachedMsg = last.content[last.content.length - 1] as Anthropic.Beta.BetaContentBlockParam;
      (cachedMsg as { cache_control?: unknown }).cache_control = { type: "ephemeral" };
    }

    const stream = client.beta.messages.stream(
      {
        model: MODEL,
        max_tokens: 8000,
        system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
        tools,
        messages,
        output_config: { effort: "medium" },
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
      },
      { signal: deps.signal },
    );
    stream.on("contentBlock", (b) => {
      if (b.type === "server_tool_use" && b.name === "web_search") {
        const q = (b.input as { query?: string })?.query ?? "";
        log({ tool: "web_search", summary: `Web search: "${q}"`, write: false, status: "done" });
      }
    });
    const msg = await stream.finalMessage();

    const cost = costOf(msg.usage);
    usage.inputTokens += msg.usage.input_tokens ?? 0;
    usage.outputTokens += msg.usage.output_tokens ?? 0;
    usage.cacheReadTokens += msg.usage.cache_read_input_tokens ?? 0;
    usage.cacheWriteTokens += msg.usage.cache_creation_input_tokens ?? 0;
    usage.webSearches += msg.usage.server_tool_use?.web_search_requests ?? 0;
    usage.costUsd += cost;
    await deps.recordCost(cost);

    messages.push({ role: "assistant", content: msg.content as Anthropic.Beta.BetaContentBlockParam[] });
    const text = msg.content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
      .map((b) => b.text)
      .join("\n")
      .trim();
    if (text) deps.onText(text);

    if (msg.stop_reason === "refusal") throw new AgentError("Claude declined to continue this task.", "refusal");
    if (msg.stop_reason === "pause_turn") continue;

    const uses = msg.content.filter((b): b is ToolUse => b.type === "tool_use");
    if (!uses.length) {
      if (nudged) return { status: "answered", summary: text || "Done.", cartUrl: null, usage, cart };
      nudged = true;
      messages.push({ role: "user", content: [{ type: "text", text: "Call finish now to hand back to the user." }] });
      continue;
    }

    const fin = uses.find((u) => u.name === "finish");
    if (fin) {
      const i = fin.input as { status: string; summary: string; cart_url: string | null };
      const cartUrl = i.cart_url && /^https:\/\//.test(i.cart_url) ? i.cart_url : (cart.find((c) => c.status === "added")?.cartUrl ?? null);
      return { status: i.status, summary: i.summary, cartUrl, usage, cart };
    }

    const results: ToolResult[] = [];
    // Sequential on purpose: actions in a visible browser should happen one at a time, in order.
    for (const u of uses) {
      if (deps.signal.aborted) throw new AgentError("Stopped.", "aborted");
      if (++steps > s.maxSteps) {
        results.push({ type: "tool_result", tool_use_id: u.id, is_error: true, content: `Step limit (${s.maxSteps}) reached. Call finish now.` });
        continue;
      }
      results.push(
        msg.stop_reason === "max_tokens"
          ? { type: "tool_result", tool_use_id: u.id, is_error: true, content: "Your output was cut off; retry more concisely." }
          : await execute(u),
      );
    }
    messages.push({ role: "user", content: results });
  }

  // --- tool execution ----------------------------------------------------------

  async function execute(u: ToolUse): Promise<ToolResult> {
    const ok = (content: string): ToolResult => ({ type: "tool_result", tool_use_id: u.id, content });
    const err = (content: string): ToolResult => ({ type: "tool_result", tool_use_id: u.id, is_error: true, content });
    const inp = u.input as Record<string, unknown>;
    const tab = typeof inp.tab_id === "number" ? inp.tab_id : null;

    const needTab = (): number => {
      if (tab === null) throw new BrowserError("tab_id is required.", "no_tab");
      if (!allowedTabs.has(tab)) throw new BrowserError(`Tab ${tab} isn't one this task opened or the one the user was viewing.`, "no_tab");
      return tab;
    };
    const canActOn = async (tabId: number): Promise<string | null> => {
      const t = await chrome.tabs.get(tabId).catch(() => null);
      const r = retailerForUrl(t?.url);
      if (!r) return `DealAgent only acts on ${["Best Buy", "Walmart", "Target", "Sony Electronics", "Amazon (if enabled)"].join(", ")}. On ${host(t?.url ?? "")} it can only read.`;
      if (r.id === "amazon" && !s.amazonEnabled) return "Amazon actions are turned off in Settings (Amazon may block or challenge automation).";
      const rs = restrictedUrl(t?.url);
      if (rs) return `This is a ${rs}; DealAgent doesn't act there.`;
      return null;
    };

    try {
      switch (u.name) {
        case "fetch_page": {
          const url = String(inp.url);
          const e = log({ tool: "fetch_page", summary: `Read ${host(url)} in the background`, url, write: false, status: "running" });
          try {
            const d = await deps.fetchPage(url);
            update(e, { status: "done", detail: d.product.price !== null ? `${d.product.title ?? ""} · ${d.product.price} ${d.product.currency ?? ""}` : "no price found" });
            return ok(formatDigest(d));
          } catch (x) {
            update(e, { status: "failed", detail: (x as Error).message });
            return err(`Couldn't read ${url}: ${(x as Error).message}`);
          }
        }
        case "open_url": {
          const url = String(inp.url);
          const e = log({ tool: "open_url", summary: `Open ${host(url)}`, url, write: false, status: "running" });
          if (/amazon\.com$/i.test(host(url)) && !s.amazonEnabled) {
            update(e, { status: "blocked", detail: "Amazon is turned off for shopping actions" });
            return err("Amazon is turned off for shopping actions in Settings (Amazon may block or challenge automation). Use fetch_page to read Amazon prices.");
          }
          const reuse = tab !== null && allowedTabs.has(tab) ? tab : null;
          const id = await openTab(url, { tabId: reuse });
          allowedTabs.add(id);
          const snap = await snapshotTab(id);
          snapshots.set(id, snap);
          update(e, { status: "done", url: snap.url, detail: snap.botCheck ? `bot check: ${snap.botCheck}` : snap.signInWall ? "sign-in wall" : snap.title.slice(0, 80) });
          if (snap.injectionFlags.length) log({ tool: "guard", summary: `Removed ${snap.injectionFlags.length} instruction-like sentence(s) from ${host(snap.url)}`, write: false, status: "done", detail: snap.injectionFlags.join(" | ") });
          return ok(formatSnapshot(id, snap));
        }
        case "read_page": {
          const id = needTab();
          const e = log({ tool: "read_page", summary: "Read the page", write: false, status: "running" });
          const snap = await snapshotTab(id, typeof inp.focus === "string" ? inp.focus : undefined);
          snapshots.set(id, snap);
          update(e, { status: "done", url: snap.url, summary: `Read ${host(snap.url)}` });
          if (snap.injectionFlags.length) log({ tool: "guard", summary: `Removed ${snap.injectionFlags.length} instruction-like sentence(s) from ${host(snap.url)}`, write: false, status: "done", detail: snap.injectionFlags.join(" | ") });
          return ok(formatSnapshot(id, snap));
        }
        case "wait_for": {
          const id = needTab();
          const textWanted = String(inp.text);
          const e = log({ tool: "wait_for", summary: `Wait for "${textWanted}"`, write: false, status: "running" });
          const r = await act(id, { kind: "wait_for", text: textWanted, timeoutMs: (Number(inp.timeout_seconds) || 8) * 1000 });
          update(e, { status: r.ok ? "done" : "failed", detail: r.ok ? r.note : r.error });
          return r.ok ? ok(r.note ?? "ok") : err(r.error);
        }
        case "click":
        case "select_option":
        case "type_text": {
          const id = needTab();
          const snap = snapshots.get(id);
          const el = snap?.elements.find((x) => x.ref === inp.ref);
          if (!snap || !el) return err(`Unknown element ${String(inp.ref)}. Call read_page first and use a ref from it.`);
          const label = u.name === "click" ? `Click "${el.name}"` : u.name === "select_option" ? `Select "${String(inp.option)}" in "${el.name}"` : `Type "${String(inp.text)}" into "${el.name}"`;
          const isNavLink = u.name === "click" && el.role === "link" && !!el.href;
          const write = u.name !== "type_text" && !isNavLink;
          const e = log({ tool: u.name, summary: `${label} on ${host(snap.url)}`, url: snap.url, write, status: "planned" });
          if (el.blocked) {
            update(e, { status: "blocked", detail: el.blocked });
            return err(`Refused by DealAgent's hard limits: ${el.blocked}`);
          }
          if (!isNavLink) {
            const why = await canActOn(id);
            if (why) {
              update(e, { status: "blocked", detail: why });
              return err(why);
            }
          }
          if (write) {
            update(e, { status: "awaiting_approval" });
            const yes = await deps.requestApproval({ ...e });
            if (deps.signal.aborted) throw new AgentError("Stopped.", "aborted");
            if (!yes) {
              update(e, { status: "denied", detail: "You declined this action." });
              return err("The user declined this action. Don't retry it.");
            }
            update(e, { status: "approved" });
          }
          update(e, { status: "running" });
          const action =
            u.name === "click"
              ? ({ kind: "click", ref: el.ref, name: el.name } as const)
              : u.name === "select_option"
                ? ({ kind: "select", ref: el.ref, name: el.name, option: String(inp.option) } as const)
                : ({ kind: "type", ref: el.ref, name: el.name, text: String(inp.text), submit: !!inp.submit } as const);
          const r = await act(id, action);
          if (!r.ok) {
            update(e, { status: r.code === "blocked" ? "blocked" : "failed", detail: r.error });
            return err(r.error);
          }
          await settleAfterAction(id);
          snapshots.delete(id); // refs are stale after an action
          const b = await brief(id);
          update(e, { status: "done", detail: b.url !== snap.url ? `now on ${host(b.url)}${new URL(b.url).pathname.slice(0, 50)}` : r.note });
          const dialog = b.dialog ? `\nA dialog is open:\n${wrapUntrusted(b.url, guardPageText(b.dialog).text)}` : "";
          return ok(`${r.note ?? "Done."}\nNow at: ${b.url}\nTitle: ${b.title}${dialog}\n(Element refs changed; call read_page before the next action.)`);
        }
        case "add_to_cart": {
          const productUrl = String(inp.product_url);
          const exp = inp.expected as CartExpectation;
          const qty = Math.max(1, Math.min(10, Number(inp.quantity) || 1));
          const r = retailerForUrl(productUrl);
          const e = log({
            tool: "add_to_cart",
            summary: `Add ${qty} × ${exp.title.slice(0, 60)}${exp.variant ? ` (${exp.variant})` : ""}${exp.price !== null ? ` at $${exp.price.toFixed(2)}` : ""} to the ${r?.name ?? host(productUrl)} cart`,
            url: productUrl,
            write: true,
            status: "planned",
          });
          if (!r) {
            update(e, { status: "blocked", detail: "Not a supported retailer" });
            return err("add_to_cart works on Best Buy, Walmart, Target and Sony Electronics (and Amazon if enabled). Tell the user to add it themselves.");
          }
          if (r.id === "amazon" && !s.amazonEnabled) {
            update(e, { status: "blocked", detail: "Amazon is off in Settings" });
            return err("Amazon actions are off in Settings. Tell the user they can add it themselves, or turn Amazon on (it may block automation).");
          }
          const lineTotal = (exp.price ?? Infinity) * qty;
          const auto =
            s.autoApproveCart && s.autoApproveRetailers.includes(r.id) && exp.price !== null && autoApprovedTotal + lineTotal <= s.autoApproveLimitUsd;
          let approvedAt = Date.now();
          if (auto) {
            autoApprovedTotal += lineTotal;
            update(e, { status: "approved", autoApproved: true, detail: `Auto-approved (within your ${formatUsd(s.autoApproveLimitUsd)} per-task limit at ${r.name})` });
          } else {
            update(e, { status: "awaiting_approval" });
            const yes = await deps.requestApproval({ ...e });
            if (deps.signal.aborted) throw new AgentError("Stopped.", "aborted");
            if (!yes) {
              update(e, { status: "denied", detail: "You declined adding this to the cart." });
              return err("The user declined adding this to the cart. Don't retry it.");
            }
            approvedAt = Date.now();
            update(e, { status: "approved" });
          }
          update(e, { status: "running" });
          const tabForCart = tab !== null && allowedTabs.has(tab) ? tab : null;
          const out = await deps.addToCart({ tabId: tabForCart, productUrl, quantity: qty, expected: exp, approvedAt }, (t) =>
            update(e, { detail: t }),
          );
          cart.push(out);
          update(e, {
            status: out.status === "added" || out.status === "unverified" ? "done" : out.status === "waiting_signin" ? "blocked" : "failed",
            detail: out.message,
          });
          return out.status === "added"
            ? ok(`ADDED and verified. ${out.message} Cart: ${out.cartUrl}`)
            : out.status === "unverified"
              ? ok(`ADDED but not fully verified: ${out.message} Cart: ${out.cartUrl}. Tell the user exactly what couldn't be verified.`)
            : out.status === "waiting_signin"
              ? err(`waiting_signin: ${out.message} Finish with status needs_user.`)
              : err(`${out.status.toUpperCase()}: ${out.message}${out.diffs.length ? ` Differences: ${out.diffs.map((d) => `${d.field} expected ${d.expected}, found ${d.found}`).join("; ")}` : ""} Don't retry automatically; report this to the user.`);
        }
        default:
          return err(`Unknown tool ${u.name}`);
      }
    } catch (x) {
      if (x instanceof AgentError) throw x;
      const m = (x as Error).message;
      log({ tool: u.name, summary: `${u.name} failed`, write: false, status: "failed", detail: m });
      return err(m);
    }
  }
}
