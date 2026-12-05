import { formatUsd } from "../../shared/pricing";
import { Gear, Logo } from "./icons";

export type PanelTab = "check" | "shop";

export function Header({ spent, cap, tab, setTab }: { spent: number | null; cap: number | null; tab: PanelTab; setTab: (t: PanelTab) => void }) {
  const level = spent === null || cap === null ? "ok" : spent >= cap ? "over" : spent >= cap * 0.8 ? "high" : "ok";
  return (
    <header className="header">
      <span className="brand">
        <Logo />
        DealAgent
      </span>
      <div className="tabs" role="tablist" aria-label="Mode">
        {(["check", "shop"] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>
            {t === "check" ? "Check" : "Shop"}
          </button>
        ))}
      </div>
      {spent !== null && cap !== null && (
        <span className="spend" data-level={level} title="Estimated API spend this month / your monthly cap">
          {formatUsd(spent)} / {formatUsd(cap)}
        </span>
      )}
      <button className="icon-btn" onClick={() => chrome.runtime.openOptionsPage()} aria-label="Settings" title="Settings">
        <Gear />
      </button>
    </header>
  );
}
