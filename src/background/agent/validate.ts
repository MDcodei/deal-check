// Validates the agent's final structured output and enforces the evidence
// rules in code, so the UI never renders a price whose label we can't back up.

import type {
  AgentResult,
  ExtractedProduct,
  Offer,
  PriceLabel,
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

export interface Evidence {
  page: ExtractedProduct | null;
  /** URLs whose content was actually read this run (fetch_page or web_fetch). */
  fetchedUrls: Set<string>;
  /** URLs that appeared in web search results this run. */
  searchUrls: Set<string>;
  prefs: Preferences;
}

const LABELS: PriceLabel[] = ["verified on page", "fetched from retailer page", "from search snippet"];
const VERDICTS: Verdict[] = ["Good deal", "Wait", "Better elsewhere", "Not enough data"];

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

// --- Evidence enforcement ---------------------------------------------------

const norm = (s: string) => s.toLowerCase().replace(/^www\./, "").replace(/\.(com|net|co\.uk|ca)$/, "").replace(/[^a-z0-9]/g, "");

function matchesAny(retailer: string, url: string, names: string[]): boolean {
  let host = "";
  try {
    host = new URL(url).hostname;
  } catch {
    /* ignore */
  }
  const r = norm(retailer);
  const h = norm(host.split(".").slice(-2).join("."));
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

/** Enforce labels, compute totals, apply preference filters. Returns notes about what changed. */
function enforceOffers(raw: Obj[], ev: Evidence, notes: string[]): Offer[] {
  const out: Offer[] = [];
  let hiddenAvoided = 0;
  let hiddenMarketplace = 0;
  const pageKey = ev.page ? urlKey(ev.page.canonicalUrl ?? ev.page.url) : null;
  const pageKey2 = ev.page ? urlKey(ev.page.url) : null;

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
    const key = urlKey(o.url);

    if (matchesAny(o.retailer, o.url, ev.prefs.avoidedRetailers)) {
      hiddenAvoided++;
      continue;
    }
    if (ev.prefs.avoidMarketplaceSellers && isMarketplaceSeller(o)) {
      hiddenMarketplace++;
      continue;
    }

    if (o.price !== null) {
      const onPage = key !== null && (key === pageKey || key === pageKey2);
      if (o.label === "verified on page") {
        if (!onPage || ev.page?.price == null || Math.abs(ev.page.price - o.price) > 0.005) {
          // Not the viewed page's own extracted price.
          o.label = key && ev.fetchedUrls.has(key) ? "fetched from retailer page" : "from search snippet";
        }
      }
      if (o.label === "fetched from retailer page" && !(key && ev.fetchedUrls.has(key))) {
        o.label = "from search snippet";
      }
      if (o.label === "from search snippet" && !(key && (ev.searchUrls.has(key) || ev.fetchedUrls.has(key)))) {
        o.price = null;
        o.note = [o.note, "price removed: source URL was not seen in this session"].filter(Boolean).join("; ");
      }
    }
    o.totalCost = o.price !== null && o.shipping !== null ? Math.round((o.price + o.shipping) * 100) / 100 : null;
    out.push(o);
  }
  if (hiddenAvoided) notes.push(`Hid ${hiddenAvoided} offer(s) from retailers you avoid.`);
  if (hiddenMarketplace) notes.push(`Hid ${hiddenMarketplace} offer(s) from third-party marketplace sellers (per your settings).`);
  return out;
}

/**
 * A verdict needs at least one competitor price confirmed on a retailer's own
 * page (label "fetched from retailer page" after enforcement). Without one,
 * "Good deal" / "Better elsewhere" become "Not enough data", and "Wait" is
 * explicitly hedged; verdictNote says why.
 */
export function enforceVerdict(r: ProductCheckResult, ev: Evidence): void {
  const pageKeys = new Set(
    [ev.page?.canonicalUrl, ev.page?.url].map((u) => (u ? urlKey(u) : null)).filter(Boolean) as string[],
  );
  const competitors = r.offers.filter((o) => o.price !== null && !pageKeys.has(urlKey(o.url) ?? ""));
  const confirmed = competitors.filter((o) => o.label === "fetched from retailer page");
  const unconfirmed = competitors.length - confirmed.length;

  if (confirmed.length === 0) {
    const why =
      unconfirmed === 1
        ? "the one competitor price found couldn't be confirmed on the retailer's own page (search snippet only)"
        : unconfirmed > 1
          ? `none of the ${unconfirmed} competitor prices found could be confirmed on a retailer's own page (search snippets only)`
          : "no competitor price could be confirmed on a retailer's own page";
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

export function finalizeResult(toolName: string, input: unknown, ev: Evidence): AgentResult {
  validateShape(toolName, input);
  const i = input as Obj;
  const notes: string[] = [];
  if (toolName === "submit_product_check") {
    const r: ProductCheckResult = {
      kind: "product_check",
      verdict: i.verdict as Verdict,
      verdictNote: null,
      reasoning: String(i.reasoning),
      offers: enforceOffers(i.offers as Obj[], ev, notes),
      warnings: [...(i.warnings as string[]), ...notes],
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
        offers: enforceOffers(p.offers as Obj[], ev, notes),
      }))
      .sort((a, b) => a.rank - b.rank),
    caveats: [...new Set([...(i.caveats as string[]), ...notes])],
    sources: (i.sources as Obj[]).map((s) => ({ title: String(s.title), url: String(s.url) })),
  };
  return r;
}
