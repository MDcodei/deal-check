import { useCallback, useEffect, useState } from "react";
import { getApiKey, getSettings, getSpend, type Settings, type Spend } from "../shared/storage";
import { App } from "./App";
import { Header, type PanelTab } from "./components/Header";
import { ShopView } from "./components/ShopView";
import { CartStatus } from "./components/CartStatus";

/** Side panel shell: header + the two views. Both stay mounted so switching tabs never stops a running task. */
export function Root() {
  const [tab, setTab] = useState<PanelTab>(() => (localStorage.getItem("dealagent.tab") === "shop" ? "shop" : "check"));
  const [spend, setSpend] = useState<Spend | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [hasKey, setHasKey] = useState<boolean | null>(null);

  const refresh = useCallback(async () => {
    const [s, st, k] = await Promise.all([getSpend(), getSettings(), getApiKey()]);
    setSpend(s);
    setSettings(st);
    setHasKey(!!k);
  }, []);
  useEffect(() => {
    refresh();
    chrome.storage.onChanged.addListener(refresh);
    return () => chrome.storage.onChanged.removeListener(refresh);
  }, [refresh]);
  useEffect(() => localStorage.setItem("dealagent.tab", tab), [tab]);

  const cap = settings?.monthlyCapUsd ?? null;
  const overCap = spend !== null && cap !== null && spend.usd >= cap;
  const blockedReason = !hasKey
    ? "Add your Anthropic API key in Settings first."
    : settings && !settings.shop.enabled
      ? "The shopping agent is turned off in Settings."
      : overCap
        ? "Monthly spending cap reached. Raise it in Settings."
        : null;

  return (
    <div className="panel">
      <Header spent={spend?.usd ?? null} cap={cap} tab={tab} setTab={setTab} />
      <CartStatus />
      <App hidden={tab !== "check"} />
      <ShopView
        hidden={tab !== "shop"}
        canRun={hasKey === true && !blockedReason}
        blockedReason={hasKey === null ? null : blockedReason}
        remaining={spend && cap !== null ? cap - spend.usd : null}
        taskCap={settings?.shop.taskCapUsd ?? 0.75}
        onFinished={refresh}
      />
    </div>
  );
}
