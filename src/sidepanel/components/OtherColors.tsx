import type { OtherColorOffer } from "../../shared/types";
import { Disclosure, LabelPill, Money, SafeLink, Stock, Swatch } from "./bits";

export function OtherColors({ offers, flexible }: { offers: OtherColorOffer[]; flexible: boolean }) {
  if (!offers.length) return null;
  const priced = offers.filter((o) => o.price !== null && o.colorConfirmed);
  const low = priced.length ? Math.min(...priced.map((o) => o.price!)) : null;
  return (
    <Disclosure
      title="Other colors"
      aside={
        <span>
          {offers.length}
          {low !== null && (
            <>
              {" "}· from <Money value={low} currency={priced[0].currency} />
            </>
          )}
        </span>
      }
    >
      <p className="small muted" style={{ marginBottom: 8 }}>
        {flexible
          ? "Color is flexible is on: confirmed, in-stock colors count toward the verdict."
          : "Same model, other colors. Not counted in the verdict for the color you're viewing."}
      </p>
      <ul className="rows">
        {offers.map((o, i) => (
          <li key={i}>
            <Swatch name={o.color} />
            <span>
              <span className="name">{o.color}</span> <span className="muted small">· {o.retailer}</span>
            </span>
            <span className="right">
              {o.price !== null ? (
                <SafeLink href={o.url}>
                  <Money value={o.price} currency={o.currency} />
                </SafeLink>
              ) : (
                <span className="muted">no price</span>
              )}
            </span>
            <span className="sub row" style={{ flexWrap: "wrap", gap: "4px 8px" }}>
              <Stock availability={o.availability} detail={o.fulfillment} />
              <LabelPill label={o.label} />
              <span className={`badge ${o.colorConfirmed ? "badge-ok" : "badge-muted"}`}>
                {o.colorConfirmed ? "Confirmed for this color" : "Unconfirmed"}
              </span>
              {o.countsTowardVerdict && <span className="badge badge-fetched">Counted (color flexible)</span>}
            </span>
            <span className="detail" title={o.verifiedBy}>
              {o.verifiedBy}
            </span>
          </li>
        ))}
      </ul>
    </Disclosure>
  );
}
