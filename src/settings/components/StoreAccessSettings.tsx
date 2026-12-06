import { AllowAccess, useSiteAccess } from "../../shared/StoreAccess";
import { MANUFACTURER_STORES, RETAILER_STORES, originFor, type StoreEntry } from "../../shared/storeDirectory";

/**
 * Which stores DealAgent may read directly from your browser. Retailers on the
 * coverage checklist are granted at install; manufacturer stores are optional.
 */
export function StoreAccessSettings() {
  return (
    <section>
      <h2>Store access</h2>
      <p className="muted small">
        DealAgent reads store pages directly from your browser (no cookies sent) to confirm prices. It can only read sites
        you allow here. When a store blocks it, DealAgent falls back to Anthropic's fetcher.
      </p>
      <h3>Checklist retailers</h3>
      <ul className="plain">
        {RETAILER_STORES.map((s) => (
          <Row key={s.key} store={s} />
        ))}
      </ul>
      <h3>Manufacturer stores</h3>
      <p className="muted small">Allow the brands you shop so their own prices can be confirmed.</p>
      <ul className="plain">
        {MANUFACTURER_STORES.map((s) => (
          <Row key={s.key} store={s} removable />
        ))}
      </ul>
    </section>
  );
}

function Row({ store, removable }: { store: StoreEntry; removable?: boolean }) {
  const origin = originFor(store);
  const has = useSiteAccess(origin);
  return (
    <li>
      <strong>{store.name}</strong> <span className="muted small">{store.host}</span>{" "}
      {has === true && <span className="status-ok small">✓ allowed</span>}
      {has === true && removable && (
        <button className="link small" onClick={() => chrome.permissions.remove({ origins: [origin] })}>
          remove
        </button>
      )}
      {has === false && <AllowAccess origin={origin} label={store.host} after="" />}
    </li>
  );
}
