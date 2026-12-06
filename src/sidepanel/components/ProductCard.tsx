import { useState } from "react";
import type { ExtractedProduct } from "../../shared/types";
import { availabilityOfPage } from "./stock";
import { LabelPill, Money, Stock } from "./bits";
import { AddToCartButton } from "./AddToCartButton";
import { colorFromTitle } from "./stock";

export function ProductCard({ product: p }: { product: ExtractedProduct }) {
  const [imgOk, setImgOk] = useState(true);
  const showImg = !!p.image && imgOk;
  return (
    <section className="card" aria-label="Product on this page">
      <div className={`product${showImg ? "" : " no-image"}`}>
        {showImg && <img className="product-img" src={p.image!} alt="" onError={() => setImgOk(false)} />}
        <div>
          <div className="product-host">{p.hostname}</div>
          <h1 className="product-name" title={p.title ?? undefined}>
            {p.title ?? "Untitled product"}
          </h1>
          {p.price !== null ? (
            <div className="product-price">
              <span className="amount">
                <Money value={p.price} currency={p.currency} />
              </span>
              {p.wasPrice !== null && (
                <span className="was">
                  page says was <s><Money value={p.wasPrice} currency={p.currency} /></s>
                </span>
              )}
              <LabelPill label="verified on page" />
            </div>
          ) : (
            <p className="small warn-text">No price found on this page. DealAgent won't guess one.</p>
          )}
          <div className="meta-line">
            {p.seller && <span>Sold by {p.seller}</span>}
            <Stock availability={availabilityOfPage(p.availability)} />
            {p.condition && p.condition !== "new" && <span className="warn-text">{p.condition}</span>}
          </div>
        </div>
      </div>
      {p.price !== null && (
        <div className="product-cart">
          <AddToCartButton url={p.canonicalUrl ?? p.url} expected={{ title: p.title ?? "", variant: colorFromTitle(p.title), price: p.price, seller: p.seller }} />
        </div>
      )}
      {p.notes.length > 0 && (
        <ul className="small muted" style={{ margin: "8px 0 0", paddingLeft: 16 }}>
          {p.notes.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function ProductSkeleton() {
  return (
    <section className="card" aria-busy="true" aria-label="Reading this page">
      <div className="product">
        <div className="skel skel-img" />
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div className="skel skel-line" style={{ width: "30%" }} />
          <div className="skel skel-title" style={{ width: "90%" }} />
          <div className="skel skel-title" style={{ width: "60%" }} />
          <div className="skel skel-line" style={{ width: "40%" }} />
        </div>
      </div>
    </section>
  );
}
