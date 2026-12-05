import { useId, useState, type ReactElement } from "react";
import type { Offer, OtherColorOffer, ProductCheckResult } from "../../shared/types";
import { Collapse, LabelPill, Money, SafeLink, Stock } from "./bits";
import { ArrowRight, Check, Chevron, Clock, External, Question } from "./icons";

const V: Record<ProductCheckResult["verdict"], { key: string; icon: ReactElement }> = {
  "Good deal": { key: "good", icon: <Check size={20} /> },
  Wait: { key: "wait", icon: <Clock size={20} /> },
  "Better elsewhere": { key: "better", icon: <ArrowRight size={20} /> },
  "Not enough data": { key: "unknown", icon: <Question size={20} /> },
};

const eff = (o: Offer) => o.totalCost ?? o.price!;

/**
 * The best offer the result itself counts as confirmed and buyable: same
 * variant (or another color when "Color is flexible" counted it), seller's own
 * page, not out of stock, not refurbished-vs-new. Display only.
 */
export function bestConfirmed(r: ProductCheckResult): Offer | OtherColorOffer | null {
  const candidates: Offer[] = [
    ...r.offers.filter(
      (o) =>
        o.label !== "verified on page" &&
        o.confirmed &&
        o.price !== null &&
        o.availability !== "out of stock" &&
        !o.issues.some((i) => /not comparable/.test(i)),
    ),
    ...r.otherColors.filter((o) => o.countsTowardVerdict && o.price !== null),
  ];
  return candidates.sort((a, b) => eff(a) - eff(b))[0] ?? null;
}

function firstSentence(t: string): string {
  const m = t.match(/^.*?[.!?](\s|$)/);
  return (m ? m[0] : t).trim();
}

export function VerdictCard({ result: r, pagePrice, pageCurrency }: { result: ProductCheckResult; pagePrice: number | null; pageCurrency: string | null }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const v = V[r.verdict];
  const best = bestConfirmed(r);
  const diff = best && pagePrice !== null ? pagePrice - eff(best) : null;
  const otherColor = best && "color" in best ? (best as OtherColorOffer).color : null;

  return (
    <section className="card verdict" data-v={v.key} aria-label="Verdict">
      <div className="verdict-label">
        <span className="verdict-icon" aria-hidden>
          {v.icon}
        </span>
        {r.verdict}
      </div>
      <p className="summary">{firstSentence(r.reasoning)}</p>
      {r.verdictNote && <p className="verdict-note">{r.verdictNote}</p>}

      {best ? (
        <div className="best">
          <div className="who">Best confirmed offer{otherColor ? ` · ${otherColor} (other color)` : ""}</div>
          <div className="what">
            {best.retailer}
            {best.seller && !best.retailer.toLowerCase().includes(best.seller.toLowerCase()) ? ` · sold by ${best.seller}` : ""}
          </div>
          <div className="row" style={{ flexWrap: "wrap", gap: "4px 8px" }}>
            <span className="amount">
              <Money value={eff(best)} currency={best.currency} />
            </span>
            {diff !== null && Math.abs(diff) >= 0.01 && (
              <span className={`savings ${diff > 0 ? "pos" : "neg"}`}>
                {diff > 0 ? "Save " : ""}
                <Money value={Math.abs(diff)} currency={best.currency ?? pageCurrency} />
                {diff > 0 ? " vs this page" : " more than this page"}
              </span>
            )}
          </div>
          <div className="row" style={{ gridColumn: 1, flexWrap: "wrap", gap: "4px 8px" }}>
            <LabelPill label={best.label} />
            <Stock availability={best.availability} detail={best.fulfillment} />
          </div>
          <div className="actions">
            <SafeLink href={best.url} className="secondary view-btn">
              View <External />
            </SafeLink>
          </div>
        </div>
      ) : (
        <p className="no-best">No competitor offer is confirmed and in stock for this exact item.</p>
      )}

      <button className="ghost" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)} style={{ alignSelf: "flex-start", fontSize: "var(--text-xs)", marginLeft: -8 }}>
        {open ? "Hide details" : "Full reasoning"} <Chevron size={14} />
      </button>
      <Collapse open={open} id={id}>
        <div style={{ display: "flex", flexDirection: "column", gap: 8, fontSize: "var(--text-sm)" }}>
          <p>{r.reasoning}</p>
          {r.historyNote && <p className="history">{r.historyNote}</p>}
        </div>
      </Collapse>
    </section>
  );
}

export function VerdictSkeleton() {
  return (
    <section className="card verdict" aria-busy="true" aria-label="Waiting for verdict">
      <div className="skel skel-big" />
      <div className="skel skel-line" style={{ width: "90%" }} />
      <div className="skel skel-line" style={{ width: "70%" }} />
      <div className="best">
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <div className="skel skel-line" style={{ width: 120 }} />
          <div className="skel skel-title" style={{ width: 90 }} />
        </div>
      </div>
    </section>
  );
}
