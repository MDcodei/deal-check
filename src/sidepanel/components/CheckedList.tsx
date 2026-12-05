import { useEffect, useState } from "react";
import type { CheckedEntry, CheckedStatus } from "../../shared/types";
import { getSettings, updateSettings } from "../../shared/storage";
import { LabelPill, Money, SafeLink } from "./bits";

const STATUS_TEXT: Record<CheckedStatus, string> = {
  confirmed: "✓ price confirmed",
  unconfirmed: "~ unconfirmed price",
  blocked: "✕ blocked",
  not_permitted: "✕ not allowed yet",
  no_listing: "– no listing",
  not_sold: "– doesn't sell this",
  no_price: "– no price found",
  not_attempted: "! not attempted",
};

/** Every site the agent attempted (or was supposed to), with what happened. */
export function CheckedList({ entries }: { entries: CheckedEntry[] }) {
  if (!entries.length) return null;
  const coverage = entries.filter((e) => e.role !== "other");
  const done = coverage.filter((e) => e.status !== "not_attempted").length;
  return (
    <>
      <h3>
        Checked{" "}
        <span className="muted small">
          ({done}/{coverage.length} checklist sites attempted)
        </span>
      </h3>
      <table className="checked">
        <tbody>
          {entries.map((e, i) => (
            <tr key={i}>
              <td>
                <div className="site">{e.site}</div>
                {e.domain && <div className="muted small">{e.domain}</div>}
              </td>
              <td>
                <span className={`status st-${e.status}`}>{STATUS_TEXT[e.status]}</span>
                {e.price !== null && (
                  <div>
                    {e.url ? (
                      <SafeLink href={e.url}>
                        <Money value={e.price} currency={e.currency} />
                      </SafeLink>
                    ) : (
                      <Money value={e.price} currency={e.currency} />
                    )}{" "}
                    {e.label && <LabelPill label={e.label} />}
                  </div>
                )}
                <div className="muted small">{e.detail}</div>
                {e.domain && (e.status === "not_permitted" || (e.role === "manufacturer" && e.status !== "confirmed")) && (
                  <AllowAccess domain={e.domain} />
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

/**
 * Lets the user grant DealAgent read access to a site (e.g. a manufacturer's
 * store) so fetch_page can read it next time. Must run from a click.
 */
function AllowAccess({ domain }: { domain: string }) {
  const [state, setState] = useState<"checking" | "idle" | "granted" | "denied" | "already">("checking");
  useEffect(() => {
    chrome.permissions
      .contains({ origins: [`https://*.${domain}/*`] })
      .then((has) => setState(has ? "already" : "idle"))
      .catch(() => setState("idle"));
  }, [domain]);
  const allow = async () => {
    const granted = await chrome.permissions.request({ origins: [`https://*.${domain}/*`] });
    if (granted) {
      const s = await getSettings();
      if (!s.retailers.includes(domain)) await updateSettings({ retailers: [...s.retailers, domain] });
    }
    setState(granted ? "granted" : "denied");
  };
  if (state === "checking" || state === "already") return null;
  if (state === "granted") return <div className="status-ok small">Allowed. Run the check again to read {domain}.</div>;
  return (
    <div>
      <button className="link small" onClick={allow}>
        Allow DealAgent to read {domain}
      </button>
      {state === "denied" && <span className="muted small"> (not allowed)</span>}
    </div>
  );
}
