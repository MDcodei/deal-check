import { AllowAccess, useSiteAccess } from "../../shared/StoreAccess";
import { manufacturerStoreForProduct, originFor, type StoreEntry } from "../../shared/storeDirectory";

/**
 * Before a check: if the product's brand has an official store DealAgent
 * knows but can't read yet, offer to allow it so the store's own price can be
 * confirmed (Anthropic's fetcher is refused by some stores, e.g. Sony's).
 */
export function BrandStoreAccess({ product }: { product: { brand: string | null; title: string | null } }) {
  const store = manufacturerStoreForProduct(product);
  return store ? <Prompt store={store} /> : null;
}

function Prompt({ store }: { store: StoreEntry }) {
  const origin = originFor(store);
  const has = useSiteAccess(origin);
  if (has !== false) return null;
  return (
    <div className="notice small">
      DealAgent can't read {store.name}'s official store ({store.host}) yet, so it can't confirm {store.name}'s own price.
      <AllowAccess origin={origin} label={store.host} after="The next check will include it." />
    </div>
  );
}
