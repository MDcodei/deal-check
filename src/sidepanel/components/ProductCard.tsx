import type { ExtractedProduct } from "../../shared/types";
import { Money, LabelPill } from "./bits";

export function ProductCard({ product }: { product: ExtractedProduct }) {
  const p = product;
  return (
    <section className="card">
      <div className="muted small">{p.hostname}</div>
      <h2 className="product-title">{p.title ?? "Untitled product"}</h2>
      {p.price !== null ? (
        <div className="price-row">
          <span className="price">
            <Money value={p.price} currency={p.currency} />
          </span>
          <LabelPill label="verified on page" />
          {p.wasPrice !== null && (
            <span className="muted small">
              page says was <s><Money value={p.wasPrice} currency={p.currency} /></s>
            </span>
          )}
        </div>
      ) : (
        <div className="notice">No price found on this page. DealAgent won't guess one.</div>
      )}
      <dl className="facts">
        {p.seller && (
          <>
            <dt>Seller</dt>
            <dd>{p.seller}</dd>
          </>
        )}
        {p.condition && p.condition !== "new" && (
          <>
            <dt>Condition</dt>
            <dd className="warn-text">{p.condition}</dd>
          </>
        )}
        {p.availability && (
          <>
            <dt>Availability</dt>
            <dd>{p.availability.replace(/([a-z])([A-Z])/g, "$1 $2")}</dd>
          </>
        )}
        {p.priceSource && (
          <>
            <dt>Read from</dt>
            <dd className="muted">{SOURCE_LABEL[p.priceSource]}</dd>
          </>
        )}
      </dl>
      {p.notes.length > 0 && (
        <ul className="notes">
          {p.notes.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

const SOURCE_LABEL = {
  "json-ld": "structured product data",
  microdata: "structured product data",
  meta: "page meta tags",
  dom: "the displayed price",
} as const;
