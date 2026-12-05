// Validates the agent's final structured output and enforces the evidence
// rules in code, so the UI never renders a price whose label we can't back up,
// and coverage is reported from what the extension actually saw happen.

import {
  CHECKLIST,
  checklistByName,
  isSellersOwnDomain,
  isTrackerDomain,
  queryMentions,
  registrableDomain,
} from "../../shared/checklist";
import type {
  AgentResult,
  CheckedEntry,
  CheckedStatus,
  ExtractedProduct,
  Offer,
  PriceLabel,
  PriceObservation,
  Preferences,
  ProductCheckResult,
  ResearchResult,
  Verdict,
} from "../../shared/types";

export class ValidationError extends Error {
  constructor(readonly problems: string[]) {
    super(`Result failed validation: ${problems.join("; ")}`);
  }
}

export interface FetchAttempt {
  url: string;
  domain: string | null;
  tool: "fetch_page" | "web_fetch";
  ok: boolean;
  /** e.g. "refused", "blocked", "not_permitted", "url_not_allowed". */
  errorKind: string | null;
}

export interface Evidence {
  page: ExtractedProduct | null;
  prefs: Preferences;
  /** urlKeys whose content was actually read this run. */
  fetchedUrls: Set<string>;
  /** urlKeys that appeared in web search results this run. */
  searchUrls: Set<string>;
  searchQueries: string[];
  fetchAttempts: FetchAttempt[];
  /** Price history read from storage before the run (product checks). */
  history: PriceObservation[] | null;
  thorough: boolean;
}

const LABELS: PriceLabel[] = [
  "verified on page",
  "fetched from retailer page",
  "from third-party tracker",
  "from search snippet",
];
const LABEL_STRENGTH: Record<PriceLabel, number> = {
  "verified on page": 3,
  "fetched from retailer page": 2,
  "from third-party tracker": 1,
  "from search snippet": 0,
};
const VERDICTS: Verdict[] = ["Good deal", "Wait", "Better elsewhere", "Not enough data"];
const OUTCOMES = ["price_found", "blocked", "no_listing", "not_sold", "no_price", "not_attempted"];

/** host (no www) + path (no trailing slash), lowercased. Query/hash ignored. */
export function urlKey(u: string): string | null {
  try {
    const x = new URL(u);
    if (x.protocol !== "https:" && x.protocol !== "http:") return null;
    return `${x.hostname.replace(/^www\./, "")}${x.pathname.replace(/\/+$/, "")}`.toLowerCase();
  } catch {
    return null;
  }
}

// --- Shape checks ----------------------------------------------------------

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string";
const isNumOrNull = (v: unknown) => v === null || (typeof v === "number" && Number.isFinite(v));
const isStrOrNull = (v: unknown) => v === null || typeof v === "string";

function checkOffer(o: unknown, path: string, problems: string[]): o is Obj {
  if (!isObj(o)) return problems.push(`${path} is not an object`), false;
  if (!isStr(o.retailer) || !o.retailer.trim()) problems.push(`${path}.retailer missing`);
  if (!isNumOrNull(o.price) || (typeof o.price === "number" && o.price <= 0)) problems.push(`${path}.price invalid`);
  if (!isNumOrNull(o.shipping) || (typeof o.shipping === "number" && o.shipping < 0)) problems.push(`${path}.shipping invalid`);
  if (!isStrOrNull(o.currency)) problems.push(`${path}.currency invalid`);
  if (!isStr(o.url) || !urlKey(o.url)) problems.push(`${path}.url is not a valid http(s) URL`);
  if (!LABELS.includes(o.label as PriceLabel)) problems.push(`${path}.label invalid`);
  for (const k of ["seller", "condition", "note"]) if (!isStrOrNull(o[k])) problems.push(`${path}.${k} invalid`);
  return true;
}

function checkStrArray(v: unknown, path: string, problems: string[]) {
  if (!Array.isArray(v) || !v.every(isStr)) problems.push(`${path} must be an array of strings`);
}

