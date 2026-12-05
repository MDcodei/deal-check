import { useId, useState, type ReactNode } from "react";
import type { Availability, PriceLabel } from "../../shared/types";
import { Chevron } from "./icons";

export function Money({ value, currency }: { value: number; currency: string | null }) {
  if (!currency) return <>{value.toFixed(2)} (currency not stated)</>;
  try {
    return <>{new Intl.NumberFormat(undefined, { style: "currency", currency }).format(value)}</>;
  } catch {
    return (
      <>
        {value.toFixed(2)} {currency}
      </>
    );
  }
}

// Short, honest badge text; the exact label is in the tooltip and for screen readers.
const LABEL: Record<PriceLabel, { text: string; cls: string }> = {
  "verified on page": { text: "Verified on page", cls: "badge badge-verified" },
  "fetched from retailer page": { text: "Seller's own page", cls: "badge badge-fetched" },
  "from third-party tracker": { text: "Third-party tracker", cls: "badge badge-tracker" },
  "from search snippet": { text: "Search snippet", cls: "badge badge-snippet" },
};

export function LabelPill({ label }: { label: PriceLabel }) {
  const l = LABEL[label];
  return (
    <span className={l.cls} title={`Price label: ${label}`} aria-label={`price ${label}`}>
      {l.text}
    </span>
  );
}

export function ConfirmBadge({ confirmed, text }: { confirmed: boolean; text?: string }) {
  return confirmed ? (
    <span className="badge badge-ok">{text ?? "Confirmed"}</span>
  ) : (
    <span className="badge badge-muted">{text ?? "Unconfirmed"}</span>
  );
}

const STOCK: Record<Availability, { text: string; dot: string }> = {
  "in stock": { text: "In stock", dot: "dot-ok" },
  "limited stock": { text: "Limited stock", dot: "dot-warn" },
  "pickup only": { text: "Pickup only", dot: "dot-warn" },
  preorder: { text: "Preorder", dot: "dot-warn" },
  "out of stock": { text: "Out of stock", dot: "dot-bad" },
  unknown: { text: "Stock not readable from the page", dot: "dot-muted" },
};

export function Stock({ availability, detail }: { availability: Availability; detail?: string | null }) {
  const s = STOCK[availability];
  const extra = detail && detail.toLowerCase() !== availability ? ` · ${detail}` : "";
  return (
    <span className="stock">
      <span className={`dot ${s.dot}`} aria-hidden />
      {s.text}
      {extra}
    </span>
  );
}

const SWATCH: [RegExp, string][] = [
  [/black|midnight black|graphite|charcoal/i, "#1f1f22"],
  [/white|starlight|cream/i, "#f5f5f2"],
  [/silver|platinum|gray|grey|titanium/i, "#c3c5c9"],
  [/pink|rose/i, "#e7b7c4"],
  [/blue|navy|midnight/i, "#2f4a7a"],
  [/red/i, "#c0392b"],
  [/green/i, "#3f7d4e"],
  [/gold|sand|beige/i, "#d8c39a"],
  [/purple|plum/i, "#6d4c7d"],
];

export function Swatch({ name }: { name: string }) {
  const c = SWATCH.find(([re]) => re.test(name))?.[1];
  return <span className="swatch" style={{ background: c ?? "transparent" }} aria-hidden />;
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** Only render http(s) links that came from the agent. */
export function SafeLink({ href, children, className }: { href: string; children: ReactNode; className?: string }) {
  if (!/^https?:\/\//i.test(href)) return <span className={className}>{children}</span>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={className}>
      {children}
    </a>
  );
}

/** Animated, keyboard-accessible expand/collapse. Hidden content is inert. */
export function Collapse({ open, id, children }: { open: boolean; id?: string; children: ReactNode }) {
  return (
    <div className="collapse" data-open={open} id={id} inert={!open}>
      <div>{children}</div>
    </div>
  );
}

/** A card whose header row toggles a collapsible body. */
export function Disclosure({
  title,
  aside,
  icon,
  defaultOpen = false,
  children,
}: {
  title: ReactNode;
  aside?: ReactNode;
  icon?: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  return (
    <section className="card disclosure">
      <button className="disclosure-btn" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
        {icon}
        <span className="title">{title}</span>
        <span className="aside">
          {aside}
          <Chevron />
        </span>
      </button>
      <Collapse open={open} id={id}>
        <div className="collapse-inner">{children}</div>
      </Collapse>
    </section>
  );
}
