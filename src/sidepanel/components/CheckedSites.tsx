import { useState } from "react";
import type { CheckedEntry, CheckedStatus } from "../../shared/types";
import { AllowAccess, originForDomain } from "../../shared/StoreAccess";
import { Disclosure, LabelPill, Money, SafeLink } from "./bits";

const STATUS: Record<CheckedStatus, { text: string; icon: string; cls: string }> = {
  confirmed: { text: "Price confirmed", icon: "✓", cls: "si-ok" },
  unconfirmed: { text: "Unconfirmed price", icon: "~", cls: "si-warn" },
  blocked: { text: "Blocked", icon: "✕", cls: "si-bad" },
  not_permitted: { text: "Not allowed yet", icon: "✕", cls: "si-bad" },
  no_listing: { text: "No listing (store says not found)", icon: "–", cls: "si-muted" },
  not_located: { text: "Couldn't locate", icon: "?", cls: "si-warn" },
  not_sold: { text: "Doesn't sell this", icon: "–", cls: "si-muted" },
  no_price: { text: "No price found", icon: "–", cls: "si-muted" },
  not_attempted: { text: "Not attempted", icon: "!", cls: "si-bad" },
};

export function CheckedSites({ entries }: { entries: CheckedEntry[] }) {
  if (!entries.length) return null;
  const coverage = entries.filter((e) => e.role !== "other");
  const attempted = coverage.filter((e) => e.status !== "not_attempted").length;
  const count = (s: CheckedStatus[]) => entries.filter((e) => s.includes(e.status)).length;
  const ok = count(["confirmed"]);
  const bad = count(["blocked", "not_permitted", "not_attempted"]);
  const unsure = count(["not_located", "unconfirmed"]);
  return (
    <Disclosure
      title={`Checked ${attempted}/${coverage.length} sites`}
      aside={
        <span className="counts" aria-label={`${ok} confirmed, ${unsure} uncertain, ${bad} blocked or missing`}>
          <span className="status-ok">✓{ok}</span>
          <span className="warn-text">?{unsure}</span>
          <span className="status-err">✕{bad}</span>
        </span>
      }
    >
      <ul className="rows">
        {entries.map((e, i) => (
          <Row key={i} e={e} />
        ))}
      </ul>
    </Disclosure>
  );
}

function Row({ e }: { e: CheckedEntry }) {
  const [full, setFull] = useState(false);
  const s = STATUS[e.status];
  return (
    <li>
      <span className={`status-icon ${s.cls}`} aria-hidden>
        {s.icon}
      </span>
      <span>
        <span className="name">{e.site}</span>
        <span className="muted small"> · {s.text}</span>
      </span>
      <span className="right">
        {e.price !== null &&
          (e.url ? (
            <SafeLink href={e.url}>
              <Money value={e.price} currency={e.currency} />
            </SafeLink>
          ) : (
            <Money value={e.price} currency={e.currency} />
          ))}
      </span>
      {e.label && (
        <span className="sub">
          <LabelPill label={e.label} />
        </span>
      )}
      <span
        className="detail"
        data-full={full}
        role="button"
        tabIndex={0}
        aria-expanded={full}
        title={full ? undefined : "Show full detail"}
        onClick={() => setFull((f) => !f)}
        onKeyDown={(ev) => {
          if (ev.key === "Enter" || ev.key === " ") {
            ev.preventDefault();
            setFull((f) => !f);
          }
        }}
      >
        {e.detail}
      </span>
      {e.domain && (e.status === "not_permitted" || (e.role === "manufacturer" && e.status !== "confirmed")) && (
        <span className="sub">
          <AllowAccess origin={originForDomain(e.domain)} label={e.domain} />
        </span>
      )}
    </li>
  );
}