export function validateShape(toolName: string, input: unknown): void {
  const problems: string[] = [];
  if (!isObj(input)) throw new ValidationError(["result is not an object"]);
  if (toolName === "submit_product_check") {
    if (!VERDICTS.includes(input.verdict as Verdict)) problems.push("verdict invalid");
    if (!isStr(input.reasoning) || !input.reasoning.trim()) problems.push("reasoning missing");
    if (!Array.isArray(input.offers)) problems.push("offers must be an array");
    else input.offers.forEach((o, i) => checkOffer(o, `offers[${i}]`, problems));
    checkStrArray(input.warnings, "warnings", problems);
    const m = input.manufacturer;
    if (!isObj(m) || !isStr(m.name) || !isStrOrNull(m.domain)) problems.push("manufacturer must be {name, domain}");
    if (!Array.isArray(input.coverage)) problems.push("coverage must be an array");
    else
      input.coverage.forEach((c, i) => {
        if (!isObj(c) || !isStr(c.site) || !OUTCOMES.includes(c.outcome as string) || !isNumOrNull(c.price) || !isStr(c.note))
          problems.push(`coverage[${i}] invalid`);
      });
  } else if (toolName === "submit_research") {
    if (!isStr(input.summary) || !input.summary.trim()) problems.push("summary missing");
    if (!Array.isArray(input.picks)) problems.push("picks must be an array");
    else
      input.picks.forEach((p, i) => {
        if (!isObj(p)) return problems.push(`picks[${i}] is not an object`);
        if (!Number.isInteger(p.rank)) problems.push(`picks[${i}].rank invalid`);
        if (!isStr(p.name)) problems.push(`picks[${i}].name missing`);
        if (!isStr(p.why)) problems.push(`picks[${i}].why missing`);
        if (!Array.isArray(p.offers)) problems.push(`picks[${i}].offers must be an array`);
        else p.offers.forEach((o, j) => checkOffer(o, `picks[${i}].offers[${j}]`, problems));
      });
    checkStrArray(input.caveats, "caveats", problems);
    if (!Array.isArray(input.sources) || !input.sources.every((s) => isObj(s) && isStr(s.title) && isStr(s.url)))
      problems.push("sources must be an array of {title, url}");
  } else {
    problems.push(`unknown result tool ${toolName}`);
  }
  if (problems.length) throw new ValidationError(problems);
}

// --- Offers: labels, totals, preference filters ------------------------------

const norm = (s: string) => s.toLowerCase().replace(/^www\./, "").replace(/\.(com|net|co\.uk|ca)$/, "").replace(/[^a-z0-9]/g, "");

function matchesAny(retailer: string, url: string, names: string[]): boolean {
  const r = norm(retailer);
  const h = norm(registrableDomain(url) ?? "");
  return names.some((n) => {
    const k = norm(n);
    return k.length > 1 && (r.includes(k) || h === k || h.includes(k));
  });
}

function isMarketplaceSeller(o: Offer): boolean {
  if (!o.seller) return false;
  const s = norm(o.seller);
  const r = norm(o.retailer);
  return !(s.includes(r) || r.includes(s));
}

function pageKeys(ev: Evidence): Set<string> {
  return new Set([ev.page?.canonicalUrl, ev.page?.url].map((u) => (u ? urlKey(u) : null)).filter(Boolean) as string[]);
}

/**
 * The strongest label the evidence supports for this price, or null if the
 * source URL was never seen this run. The final label is the weaker of this
 * and what the agent claimed — labels are never upgraded.
 */
function supportedLabel(o: Offer, ev: Evidence, mfrDomain: string | null): PriceLabel | null {
  const key = urlKey(o.url);
  if (!key) return null;
  if (pageKeys(ev).has(key)) {
    const p = ev.page?.price;
    return p != null && o.price !== null && Math.abs(p - o.price) < 0.005 ? "verified on page" : null;
  }
  const read = ev.fetchedUrls.has(key);
  if (read) return isSellersOwnDomain(o.url, o.retailer, mfrDomain) ? "fetched from retailer page" : "from third-party tracker";
  if (ev.searchUrls.has(key)) return "from search snippet";
  return null;
}

