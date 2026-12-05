import type { CheckedEntry, CheckedStatus } from "../../shared/types";
import { AllowAccess, originForDomain } from "../../shared/StoreAccess";
import { LabelPill, Money, SafeLink } from "./bits";

const STATUS_TEXT: Record<CheckedStatus, string> = {
  confirmed: "✓ price confirmed",
  unconfirmed: "~ unconfirmed price",
  blocked: "✕ blocked",
  not_permitted: "✕ not allowed yet",
  no_listing: "– no listing (store says not found)",
  not_located: "? couldn't locate",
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
                  <AllowAccess origin={originForDomain(e.domain)} label={e.domain} />
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
