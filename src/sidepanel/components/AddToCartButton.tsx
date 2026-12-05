import { useEffect, useState } from "react";
import { retailerForUrl } from "../../shared/shop/retailers";
import type { CartExpectation, CartOutcome } from "../../shared/shop/types";
import { getSettings } from "../../shared/storage";

/**
 * Add to cart for one offer, run by DealAgent's adapter in your browser.
 * Your click is the approval. Always available when the store is supported,
 * even if the verdict says "Better elsewhere": your choice wins.
 */
export function AddToCartButton({ url, expected, compact }: { url: string; expected: CartExpectation; compact?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState<"ok" | "off" | "amazon_off" | "unsupported" | null>(null);
  const r = retailerForUrl(url);
  useEffect(() => {
    getSettings().then((s) =>
      setState(!r ? "unsupported" : !s.shop.addToCart ? "off" : r.id === "amazon" && !s.shop.amazonEnabled ? "amazon_off" : "ok"),
    );
  }, [r]);
  if (state === null || state === "unsupported" || state === "off") return null;
  if (state === "amazon_off")
    return <span className="small muted" title="Turn on Amazon in Settings (Amazon may block or challenge automation)">Add to cart: Amazon is off in Settings</span>;
  const go = async () => {
    setBusy(true);
    try {
      (await chrome.runtime.sendMessage({ type: "CART_ADD", productUrl: url, quantity: 1, expected })) as CartOutcome;
    } finally {
      setBusy(false); // the outcome card at the top of the panel shows the result
    }
  };
  return (
    <button
      className={compact ? "secondary cart-btn sm" : "secondary cart-btn"}
      onClick={go}
      disabled={busy}
      title={`Opens ${r!.name} in a tab, checks the color, price, seller and stock, adds it, then verifies the cart. Stops at the cart.`}
    >
      {busy ? "Adding…" : `Add to cart${compact ? "" : ` at ${r!.name}`}`}
    </button>
  );
}
