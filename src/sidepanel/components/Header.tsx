import { formatUsd } from "../../shared/pricing";
import { Gear, Logo } from "./icons";

export function Header({ spent, cap }: { spent: number | null; cap: number | null }) {
  const level = spent === null || cap === null ? "ok" : spent >= cap ? "over" : spent >= cap * 0.8 ? "high" : "ok";
  return (
    <header className="header">
      <span className="brand">
        <Logo />
        DealAgent
      </span>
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
