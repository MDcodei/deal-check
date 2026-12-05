import { useCallback, useEffect, useState } from "react";
import { extractActiveTab } from "../shared/activeTab";
import { looksLikeProductPage } from "../shared/extract";
import type { ExtractResponse } from "../shared/messages";
import { getApiKey, getSettings, getSpend, type Spend } from "../shared/storage";
import type { ExtractedProduct } from "../shared/types";
import { ProductCard, ProductSkeleton } from "./components/ProductCard";
import { ProductCheckView, RunCost } from "./components/ResultView";
import { Progress } from "./components/Progress";
import { CheckForm } from "./components/CheckForm";
import { Header } from "./components/Header";
import { VerdictSkeleton } from "./components/VerdictCard";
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

  const errorNeedsSettings = state.error && ["auth", "no_key", "budget"].includes(state.error.code);

  return (
    <div className="panel">
      <Header spent={spend?.usd ?? null} cap={cap} />

      {hasKey === false && (
        <section className="card state">
          <h2>Add your API key to start</h2>
          <p>DealAgent uses your own Anthropic API key, stored only in this browser.</p>
          <button className="primary" onClick={() => chrome.runtime.openOptionsPage()}>
            Open Settings
          </button>
        </section>
      )}

      {!locked && extracting && !extract && <ProductSkeleton />}

      {!locked && extract && !extract.ok && (
        <section className="card state">
          <h2>Can't read this page</h2>
          <p>{extract.message}</p>
          <button className="secondary" onClick={refreshExtract}>
            Retry
          </button>
        </section>
      )}

      {product && (isProduct || locked) && <ProductCard product={product} />}

      {!locked && product && !isProduct && (
        <section className="card state">
          <h2>Not a single product page</h2>
          <p>Open a product page (one item with a price), then re-scan.</p>
          <button className="secondary" onClick={refreshExtract} disabled={extracting}>
            Re-scan
          </button>
        </section>
      )}

      {!locked && isProduct && (
        <CheckForm
          product={product!}
          note={note}
          setNote={setNote}
          thorough={thorough}
          setThorough={setThorough}
          colorFlexible={colorFlexible}
          setColorFlexible={setColorFlexible}
          remaining={spend && cap !== null ? cap - spend.usd : null}
          canRun={!!hasKey && !overCap}
          overCap={overCap}
          extracting={extracting}
          onCheck={onCheck}
          onRescan={refreshExtract}
        />
      )}

      <Progress events={state.trace} running={state.running} failed={!!state.error} onStop={cancel} />

      {state.running && !state.result && <VerdictSkeleton />}

      {state.error && (
        <section className="card state error-state" role="alert">
          <h2>The check didn't finish</h2>
          <p>{state.error.message}</p>
          {errorNeedsSettings && (
            <div className="state-actions">
              <button className="secondary" onClick={() => chrome.runtime.openOptionsPage()}>
                Open Settings
              </button>
            </div>
          )}
        </section>
      )}

      {state.result?.kind === "product_check" && (
        <ProductCheckView result={state.result} pagePrice={checked?.price ?? null} pageCurrency={checked?.currency ?? null} />
      )}

      {locked && !state.running && (
        <button className="secondary" onClick={onNewCheck}>
          Check another page
        </button>
      )}

      {state.usage && <RunCost usage={state.usage} />}
    </div>
  );
}
