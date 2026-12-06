// The coverage checklist for product checks, plus domain helpers used to
// decide whether a price came from the seller's own site.

export interface ChecklistRetailer {
  key: string;
  name: string;
  domains: string[];
  /** Lowercase phrases that identify this retailer in a search query. */
  aliases: string[];
}

/** Checked in this order every run, after the manufacturer's own store. */
export const CHECKLIST: ChecklistRetailer[] = [
  { key: "amazon", name: "Amazon (sold by Amazon)", domains: ["amazon.com"], aliases: ["amazon"] },
  { key: "bestbuy", name: "Best Buy", domains: ["bestbuy.com"], aliases: ["best buy", "bestbuy"] },
  { key: "walmart", name: "Walmart", domains: ["walmart.com"], aliases: ["walmart"] },
  { key: "target", name: "Target", domains: ["target.com"], aliases: ["target.com", "target"] },
  { key: "bh", name: "B&H Photo", domains: ["bhphotovideo.com"], aliases: ["b&h", "bh photo", "bhphotovideo", "b and h"] },
  { key: "newegg", name: "Newegg", domains: ["newegg.com"], aliases: ["newegg"] },
  { key: "costco", name: "Costco", domains: ["costco.com"], aliases: ["costco"] },
  { key: "adorama", name: "Adorama", domains: ["adorama.com"], aliases: ["adorama"] },
];

/**
 * Price trackers, comparison engines and deal sites. Their prices are leads,
 * never confirmations. (Any page that isn't the seller's own domain is treated
 * the same way; this list only helps label and explain it.)
 */
export const TRACKER_DOMAINS = [
  "slickdeals.net",
  "camelcamelcamel.com",
  "keepa.com",
  "google.com",
  "pricespy.com",
  "pricespy.co.uk",
  "pricegrabber.com",
  "shopsavvy.com",
  "dealnews.com",
  "bensbargains.com",
  "9to5toys.com",
  "brickseek.com",
  "joinhoney.com",
  "klarna.com",
  "idealo.com",
  "shopping.com",
  "bizrate.com",
  "dealsea.com",
  "techbargains.com",
  "dealsfinders.com",
];

const MULTI_PART_TLDS = new Set(["co.uk", "com.au", "co.jp", "com.mx", "com.br", "co.nz", "co.in"]);

/** "www.electronics.sony.com" → "sony.com"; "amazon.co.uk" → "amazon.co.uk". */
export function registrableDomain(hostOrUrl: string): string | null {
  let host = hostOrUrl;
  try {
    if (/^https?:\/\//i.test(hostOrUrl)) host = new URL(hostOrUrl).hostname;
  } catch {
    return null;
  }
  host = host.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
  const parts = host.split(".");
  if (parts.length < 2) return null;
  const lastTwo = parts.slice(-2).join(".");
  if (MULTI_PART_TLDS.has(lastTwo) && parts.length >= 3) return parts.slice(-3).join(".");
  return lastTwo;
}

export function isTrackerDomain(urlOrHost: string): boolean {
  const d = registrableDomain(urlOrHost);
  return !!d && TRACKER_DOMAINS.includes(d);
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

export function checklistFor(urlOrHost: string): ChecklistRetailer | null {
  const d = registrableDomain(urlOrHost);
  return (d && CHECKLIST.find((c) => c.domains.includes(d))) || null;
}

export function checklistByName(name: string): ChecklistRetailer | null {
  const n = norm(name);
  return (
    CHECKLIST.find((c) => c.aliases.some((a) => n.includes(norm(a))) || n.includes(norm(c.domains[0].split(".")[0]))) ??
    null
  );
}

/**
 * Is `url` on the seller's own site? Uses the checklist domains, an explicit
 * manufacturer domain, or (for other sellers) the seller name matching the
 * domain's main label, e.g. "Crutchfield" ↔ crutchfield.com.
 */
export function isSellersOwnDomain(url: string, sellerName: string, manufacturerDomain: string | null): boolean {
  const d = registrableDomain(url);
  if (!d || isTrackerDomain(d)) return false;
  const listed = checklistByName(sellerName);
  if (listed) return listed.domains.includes(d);
  if (manufacturerDomain && registrableDomain(manufacturerDomain) === d) return true;
  const label = norm(d.split(".")[0]);
  const seller = norm(sellerName);
  return label.length >= 3 && seller.length >= 3 && (seller.includes(label) || label.includes(seller));
}

/** Does a search query target this site (by alias or domain)? */
export function queryMentions(query: string, aliases: string[], domains: string[]): boolean {
  const q = ` ${query.toLowerCase().replace(/\s+/g, " ")} `;
  return (
    domains.some((d) => q.includes(d)) ||
    aliases.some((a) => new RegExp(`(^|[^a-z0-9])${a.replace(/[.*+?^${}()|[\]\\&]/g, "\\$&")}([^a-z0-9]|$)`).test(q))
  );
}
