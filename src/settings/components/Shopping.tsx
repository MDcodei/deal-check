import { useEffect, useState } from "react";
import { formatUsd } from "../../shared/pricing";
import { RETAILERS } from "../../shared/shop/retailers";
import type { RetailerId, ShopSettings } from "../../shared/shop/types";
import { clearShopHistory, getSettings, getShopHistory, updateSettings, type ShopTaskRecord } from "../../shared/storage";

export function Shopping() {
  const [s, setS] = useState<ShopSettings | null>(null);
  const [hist, setHist] = useState<ShopTaskRecord[]>([]);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    const load = async () => {
      setS((await getSettings()).shop);
      setHist(await getShopHistory());
    };
    load();
    chrome.storage.onChanged.addListener(load);
    return () => chrome.storage.onChanged.removeListener(load);
  }, []);
  if (!s) return null;

  const save = (patch: Partial<ShopSettings>) => {
    const next = { ...s, ...patch };
    setS(next);
    void updateSettings({ shop: next });
  };
  const num = (v: string, min: number, max: number, fallback: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  };
  const toggleRetailer = (id: RetailerId, on: boolean) =>
    save({ autoApproveRetailers: on ? [...new Set([...s.autoApproveRetailers, id])] : s.autoApproveRetailers.filter((r) => r !== id) });

  return (
    <section>
      <h2>Shopping agent</h2>
      <p className="muted small">
        The Shop tab researches and can add items to your cart in this browser. It never checks out, pays, signs in, fills forms, or
        accepts terms. It stops at the cart and you finish yourself. Automated clicks may break when stores change their pages.
        Stores it can act on: Best Buy, Walmart, Target, Sony Electronics (allow electronics.sony.com under Store access below), and Amazon if
        you turn it on.
      </p>

      <h3>Capabilities</h3>
      <Toggle label="Shopping chat" help="The Shop tab in the side panel." checked={s.enabled} onChange={(v) => save({ enabled: v })} />
      <Toggle
        label="Browser actions"
        help="Let the agent click, choose options and type in store search boxes. Off: it only reads."
        checked={s.browserActions}
        onChange={(v) => save({ browserActions: v })}
      />
      <Toggle label="Add to cart" help="Add items through DealAgent's store adapters, with cart verification." checked={s.addToCart} onChange={(v) => save({ addToCart: v })} />
      <Toggle
        label="Amazon actions"
        help="Off by default. Amazon may block or challenge automated actions (captchas, sign-in prompts). Reading Amazon prices works either way."
        checked={s.amazonEnabled}
        onChange={(v) => save({ amazonEnabled: v })}
      />

      <h3>Approvals</h3>
      <p className="muted small">By default you approve every write action (clicks, option choices, add to cart) in the panel.</p>
      <Toggle
        label="Auto-approve add to cart"
        help="Skip the approval prompt for add to cart only, within the limit below and only at the stores you tick. Other actions still ask."
        checked={s.autoApproveCart}
        onChange={(v) => save({ autoApproveCart: v })}
      />
      {s.autoApproveCart && (
        <div className="field" style={{ paddingLeft: 4 }}>
          <label htmlFor="aalimit">Per-task merchandise limit for auto-approved adds (USD)</label>
          <input
            id="aalimit"
            className="input"
            style={{ maxWidth: 140 }}
            inputMode="decimal"
            defaultValue={s.autoApproveLimitUsd}
            onBlur={(e) => save({ autoApproveLimitUsd: num(e.target.value, 0, 10000, s.autoApproveLimitUsd) })}
          />
          <div className="row" style={{ flexWrap: "wrap" }}>
            {RETAILERS.filter((r) => r.id !== "amazon" || s.amazonEnabled).map((r) => (
              <label key={r.id} className="toggle">
                <input type="checkbox" checked={s.autoApproveRetailers.includes(r.id)} onChange={(e) => toggleRetailer(r.id, e.target.checked)} />
                {r.name}
              </label>
            ))}
          </div>
        </div>
      )}

      <h3>Limits per task</h3>
      <div className="row" style={{ flexWrap: "wrap", gap: 16 }}>
        <div className="field">
          <label htmlFor="taskcap">API spending cap per task (USD)</label>
          <input id="taskcap" className="input" style={{ maxWidth: 120 }} inputMode="decimal" defaultValue={s.taskCapUsd} onBlur={(e) => save({ taskCapUsd: num(e.target.value, 0.05, 10, s.taskCapUsd) })} />
        </div>
        <div className="field">
          <label htmlFor="steps">Max steps per task</label>
          <input id="steps" className="input" style={{ maxWidth: 120 }} inputMode="numeric" defaultValue={s.maxSteps} onBlur={(e) => save({ maxSteps: Math.round(num(e.target.value, 5, 80, s.maxSteps)) })} />
        </div>
      </div>

      <h3>Task history</h3>
      {hist.length === 0 ? (
        <p className="muted small">No shopping tasks yet.</p>
      ) : (
        <>
          <ul className="plain">
            {[...hist].reverse().map((h) => (
              <li key={h.id}>
                <button className="link" onClick={() => setOpen(open === h.id ? null : h.id)} aria-expanded={open === h.id}>
                  {new Date(h.startedAt).toLocaleString()}: {h.goal.slice(0, 80)}
                </button>{" "}
                <span className="muted small">
                  {h.status} · {formatUsd(h.costUsd)} · {h.activity.length} actions
                </span>
                {open === h.id && (
                  <div className="small" style={{ margin: "6px 0 10px 12px" }}>
                    <p>{h.summary}</p>
                    <ol style={{ paddingLeft: 18 }}>
                      {h.activity.map((a) => (
                        <li key={a.id}>
                          [{a.status}] {a.summary}
                          {a.url ? ` (${a.url})` : ""}
                          {a.detail ? `: ${a.detail}` : ""}
                        </li>
                      ))}
                    </ol>
                  </div>
                )}
              </li>
            ))}
          </ul>
          <button className="secondary" onClick={() => void clearShopHistory()}>
            Clear task history
          </button>
        </>
      )}
    </section>
  );
}

function Toggle({ label, help, checked, onChange }: { label: string; help: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="toggle" style={{ alignItems: "flex-start", margin: "8px 0" }}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} style={{ marginTop: 3 }} />
      <span>
        <strong>{label}</strong>
        <br />
        <span className="muted small">{help}</span>
      </span>
    </label>
  );
}
