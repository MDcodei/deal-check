// Service-worker side of the shopping chat: one task at a time per panel,
// approvals answered by the panel, and a history record for every task.

import { SHOP_PORT, type PanelToShop, type ShopToPanel } from "../../shared/messages";
import { addShopHistory, addSpend, getApiKey, getSettings, recordRunCost } from "../../shared/storage";
import type { ActivityEntry } from "../../shared/shop/types";
import { AgentError } from "../agent/loop";
import { fetchPageInExtension } from "../fetchPage";
import { runShopTask } from "./loop";
import { addToCart } from "./cartFlow";

export function registerShopPort(checkBudget: () => Promise<void>) {
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== SHOP_PORT) return;
    let controller: AbortController | null = null;
    let connected = true;
    const approvals = new Map<string, (yes: boolean) => void>();
    const post = (m: ShopToPanel) => {
      if (connected) port.postMessage(m);
    };

    port.onDisconnect.addListener(() => {
      connected = false;
      controller?.abort(); // closing the panel stops the task
      for (const resolve of approvals.values()) resolve(false);
      approvals.clear();
    });

    port.onMessage.addListener(async (msg: PanelToShop) => {
      if (msg.type === "CANCEL") {
        controller?.abort();
        for (const resolve of approvals.values()) resolve(false);
        approvals.clear();
        return;
      }
      if (msg.type === "DECIDE") {
        approvals.get(msg.id)?.(msg.approve);
        approvals.delete(msg.id);
        return;
      }
      if (msg.type !== "SHOP_RUN" || controller) return;

      controller = new AbortController();
      const signal = controller.signal;
      const startedAt = Date.now();
      const activity = new Map<string, ActivityEntry>();
      let status = "error";
      let summary = "";
      let cost = 0;
      try {
        const apiKey = await getApiKey();
        if (!apiKey) {
          post({ type: "ERROR", code: "no_key", message: "Add your Anthropic API key in Settings first." });
          return;
        }
        const settings = await getSettings();
        if (!settings.shop.enabled) {
          post({ type: "ERROR", code: "disabled", message: "The shopping agent is turned off in Settings." });
          return;
        }
        await checkBudget();
        const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        const out = await runShopTask(msg.goal, msg.history, {
          apiKey,
          settings: settings.shop,
          onActivity: (entry) => {
            activity.set(entry.id, entry);
            post({ type: "ACTIVITY", entry });
          },
          onText: (text) => post({ type: "TEXT", text, at: Date.now() }),
          requestApproval: (entry) =>
            new Promise<boolean>((resolve) => {
              if (!connected || signal.aborted) return resolve(false);
              approvals.set(entry.id, resolve);
              post({ type: "APPROVAL", entry });
            }),
          checkBudget,
          recordCost: async (usd) => {
            await addSpend(usd);
          },
          fetchPage: fetchPageInExtension,
          addToCart,
          activeTab: tab?.id !== undefined && tab.url && /^https?:/.test(tab.url) ? { id: tab.id, url: tab.url } : null,
          signal,
        });
        status = out.status;
        summary = out.summary;
        cost = out.usage.costUsd;
        await addSpend(0, true);
        await recordRunCost("shop", cost);
        post({ type: "DONE", status: out.status, summary: out.summary, cartUrl: out.cartUrl, usage: out.usage, cart: out.cart });
      } catch (e) {
        const err = e instanceof AgentError ? e : new AgentError((e as Error).message, "api");
        status = err.code === "aborted" ? "stopped" : "error";
        summary = err.message;
        cost = err.usage?.costUsd ?? 0;
        post({ type: "ERROR", code: err.code, message: err.message, usage: err.usage });
      } finally {
        controller = null;
        await addShopHistory({
          id: String(startedAt),
          goal: msg.goal,
          startedAt,
          endedAt: Date.now(),
          status,
          summary,
          costUsd: cost,
          activity: [...activity.values()],
        }).catch(() => {});
      }
    });
  });
}
