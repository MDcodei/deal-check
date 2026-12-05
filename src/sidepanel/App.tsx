import { useCallback, useEffect, useState } from "react";
import { extractActiveTab } from "../shared/activeTab";
import { looksLikeProductPage } from "../shared/extract";
import type { ExtractResponse } from "../shared/messages";
import { formatUsd } from "../shared/pricing";
import { getApiKey, getSettings, getSpend, type Spend } from "../shared/storage";
import type { ExtractedProduct } from "../shared/types";
import { ProductCard } from "./components/ProductCard";
import { BrandStoreAccess } from "./components/BrandStoreAccess";
import { ProductCheckView, RunCost } from "./components/ResultView";
import { Trace } from "./components/Trace";
import { CostEstimate } from "./components/CostEstimate";
import { useColorFlexible } from "../shared/useColorFlexible";
import { useAgentRun } from "./useAgentRun";

export function App() {
  const [extract, setExtract] = useState<ExtractResponse | null>(null);
  const [extracting, setExtracting] = useState(false);
  const [checked, setChecked] = useState<ExtractedProduct | null>(null);
  const [note, setNote] = useState("");
  const [thorough, setThorough] = useState(false);
  const [colorFlexible, setColorFlexible] = useColorFlexible();
  const [hasKey, setHasKey] = useState<boolean | null>(null);
  const [spend, setSpend] = useState<Spend | null>(null);
  const [cap, setCap] = useState<number | null>(null);

  const refreshMeta = useCallback(async () => {
    const [k, s, st] = await Promise.all([getApiKey(), getSpend(), getSettings()]);
    setHasKey(!!k);
    setSpend(s);
    setCap(st.monthlyCapUsd);
  }, []);

  const { state, start, cancel, reset } = useAgentRun(refreshMeta);
  const locked = state.running || !!state.result || !!state.error;

  const refreshExtract = useCallback(async () => {
    setExtracting(true);
    try {
      setExtract(await extractActiveTab());
    } catch (e) {
      setExtract({ ok: false, reason: "error", message: (e as Error).message });
    } finally {
      setExtracting(false);
    }
  }, []);

  useEffect(() => {
    refreshMeta();
    refreshExtract();
    const onStorage = () => refreshMeta();
    chrome.storage.onChanged.addListener(onStorage);
    return () => chrome.storage.onChanged.removeListener(onStorage);
  }, [refreshMeta, refreshExtract]);

  // Follow the active tab while no run is on screen.
  useEffect(() => {
    if (locked) return;
    const onActivated = () => refreshExtract();
    const onUpdated = (_id: number, info: chrome.tabs.OnUpdatedInfo, tab: chrome.tabs.Tab) => {
      if (tab.active && info.status === "complete") refreshExtract();
    };
    chrome.tabs.onActivated.addListener(onActivated);
    chrome.tabs.onUpdated.addListener(onUpdated);
    return () => {
      chrome.tabs.onActivated.removeListener(onActivated);
      chrome.tabs.onUpdated.removeListener(onUpdated);
    };
  }, [locked, refreshExtract]);

  const product = locked ? checked : extract?.ok ? extract.product : null;
  const isProduct = !!product && looksLikeProductPage(product);
  const overCap = spend !== null && cap !== null && spend.usd >= cap;

  const onCheck = () => {
    if (!product) return;
    setChecked(product);
    start("product_check", note.trim(), product, thorough, colorFlexible);
  };

  const onNewCheck = () => {
    reset();
    setNote("");
    refreshExtract();
  };

  return (
    <div className="app">
      <header className="topbar">
        <strong>DealAgent</strong>
        <span className="muted small">
          {spend && cap !== null && `${formatUsd(spend.usd)} / ${formatUsd(cap)} this month`}
        </span>
        <button className="link" onClick={() => chrome.runtime.openOptionsPage()}>
          Settings
        </button>
      </header>

      {hasKey === false && (
        <div className="notice">
          Add your Anthropic API key in{" "}
          <button className="link" onClick={() => chrome.runtime.openOptionsPage()}>
            Settings
          </button>{" "}
          to run checks.
        </div>
      )}

      {!locked && extracting && !extract && <p className="muted">Reading this page…</p>}
      {!locked && extract && !extract.ok && (
        <div className="notice">
          {extract.message}{" "}
          <button className="link" onClick={refreshExtract}>
            Retry
          </button>
        </div>
      )}

      {product && (isProduct || locked) && <ProductCard product={product} />}
      {!locked && product && !isProduct && (
        <div className="notice">
          This doesn't look like a single product page.{" "}
          <button className="link" onClick={refreshExtract}>
            Re-scan
          </button>
        </div>
      )}

      {!locked && isProduct && (
        <section className="actions">
          <BrandStoreAccess product={product!} />
          <input
            className="input"
            placeholder="Optional note (e.g. 'need it by Friday')"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={300}
          />
          <label className="toggle small">
            <input type="checkbox" checked={thorough} onChange={(e) => setThorough(e.target.checked)} />
            Thorough: also check refurbished/open-box, bundles and coupon pricing (slower, costs more)
          </label>
          <label className="toggle small">
            <input type="checkbox" checked={colorFlexible} onChange={(e) => setColorFlexible(e.target.checked)} />
            Color is flexible: the same model in another color may count toward the verdict (labeled)
          </label>
          <CostEstimate
            kind={thorough ? "product_check_thorough" : "product_check"}
            remaining={spend && cap !== null ? cap - spend.usd : null}
          />
          <div className="row">
            <button className="primary" onClick={onCheck} disabled={!hasKey || overCap}>
              {thorough ? "Check thoroughly" : "Check this deal"}
            </button>
            <button className="secondary" onClick={refreshExtract} disabled={extracting}>
              Re-scan page
            </button>
          </div>
          {overCap && <p className="warn-text small">Monthly spending cap reached. Raise it in Settings.</p>}
        </section>
      )}

      <Trace events={state.trace} running={state.running} />

      {state.running && (
        <button className="secondary" onClick={cancel}>
          Stop
        </button>
      )}

      {state.error && (
        <div className="error">
          {state.error.message}
          {(state.error.code === "auth" || state.error.code === "no_key" || state.error.code === "budget") && (
            <>
              {" "}
              <button className="link" onClick={() => chrome.runtime.openOptionsPage()}>
                Open Settings
              </button>
            </>
          )}
        </div>
      )}

      {state.result?.kind === "product_check" && <ProductCheckView result={state.result} />}
      {state.usage && <RunCost usage={state.usage} />}

      {locked && !state.running && (
        <button className="secondary" onClick={onNewCheck}>
          Check another page
        </button>
      )}
    </div>
  );
}