function enforceOffers(raw: Obj[], ev: Evidence, notes: string[], mfrDomain: string | null): Offer[] {
  const out: Offer[] = [];
  let hiddenAvoided = 0;
  let hiddenMarketplace = 0;

  for (const r of raw) {
    const o: Offer = {
      retailer: String(r.retailer).trim(),
      price: (r.price as number | null) ?? null,
      currency: (r.currency as string | null) ?? null,
      shipping: (r.shipping as number | null) ?? null,
      totalCost: null,
      url: String(r.url),
      label: r.label as PriceLabel,
      seller: (r.seller as string | null) ?? null,
      condition: (r.condition as string | null) ?? null,
      note: (r.note as string | null) ?? null,
    };

    if (matchesAny(o.retailer, o.url, ev.prefs.avoidedRetailers)) {
      hiddenAvoided++;
      continue;
    }
    if (ev.prefs.avoidMarketplaceSellers && isMarketplaceSeller(o)) {
      hiddenMarketplace++;
      continue;
    }

    if (o.price !== null) {
      const allowed = supportedLabel(o, ev, mfrDomain);
      if (allowed === null) {
        o.price = null;
        o.note = [o.note, "price removed: its source wasn't read or seen in search results this run"].filter(Boolean).join("; ");
      } else if (allowed === "verified on page" || LABEL_STRENGTH[allowed] < LABEL_STRENGTH[o.label]) {
        // The viewed page's own price always carries its canonical label.
        o.label = allowed;
      }
    }
    o.totalCost = o.price !== null && o.shipping !== null ? Math.round((o.price + o.shipping) * 100) / 100 : null;
    out.push(o);
  }
  if (hiddenAvoided) notes.push(`Hid ${hiddenAvoided} offer(s) from retailers you avoid.`);
  if (hiddenMarketplace) notes.push(`Hid ${hiddenMarketplace} offer(s) from third-party marketplace sellers (per your settings).`);
  return out;
}

// --- Verdict ---------------------------------------------------------------------

/**
 * A verdict needs at least one competitor price confirmed on the seller's own
 * page. Without one, "Good deal" / "Better elsewhere" become "Not enough data"
 * and "Wait" is explicitly hedged; verdictNote says why.
 */
export function enforceVerdict(r: ProductCheckResult, ev: Evidence): void {
  const keys = pageKeys(ev);
  const competitors = r.offers.filter((o) => o.price !== null && !keys.has(urlKey(o.url) ?? ""));
  const confirmed = competitors.filter((o) => o.label === "fetched from retailer page");
  const unconfirmed = competitors.length - confirmed.length;

  if (confirmed.length === 0) {
    const why =
      unconfirmed === 1
        ? "the one competitor price found couldn't be confirmed on the seller's own page (search snippet or tracker only)"
        : unconfirmed > 1
          ? `none of the ${unconfirmed} competitor prices found could be confirmed on the seller's own page (search snippets or trackers only)`
          : "no competitor price could be confirmed on a seller's own page";
    if (r.verdict === "Good deal" || r.verdict === "Better elsewhere") {
      r.verdictNote = `Changed from "${r.verdict}": ${why}, so there isn't enough verified evidence for that call. The reasoning below is the agent's unverified read.`;
      r.verdict = "Not enough data";
    } else if (r.verdict === "Wait") {
      r.verdictNote = `Hedged: ${why}. "Wait" is based on unconfirmed prices.`;
    } else {
      r.verdictNote = `${why.charAt(0).toUpperCase()}${why.slice(1)}.`;
    }
    return;
  }

  const pagePrice = ev.page?.price ?? null;
  if (r.verdict === "Better elsewhere" && pagePrice !== null) {
    const cheaper = confirmed.some((o) => (o.totalCost ?? o.price!) < pagePrice);
    if (!cheaper) {
      r.verdictNote =
        "No confirmed competitor price is lower than this page's price; this verdict rests on other factors in the reasoning.";
    }
  }
}

// --- Coverage ("Checked" list) ------------------------------------------------------

interface SiteSpec {
  site: string;
  role: CheckedEntry["role"];
  domains: string[];
  aliases: string[];
}

function describeAttempt(a: FetchAttempt): string {
  return `${a.tool}: ${a.ok ? "read OK" : a.errorKind ?? "failed"}`;
}

