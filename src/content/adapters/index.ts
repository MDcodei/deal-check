import type { ActionResponse, ShopAction } from "../../shared/shop/types";

export async function cartAction(_a: ShopAction): Promise<ActionResponse> {
  return { ok: false, code: "failed", error: "Add to cart isn't available yet." };
}
