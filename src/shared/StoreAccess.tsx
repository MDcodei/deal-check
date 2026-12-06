import { useCallback, useEffect, useState } from "react";
import { getSettings, updateSettings } from "./storage";
import { originFor, storeFor } from "./storeDirectory";
import { registrableDomain } from "./checklist";

/** Permission pattern for a site: the directory's store host, else the whole domain. */
export function originForDomain(domain: string): string {
  const entry = storeFor(domain);
  return entry ? originFor(entry) : `https://*.${registrableDomain(`https://${domain}`) ?? domain}/*`;
}

export function useSiteAccess(origin: string) {
  const [has, setHas] = useState<boolean | null>(null);
  const refresh = useCallback(() => {
    chrome.permissions
      .contains({ origins: [origin] })
      .then(setHas)
      .catch(() => setHas(false));
  }, [origin]);
  useEffect(() => {
    refresh();
    chrome.permissions.onAdded.addListener(refresh);
    chrome.permissions.onRemoved.addListener(refresh);
    return () => {
      chrome.permissions.onAdded.removeListener(refresh);
      chrome.permissions.onRemoved.removeListener(refresh);
    };
  }, [refresh]);
  return has;
}

/** Must be called from a click (Chrome requires a user gesture). */
export async function requestSiteAccess(origin: string): Promise<boolean> {
  const granted = await chrome.permissions.request({ origins: [origin] });
  if (granted) {
    const host = origin.replace(/^https:\/\/(\*\.)?/, "").replace(/\/\*$/, "");
    const domain = registrableDomain(`https://${host}`) ?? host;
    const s = await getSettings();
    if (!s.retailers.includes(domain)) await updateSettings({ retailers: [...s.retailers, domain] });
  }
  return granted;
}

/**
 * "Allow DealAgent to read <site>" button. Renders nothing once access is held.
 */
export function AllowAccess({ origin, label, after }: { origin: string; label: string; after?: string }) {
  const has = useSiteAccess(origin);
  const [denied, setDenied] = useState(false);
  const [justGranted, setJustGranted] = useState(false);
  if (has === null) return null;
  if (justGranted) return <div className="status-ok small">Allowed. {after ?? "Run the check again to use it."}</div>;
  if (has) return null;
  return (
    <div>
      <button
        className="link small"
        onClick={async () => {
          const ok = await requestSiteAccess(origin);
          setJustGranted(ok);
          setDenied(!ok);
        }}
      >
        Allow DealAgent to read {label}
      </button>
      {denied && <span className="muted small"> (not allowed)</span>}
    </div>
  );
}