function buildChecked(
  specs: SiteSpec[],
  coverage: Obj[],
  offers: Offer[],
  ev: Evidence,
): CheckedEntry[] {
  const pageDomain = ev.page ? registrableDomain(ev.page.url) : null;
  const used = new Set<string>();

  const entries = specs.map((s): CheckedEntry => {
    const inDomains = (u: string | null | undefined) => {
      const d = u ? registrableDomain(u) : null;
      return !!d && s.domains.includes(d);
    };
    const model = coverage.find((c) => {
      if (c.domain && inDomains(String(c.domain))) return true;
      const n = String(c.site ?? "").toLowerCase();
      return s.aliases.some((a) => n.includes(a)) || (s.role === "manufacturer" && /manufacturer|official/.test(n));
    });
    const attempts = ev.fetchAttempts.filter((a) => a.domain && s.domains.includes(a.domain));
    attempts.forEach((a) => used.add(a.domain!));
    const searches = ev.searchQueries.filter((q) =>
      s.role === "manufacturer"
        ? // The brand name is in nearly every query; only count store-targeted ones.
          queryMentions(q, [], s.domains) ||
          (queryMentions(q, s.aliases, []) && /\b(store|official|shop|direct)\b|site:/i.test(q))
        : queryMentions(q, s.aliases, s.domains),
    ).length;
    const onPage = !!pageDomain && s.domains.includes(pageDomain);

    const ownOffers = offers.filter((o) => o.price !== null && inDomains(o.url));
    const confirmed = ownOffers
      .filter((o) => o.label === "fetched from retailer page" || o.label === "verified on page")
      .sort((a, b) => a.price! - b.price!)[0];
    // Unconfirmed lead: a priced offer on this site's domain, or one naming this
    // seller but sourced elsewhere (tracker, snippet).
    const lead = offers
      .filter((o) => o.price !== null && (inDomains(o.url) || matchesSite(o.retailer, s)))
      .sort((a, b) => a.price! - b.price!)[0];

    const parts: string[] = [];
    if (onPage) parts.push("the page you're viewing");
    if (searches) parts.push(`${searches} targeted search${searches === 1 ? "" : "es"}`);
    for (const a of attempts) parts.push(describeAttempt(a));
    const attempted = onPage || searches > 0 || attempts.length > 0;
    const okRead = attempts.some((a) => a.ok);

    // The viewed page's own extracted price counts for its site.
    const pageOffer: Offer | undefined =
      onPage && ev.page?.price != null
        ? {
            retailer: s.site,
            price: ev.page.price,
            currency: ev.page.currency,
            shipping: null,
            totalCost: null,
            url: ev.page.url,
            label: "verified on page",
            seller: ev.page.seller,
            condition: ev.page.condition,
            note: null,
          }
        : undefined;
    if (onPage && ev.page?.seller) parts[0] = `the page you're viewing (sold by ${ev.page.seller})`;
    if (!attempted && lead) parts.push("price only seen in other sources; no targeted search or read");

    let status: CheckedStatus;
    let pick: Offer | undefined;
    if (confirmed) {
      status = "confirmed";
      pick = confirmed;
    } else if (pageOffer) {
      status = "confirmed";
      pick = pageOffer;
    } else if (lead) {
      status = "unconfirmed";
      pick = lead;
    } else if (!okRead && attempts.some((a) => a.tool === "fetch_page" && a.errorKind === "not_permitted")) {
      status = "not_permitted";
    } else if (!okRead && attempts.length > 0) {
      status = "blocked";
    } else if (model?.outcome === "not_sold") {
      status = "not_sold";
    } else if (!attempted) {
      status = "not_attempted";
      if (model && model.outcome !== "not_attempted") parts.push(`agent reported "${model.outcome}" but no search or read was recorded`);
    } else if (model?.outcome === "no_listing") {
      status = "no_listing";
    } else {
      status = "no_price";
    }

    const note = isStr(model?.note) && model!.note.trim() ? ` — agent: ${model!.note.trim()}` : "";
    return {
      site: s.site,
      domain: s.domains[0] ?? (isStr(model?.domain) ? registrableDomain(model!.domain as string) : null),
      role: s.role,
      status,
      price: pick?.price ?? null,
      currency: pick?.currency ?? null,
      url: pick?.url ?? (attempts[0]?.url ?? null),
      label: pick?.label ?? null,
      detail: (parts.length ? parts.join("; ") : "nothing tried") + note,
      attempted,
    };
  });

  // Other sites the agent actually read or tried to read (trackers, review sites, …).
  const others = new Map<string, FetchAttempt[]>();
  for (const a of ev.fetchAttempts) {
    if (!a.domain || used.has(a.domain) || specs.some((s) => s.domains.includes(a.domain!))) continue;
    others.set(a.domain, [...(others.get(a.domain) ?? []), a]);
  }
  for (const [domain, attempts] of others) {
    const ok = attempts.some((a) => a.ok);
    const fromHere = offers.filter((o) => o.price !== null && registrableDomain(o.url) === domain).sort((a, b) => a.price! - b.price!)[0];
    entries.push({
      site: domain + (isTrackerDomain(domain) ? " (tracker/deal site)" : ""),
      domain,
      role: "other",
      status: fromHere ? (fromHere.label === "fetched from retailer page" ? "confirmed" : "unconfirmed") : ok ? "no_price" : "blocked",
      price: fromHere?.price ?? null,
      currency: fromHere?.currency ?? null,
      url: fromHere?.url ?? attempts[0].url,
      label: fromHere?.label ?? null,
      detail: attempts.map(describeAttempt).join("; "),
      attempted: true,
    });
  }
  return entries;
}

