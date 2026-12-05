// DealAgent service worker.

import { runAgent, AgentError } from "./agent/loop";
import type { ToolDeps } from "./agent/tools";
import { urlKey } from "./agent/validate";
import { fetchPageInExtension } from "./fetchPage";
import { applyPreferenceChange } from "../shared/prefs";
import { formatUsd } from "../shared/pricing";
import {
  addSpend,
  getApiKey,
  getPreferences,
  getPriceHistory,
  getSettings,
  getSpend,
  recordRunCost,
  setPreferences,
} from "../shared/storage";
import { AGENT_PORT, type PanelToWorker, type WorkerToPanel } from "../shared/messages";
import { registerShopPort } from "./shop/port";
import { registerDirectCart } from "./shop/direct";
import { registerResume } from "./shop/resume";

// Clicking the toolbar icon opens the side panel.
chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
});
chrome.runtime.onStartup.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
});

export const extensionTools: ToolDeps = {
  fetchPage: fetchPageInExtension,
  async getPriceHistory(url) {
    const key = urlKey(url);
    return key ? getPriceHistory(key) : [];
  },
  getPreferences,
  async updatePreferences(change) {
    const next = applyPreferenceChange(await getPreferences(), change);
    await setPreferences(next);
    return next;
  },
};

export async function checkBudget(): Promise<void> {
  const [spend, settings] = await Promise.all([getSpend(), getSettings()]);
  if (spend.usd >= settings.monthlyCapUsd) {
    throw new AgentError(
      `Monthly spending cap reached: ${formatUsd(spend.usd)} of ${formatUsd(settings.monthlyCapUsd)} used. ` +
        "Raise the cap in Settings or wait until next month.",
      "budget",
    );
  }
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== AGENT_PORT) return;
  let controller: AbortController | null = null;
  let connected = true;

  const post = (m: WorkerToPanel) => {
    if (connected) port.postMessage(m);
  };

  port.onDisconnect.addListener(() => {
    connected = false;
    controller?.abort(); // panel closed: stop spending on a run nobody will see
  });

  port.onMessage.addListener(async (msg: PanelToWorker) => {
    if (msg.type === "CANCEL") {
      controller?.abort();
      return;
    }
    if (msg.type !== "RUN" || controller) return; // PING keeps the worker alive; ignore duplicate runs

    controller = new AbortController();
    try {
      const apiKey = await getApiKey();
      if (!apiKey) {
        post({ type: "ERROR", code: "no_key", message: "Add your Anthropic API key in Settings first." });
        return;
      }
      await checkBudget();
      const out = await runAgent(
        { mode: msg.mode, userText: msg.userText, page: msg.page, thorough: msg.thorough, colorFlexible: msg.colorFlexible },
        {
          apiKey,
          tools: extensionTools,
          onTrace: (event) => post({ type: "TRACE", event }),
          checkBudget,
          recordCost: async (usd) => {
            await addSpend(usd);
          },
          signal: controller.signal,
        },
      );
      await addSpend(0, true);
      await recordRunCost(
        msg.mode === "research" ? "research" : msg.thorough ? "product_check_thorough" : "product_check",
        out.usage.costUsd,
      );
      post({ type: "RESULT", result: out.result, usage: out.usage });
    } catch (e) {
      const err = e instanceof AgentError ? e : new AgentError((e as Error).message, "api");
      post({ type: "ERROR", code: err.code, message: err.message, usage: err.usage });
    } finally {
      controller = null;
    }
  });
});

registerShopPort(checkBudget);
registerDirectCart();
registerResume();
