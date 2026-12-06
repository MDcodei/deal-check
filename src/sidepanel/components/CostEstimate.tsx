import { useEffect, useState } from "react";
import { formatUsd } from "../../shared/pricing";
import { getRunCosts, type RunKind } from "../../shared/storage";

/**
 * Starting estimates, used only until you've completed a run of that kind.
 * Based on real runs on 2026-12-05 (Sony WH-1000XM5, Amazon page): default
 * product check $0.11–$0.41 (store lookups replaced most web searches),
 * thorough $0.31, research $0.14. Thorough's upper bound allows for its
 * higher search/read limits. Your own run history replaces these after the
 * first run.
 */
const INITIAL_RANGE: Record<RunKind, [number, number]> = {
  product_check: [0.1, 0.45],
  product_check_thorough: [0.3, 0.8],
  research: [0.1, 0.3],
  shop: [0.15, 0.6],
};

export function estimateText(costs: number[], kind: RunKind): { text: string; high: number } {
  if (!costs.length) {
    const [lo, hi] = INITIAL_RANGE[kind];
    return { text: `Est. ${formatUsd(lo)}–${formatUsd(hi)} (rough; no past runs of this kind yet)`, high: hi };
  }
  const sorted = [...costs].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const max = sorted[sorted.length - 1];
  return {
    text: `Est. ~${formatUsd(median)}, up to ${formatUsd(max)} (your last ${costs.length} run${costs.length === 1 ? "" : "s"})`,
    high: max,
  };
}

export function CostEstimate({ kind, remaining }: { kind: RunKind; remaining: number | null }) {
  const [costs, setCosts] = useState<number[] | null>(null);
  useEffect(() => {
    getRunCosts(kind).then(setCosts);
  }, [kind]);
  if (!costs) return null;
  const { text, high } = estimateText(costs, kind);
  return (
    <div className="estimate muted">
      {text}
      {remaining !== null && high > remaining && (
        <div className="warn-text">
          Only {formatUsd(Math.max(remaining, 0))} left under your monthly cap; the run stops if the cap is reached.
        </div>
      )}
    </div>
  );
}
