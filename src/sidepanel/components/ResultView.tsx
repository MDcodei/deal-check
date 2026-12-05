import type { Offer, ProductCheckResult, RunUsage } from "../../shared/types";
import { formatUsd } from "../../shared/pricing";
import { LabelPill, Money, SafeLink, hostOf } from "./bits";
import { CheckedList } from "./CheckedList";

const VERDICT_CLASS: Record<ProductCheckResult["verdict"], string> = {
  "Good deal": "verdict verdict-good",
  Wait: "verdict verdict-wait",
  "Better elsewhere": "verdict verdict-better",
  "Not enough data": "verdict verdict-unknown",
};

export function ProductCheckView({ result }: { result: ProductCheckResult }) {
  return (
    <section className="result">
      <div className={VERDICT_CLASS[result.verdict]}>{result.verdict}</div>
      {result.verdictNote && <p className="verdict-note">{result.verdictNote}</p>}
      <p className="reasoning">{result.reasoning}</p>
      {result.historyNote && <p className="history-note muted">{result.historyNote}</p>}
      {result.warnings.length > 0 && <Warnings items={result.warnings} />}
      <h3>Offers found{result.thorough ? " (thorough)" : ""}</h3>
      <OffersTable offers={result.offers} />
      <CheckedList entries={result.checked} />
    </section>
  );
}

export function Warnings({ items, title = "Warnings" }: { items: string[]; title?: string }) {
  return (
    <div className="warnings">
      <strong>{title}</strong>
      <ul>
        {items.map((w, i) => (
          <li key={i}>{w}</li>
        ))}
      </ul>
    </div>
  );
}

export function OffersTable({ offers }: { offers: Offer[] }) {
  if (!offers.length) return <p className="muted small">No comparable offers could be found and confirmed.</p>;
  const sorted = [...offers].sort((a, b) => (a.totalCost ?? a.price ?? Infinity) - (b.totalCost ?? b.price ?? Infinity));
  return (
    <table className="offers">
      <thead>
        <tr>
          <th>Retailer</th>
          <th>Price</th>
          <th>Source</th>
        </tr>
      </thead>
      <tbody>
        {sorted.map((o, i) => (
          <tr key={i}>
            <td>
              <div className="retailer">{o.retailer}</div>
              {o.seller && o.seller.toLowerCase() !== o.retailer.toLowerCase() && (
                <div className="muted small">sold by {o.seller}</div>
              )}
              {o.condition && o.condition !== "new" && <div className="warn-text small">{o.condition}</div>}
            </td>
            <td className="num">
              {o.price !== null ? <Money value={o.price} currency={o.currency} /> : <span className="muted">not confirmed</span>}
              {o.price !== null && (
                <div className="muted small">
                  {o.shipping === null ? (
                    "shipping not stated"
                  ) : o.shipping === 0 ? (
                    "free shipping stated"
                  ) : (
                    <>
                      + <Money value={o.shipping} currency={o.currency} /> ship
                    </>
                  )}
                </div>
              )}
              {o.totalCost !== null && o.shipping !== 0 && (
                <div className="small">
                  total <Money value={o.totalCost} currency={o.currency} />
                </div>
              )}
            </td>
            <td>
              <SafeLink href={o.url}>{hostOf(o.url)}</SafeLink>
              <div>
                <LabelPill label={o.label} />
              </div>
              {o.note && <div className="muted small">{o.note}</div>}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function RunCost({ usage }: { usage: RunUsage }) {
  const tokens = usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens;
  return (
    <div className="muted small run-cost" title="Estimated from token usage reported by the API">
      Est. cost this run: {formatUsd(usage.costUsd)} · {tokens.toLocaleString()} input / {usage.outputTokens.toLocaleString()} output
      tokens · {plural(usage.webSearches, "search", "searches")} · {plural(usage.pageReadsAttempted, "page read")} attempted
      {usage.pageReadsAttempted > 0 && ` (${usage.pageReadsFailed} failed)`}
    </div>
  );
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}
