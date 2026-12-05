import type { AddToCartRequest } from "./loop";
import type { CartOutcome } from "../../shared/shop/types";
import { retailerForUrl } from "../../shared/shop/retailers";

export async function addToCart(req: AddToCartRequest, _onStep: (t: string) => void): Promise<CartOutcome> {
  const r = retailerForUrl(req.productUrl)!;
  return {
    status: "failed", retailer: r.id, retailerName: r.name, productUrl: req.productUrl, cartUrl: r.cartUrl,
    message: "Add to cart isn't available yet.", diffs: [], line: null, verified: false, at: Date.now(),
  };
}