function matchesSite(retailer: string, s: SiteSpec): boolean {
  if (s.role === "checklist") return checklistByName(retailer)?.domains[0] === s.domains[0];
  const r = retailer.toLowerCase();
  return s.aliases.some((a) => a.length >= 3 && r.includes(a));
}

function historyNote(ev: Evidence): string {
  const h = ev.history;
  if (h === null) return "";
  if (h.length === 0) return "Price history: checked, no history recorded yet for this product.";
  const prices = h.map((o) => o.price);
  const since = new Date(Math.min(...h.map((o) => o.at))).toLocaleDateString();
  return `Price history: ${h.length} price${h.length === 1 ? "" : "s"} recorded by DealAgent since ${since}; low ${Math.min(...prices)}, high ${Math.max(...prices)}.`;
}

// --- Entry point --------------------------------------------------------------------

export function finalizeResult(toolName: string, input: unknown, ev: Evidence): AgentResult {
  validateShape(toolName, input);
  const i = input as Obj;
  const notes: string[] = [];

  if (toolName === "submit_product_check") {
    const m = i.manufacturer as Obj;
    const mfrName = String(m.name).trim();
    const mfrDomain = isStr(m.domain) && m.domain.trim() ? m.domain.trim() : null;
    const offers = enforceOffers(i.offers as Obj[], ev, notes, mfrDomain);

    const mfrReg = mfrDomain ? registrableDomain(mfrDomain) : null;
    const specs: SiteSpec[] = [
      {
        site: `${mfrName || "Manufacturer"} official store`,
        role: "manufacturer",
        domains: mfrReg ? [mfrReg] : [],
        aliases: mfrName ? [mfrName.toLowerCase()] : [],
      },
      ...CHECKLIST.map((c) => ({ site: c.name, role: "checklist" as const, domains: c.domains, aliases: c.aliases })),
    ];
    const checked = buildChecked(specs, i.coverage as Obj[], offers, ev);

    // "Attempted" means a targeted search or a page read, not a price that
    // happened to show up in some other search; "doesn't sell this" is an allowed skip.
    const missing = checked
      .filter((c) => c.role !== "other" && !c.attempted && c.status !== "not_sold")
      .map((c) => c.site);
    const coverageWarnings: string[] = [];
    if (!checked[0].attempted) coverageWarnings.push("The manufacturer's own store was never attempted.");
    const missingRetailers = missing.filter((s) => s !== checked[0].site);
    if (missingRetailers.length) coverageWarnings.push(`Never attempted: ${missingRetailers.join(", ")}.`);

    const r: ProductCheckResult = {
      kind: "product_check",
      verdict: i.verdict as Verdict,
      verdictNote: null,
      reasoning: String(i.reasoning),
      offers,
      // The app reports price history itself; drop the agent's own remarks about it.
      warnings: [...coverageWarnings, ...(i.warnings as string[]).filter((w) => !/price history|recorded history/i.test(w)), ...notes],
      manufacturer: mfrName ? { name: mfrName, domain: mfrDomain } : null,
      checked,
      historyNote: historyNote(ev),
      thorough: ev.thorough,
    };
    enforceVerdict(r, ev);
    return r;
  }

  const r: ResearchResult = {
    kind: "research",
    summary: String(i.summary),
    picks: (i.picks as Obj[])
      .map((p) => ({
        rank: p.rank as number,
        name: String(p.name),
        why: String(p.why),
        offers: enforceOffers(p.offers as Obj[], ev, notes, null),
      }))
      .sort((a, b) => a.rank - b.rank),
    caveats: [...new Set([...(i.caveats as string[]), ...notes])],
    sources: (i.sources as Obj[]).map((s) => ({ title: String(s.title), url: String(s.url) })),
  };
  return r;
}
