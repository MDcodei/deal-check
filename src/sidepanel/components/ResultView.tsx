import type { Offer, OtherColorOffer, ProductCheckResult, RunUsage } from "../../shared/types";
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
      <OtherColors offers={result.otherColors} flexible={result.colorFlexible} />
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
              {o.variant && (
                <div className={`small ${o.variantMatch === "different" ? "warn-text" : "muted"}`}>
                  {o.variantMatch === "different" ? "different variant: " : ""}
                  {o.variant}
                </div>
              )}
              {o.condition && o.condition !== "new" && <div className="warn-text small">{o.condition}</div>}
              <Stock offer={o} />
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
              {o.price !== null && <div className="muted small">{o.verifiedBy}</div>}
              <div className={`small ${o.confirmed ? "status-ok" : "muted"}`}>
                {o.confirmed ? "✓ counts as confirmed" : "not confirmed"}
              </div>
              {o.issues.length > 0 && <div className="warn-text small">{o.issues.join("; ")}</div>}
              {o.note && <div className="muted small">{o.note}</div>}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Stock({ offer: o }: { offer: Offer }) {
  const bad = o.availability === "out of stock" || o.availability === "pickup only" || o.availability === "preorder";
  const what = o.availability !== "unknown" ? o.availability : "stock not readable from the page";
  const fulfillment = o.fulfillment && o.fulfillment.toLowerCase() !== o.availability ? ` · ${o.fulfillment}` : "";
  const source = o.stockSource === "page data" ? " (from the store's page data)" : o.stockSource === "agent" ? " (as read by the agent)" : "";
  return (
    <div className={`small ${bad ? "warn-text" : "muted"}`}>
      {what}
      {fulfillment}
      <span className="muted">{source}</span>
    </div>
  );
}

/** Same model, other colors, from sellers' own pages. Shown, not counted (unless flexible). */
function OtherColors({ offers, flexible }: { offers: OtherColorOffer[]; flexible: boolean }) {
  if (!offers.length) return null;
  return (
    <>
      <h3>Other colors of the same model</h3>
      <p className="muted small">
        {flexible
          ? 'Color is flexible is on: confirmed, in-stock colors below count toward the verdict.'
          : "Not counted in the verdict (you're viewing a specific color). Turn on \"Color is flexible\" to count them."}
      </p>
      <table className="offers">
        <tbody>
          {offers.map((o, i) => (
            <tr key={i}>
              <td>
                <div className="retailer">{o.color}</div>
                <div className="muted small">{o.retailer}</div>
                <Stock offer={o} />
              </td>
              <td className="num">
                {o.price !== null ? (
                  <SafeLink href={o.url}>
                    <Money value={o.price} currency={o.currency} />
                  </SafeLink>
                ) : (
                  <span className="muted">no price</span>
                )}
              </td>
              <td>
                <LabelPill label={o.label} />
                {o.price !== null && <div className="muted small">{o.verifiedBy}</div>}
                <div className={`small ${o.colorConfirmed ? "status-ok" : "muted"}`}>
                  {o.colorConfirmed ? "✓ confirmed for this color" : "not confirmed"}
                  {o.countsTowardVerdict ? " · counted (color is flexible)" : ""}
                </div>
                {o.issues.filter((x) => !/^other color/.test(x)).length > 0 && (
                  <div className="warn-text small">{o.issues.filter((x) => !/^other color/.test(x)).join("; ")}</div>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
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
