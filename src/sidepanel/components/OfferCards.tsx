import { useId, useState } from "react";
import type { Offer } from "../../shared/types";
import { Collapse, ConfirmBadge, LabelPill, Money, SafeLink, Stock, hostOf } from "./bits";
import { Chevron, External } from "./icons";
import { AddToCartButton } from "./AddToCartButton";

const rank = (o: Offer) =>
  o.confirmed && o.label !== "verified on page" && o.availability !== "out of stock" && !o.issues.some((i) => /not comparable/.test(i))
    ? 0
    : o.label === "verified on page"
      ? 1
      : o.confirmed
        ? 2
        : 3;
const priceOf = (o: Offer) => o.totalCost ?? o.price ?? Infinity;

export function OfferCards({ offers, productTitle }: { offers: Offer[]; productTitle: string }) {
  if (!offers.length) return <p className="card empty">No comparable offers could be found and confirmed.</p>;
  const sorted = [...offers].sort((a, b) => rank(a) - rank(b) || priceOf(a) - priceOf(b));
  return (
    <section className="section" aria-label="Offers">
      <div className="section-head">
        <h2>Offers</h2>
        <span className="muted small">{offers.length} found · best first</span>
      </div>
      <div className="offers">
        {sorted.map((o, i) => (
          <OfferCard key={i} offer={o} productTitle={productTitle} />
        ))}
      </div>
    </section>
  );
}

function OfferCard({ offer: o, productTitle }: { offer: Offer; productTitle: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const isPage = o.label === "verified on page";
  return (
    <article className="card offer">
      <button className="offer-head" aria-expanded={open} aria-controls={id} onClick={() => setOpen((x) => !x)}>
        <span>
          <span className="offer-name">
            {o.retailer}
            {isPage && <span className="badge badge-muted">This page</span>}
          </span>
          {o.seller && !o.retailer.toLowerCase().includes(o.seller.toLowerCase()) && (
            <span className="offer-seller">sold by {o.seller}</span>
          )}
        </span>
        <span className="offer-price">
          {o.price !== null ? <Money value={o.price} currency={o.currency} /> : <span className="muted">No price</span>}
          {o.totalCost !== null && o.shipping !== 0 && (
            <span className="sub">
              total <Money value={o.totalCost} currency={o.currency} />
            </span>
          )}
        </span>
        <span className="offer-chips">
          {o.variant && <span className="badge">{o.variant}</span>}
          {o.condition && o.condition !== "new" && <span className="badge badge-warn">{o.condition}</span>}
          <Stock availability={o.availability} />
          <LabelPill label={o.label} />
          {!isPage && o.price !== null && <ConfirmBadge confirmed={o.confirmed} />}
          <span style={{ marginLeft: "auto" }}>
            <Chevron />
          </span>
        </span>
      </button>
      {o.price !== null && (
        <div className="offer-cart">
          <AddToCartButton url={o.url} compact expected={{ title: productTitle, variant: o.variant, price: o.price, seller: o.seller }} />
        </div>
      )}
      <Collapse open={open} id={id}>
        <div className="offer-body">
          <dl className="kv">
            {o.price !== null && (
              <>
                <dt>Verified</dt>
                <dd>{o.verifiedBy}</dd>
              </>
            )}
            <dt>Shipping</dt>
            <dd>{o.shipping === null ? "not stated" : o.shipping === 0 ? "free (stated)" : <Money value={o.shipping} currency={o.currency} />}</dd>
            {o.fulfillment && (
              <>
                <dt>Delivery</dt>
                <dd>{o.fulfillment}</dd>
              </>
            )}
            <dt>Stock from</dt>
            <dd>{o.stockSource === "page data" ? "the store's page data" : o.stockSource === "page text" ? "the page's text" : o.stockSource === "agent" ? "the agent's reading" : "not readable"}</dd>
          </dl>
          {o.issues.length > 0 && (
            <ul className="issues">
              {o.issues.map((x, i) => (
                <li key={i}>{x}</li>
              ))}
            </ul>
          )}
          {o.note && <p>{o.note}</p>}
          <div className="row" style={{ flexWrap: "wrap" }}>
            <SafeLink href={o.url}>
              Open source on {hostOf(o.url)} <External />
            </SafeLink>
          </div>
        </div>
      </Collapse>
    </article>
  );
}
