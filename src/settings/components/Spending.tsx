import { useEffect, useState } from "react";
import { formatUsd } from "../../shared/pricing";
import { MONTHLY_CAP_PRESETS, getSettings, getSpend, updateSettings, type Spend } from "../../shared/storage";

export function Spending() {
  const [spend, setSpend] = useState<Spend | null>(null);
  const [cap, setCap] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    const load = async () => {
      setSpend(await getSpend());
      setCap(String((await getSettings()).monthlyCapUsd));
    };
    load();
    const onChange = () => getSpend().then(setSpend);
    chrome.storage.onChanged.addListener(onChange);
    return () => chrome.storage.onChanged.removeListener(onChange);
  }, []);

  const value = Number(cap);
  const valid = cap.trim() !== "" && Number.isFinite(value) && value >= 0;

  const save = async () => {
    if (!valid) return;
    await updateSettings({ monthlyCapUsd: Math.round(value * 100) / 100 });
    setSaved(true);
    setTimeout(() => setSaved(false), 1500);
  };

  return (
    <section>
      <h2>Spending</h2>
      {spend && (
        <p>
          This month ({spend.month}): <strong>{formatUsd(spend.usd)}</strong> across {spend.runs} completed run(s).{" "}
          <span className="muted small">Estimated from token usage reported by the API.</span>
        </p>
      )}
      <div className="field">
        <label htmlFor="cap">Monthly cap (USD). The agent stops when this is reached.</label>
        <div className="row">
          <input id="cap" className="input" inputMode="decimal" value={cap} onChange={(e) => setCap(e.target.value)} style={{ maxWidth: 140 }} />
          <button className="primary" onClick={save} disabled={!valid}>
            Save
          </button>
          {saved && <span className="status-ok small">Saved</span>}
        </div>
        <div className="row" style={{ flexWrap: "wrap" }}>
          <span className="muted small">Presets:</span>
          {MONTHLY_CAP_PRESETS.map((p) => (
            <button key={p} className="secondary" style={{ padding: "2px 10px" }} onClick={() => setCap(String(p))}>
              {formatUsd(p)}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
