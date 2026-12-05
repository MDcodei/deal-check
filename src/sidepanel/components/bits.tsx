import type { PriceLabel } from "../../shared/types";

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

const PILL_CLASS: Record<PriceLabel, string> = {
  "verified on page": "pill pill-verified",
  "fetched from retailer page": "pill pill-fetched",
  "from third-party tracker": "pill pill-tracker",
  "from search snippet": "pill pill-snippet",
};

export function LabelPill({ label }: { label: PriceLabel }) {
  return <span className={PILL_CLASS[label]}>{label}</span>;
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** Only render http(s) links that came from the agent. */
export function SafeLink({ href, children }: { href: string; children: React.ReactNode }) {
  const ok = /^https?:\/\//i.test(href);
  if (!ok) return <span>{children}</span>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}
