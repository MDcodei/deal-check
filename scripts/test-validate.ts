// Offline checks of the result validator: no network, no API calls.
// Each case mirrors a problem seen in a live run.
//
//   npm run test:validate

import assert from "node:assert/strict";
import { finalizeResult, lookupGaps, urlKey, type Evidence, type FetchAttempt } from "../src/background/agent/validate";
import { emptyPreferences } from "../src/shared/prefs";
import type { ExtractedProduct, ProductCheckResult } from "../src/shared/types";

const PAGE: ExtractedProduct = {
  url: "https://www.amazon.com/dp/B09XS7JWHH",
  canonicalUrl: null,
  title: "Sony WH-1000XM5 Wireless Noise Canceling Headphones, Black",
  price: 239.99,
  currency: "USD",
  priceSource: "dom",
  seller: "Woot",
  availability: "InStock",
  condition: "new",
  wasPrice: 399.99,
  brand: "Sony",
  sku: null,
  gtin: null,
  mpn: "WH1000XM5/B",
  notes: [],
  extractedAt: 0,
} as ExtractedProduct;

const SONY = "https://electronics.sony.com/audio/headphones/headband/p/wh1000xm5-b";
const SONY_SEARCH = "https://electronics.sony.com/search/WH-1000XM5";
const ADORAMA = "https://www.adorama.com/sowh1xm5s.html";
const BESTBUY = "https://www.bestbuy.com/site/sony-wh-1000xm5/6505727.p";

function attempt(url: string, a: Partial<FetchAttempt>): FetchAttempt {
  return {
    url,
    domain: new URL(url).hostname.split(".").slice(-2).join("."),
    tool: "fetch_page",
    purpose: "page",
    ok: true,
    errorKind: null,
    httpStatus: 200,
    searchState: null,
    notFound: false,
    ...a,
  };
}

function evidence(attempts: FetchAttempt[], titles: Record<string, string> = {}): Evidence {
  return {
    page: PAGE,
    prefs: emptyPreferences(),
    fetchedUrls: new Set(attempts.filter((a) => a.ok).map((a) => urlKey(a.url)!)),
    searchUrls: new Set(),
    searchQueries: ["Sony WH-1000XM5 site:electronics.sony.com"],
    fetchAttempts: attempts,
    pageTitles: new Map(Object.entries(titles).map(([u, t]) => [urlKey(u)!, t])),
    pageStock: new Map(),
    pageData: [],
    colorFlexible: false,
    history: [],
    thorough: false,
  };
}

const offer = (o: Record<string, unknown>) => ({
  retailer: "X",
  price: null,
  currency: "USD",
  shipping: null,
  url: "",
  label: "fetched from retailer page",
  seller: null,
  condition: "new",
  note: null,
  variant: null,
  same_variant: "yes",
  price_kind: "single price",
  availability: "in stock",
  fulfillment: null,
  ...o,
});

function submit(offers: unknown[], coverage: unknown[] = [], verdict = "Good deal") {
  return {
    verdict,
    reasoning: "test",
    offers,
    warnings: [],
    manufacturer: { name: "Sony", domain: "electronics.sony.com" },
    coverage,
  };
}

const row = (r: ProductCheckResult, prefix: string) => r.checked.find((c) => c.site.startsWith(prefix))!;
let n = 0;
const test = (name: string, fn: () => void) => {
  fn();
  n++;
  console.log(`ok - ${name}`);
};

test('"no listing" from web search alone becomes "couldn\'t locate"', () => {
  const ev = evidence([]);
  const r = finalizeResult(
    "submit_product_check",
    submit([], [{ site: "Sony official store", domain: "electronics.sony.com", outcome: "no_listing", price: null, currency: null, url: null, note: "search found nothing" }]),
    ev,
  ) as ProductCheckResult;
  assert.equal(row(r, "Sony").status, "not_located");
});

test("a 404 on a store search URL is not a not-found", () => {
  const ev = evidence([attempt("https://electronics.sony.com/search?q=x", { tool: "store_search", purpose: "page", ok: false, errorKind: "http", httpStatus: 404 })]);
  const r = finalizeResult("submit_product_check", submit([], [{ site: "Sony official store", domain: "electronics.sony.com", outcome: "no_listing", price: null, currency: null, url: null, note: "" }]), ev) as ProductCheckResult;
  assert.notEqual(row(r, "Sony").status, "no_listing");
});

test('store search that says "no results" is a real "no listing"', () => {
  const ev = evidence([attempt(SONY_SEARCH, { tool: "store_search", purpose: "search", searchState: "no_results", notFound: true })]);
  const r = finalizeResult("submit_product_check", submit([], [{ site: "Sony official store", domain: "electronics.sony.com", outcome: "no_listing", price: null, currency: null, url: null, note: "" }]), ev) as ProductCheckResult;
  assert.equal(row(r, "Sony").status, "no_listing");
});

test("Sony $198 confirmed on its own page flips Good deal to Better elsewhere", () => {
  const ev = evidence([attempt(SONY, {})], { [SONY]: "WH-1000XM5 Premium Wireless Noise Cancelling Headphones | Black" });
  const r = finalizeResult(
    "submit_product_check",
    submit([offer({ retailer: "Sony", seller: "Sony", url: SONY, price: 198, variant: "Black", fulfillment: "Est. delivery Dec 16-17" })]),
    ev,
  ) as ProductCheckResult;
  assert.equal(row(r, "Sony").status, "confirmed");
  assert.equal(row(r, "Sony").price, 198);
  assert.equal(r.verdict, "Better elsewhere");
  assert.match(r.verdictNote ?? "", /198\.00/);
});

test("Amazon page sold by Woot is not 'sold by Amazon'; one offer for it", () => {
  const ev = evidence([]);
  const r = finalizeResult(
    "submit_product_check",
    submit([offer({ retailer: "Amazon (Woot as seller)", url: PAGE.url, price: null, seller: "Woot" })]),
    ev,
  ) as ProductCheckResult;
  const amazon = row(r, "Amazon (sold by Amazon)");
  assert.notEqual(amazon.status, "confirmed");
  assert.match(amazon.detail, /sold by Woot, not Amazon/);
  const woot = row(r, "Amazon marketplace: Woot");
  assert.equal(woot.status, "confirmed");
  assert.equal(woot.label, "verified on page");
  const pageOffers = r.offers.filter((o) => urlKey(o.url) === urlKey(PAGE.url));
  assert.equal(pageOffers.length, 1);
  assert.equal(pageOffers[0].seller, "Woot");
  assert.equal(pageOffers[0].price, 239.99);
});

test("Amazon offer with no stated seller stays unconfirmed for the Amazon row", () => {
  const url = "https://www.amazon.com/dp/B0OTHER";
  const ev = evidence([attempt(url, {})]);
  const r = finalizeResult("submit_product_check", submit([offer({ retailer: "Amazon", url, price: 229 })]), ev) as ProductCheckResult;
  assert.equal(row(r, "Amazon (sold by Amazon)").status, "unconfirmed");
  assert.match(row(r, "Amazon (sold by Amazon)").detail, /seller not confirmed as Amazon/);
});

test("Adorama silver from metadata is a different variant, not confirmed", () => {
  const ev = evidence([attempt(ADORAMA, { tool: "web_fetch" })], { [ADORAMA]: "Sony WH-1000XM5 Wireless Headphones, Silver" });
  const r = finalizeResult(
    "submit_product_check",
    submit([offer({ retailer: "Adorama", url: ADORAMA, price: 398, price_kind: "metadata only", same_variant: "unknown" })], [], "Good deal"),
    ev,
  ) as ProductCheckResult;
  assert.ok(!r.offers.some((x) => x.retailer === "Adorama"));
  const o = r.otherColors.find((x) => x.retailer === "Adorama")!;
  assert.equal(o.variantKind, "other color");
  assert.equal(o.confirmed, false);
  assert.equal(o.colorConfirmed, false); // metadata-only price isn't confirmed even for silver
  assert.notEqual(row(r, "Adorama").status, "confirmed");
  assert.equal(r.verdict, "Not enough data");
});

test("a price range never counts as confirmed", () => {
  const ev = evidence([attempt(BESTBUY, {})]);
  const r = finalizeResult("submit_product_check", submit([offer({ retailer: "Best Buy", url: BESTBUY, price: 199, price_kind: "price range" })]), ev) as ProductCheckResult;
  assert.equal(r.offers.find((x) => x.retailer === "Best Buy")!.confirmed, false);
});

test("sibling model number (XM4) is flagged as a different variant", () => {
  const ev = evidence([attempt(BESTBUY, {})], { [BESTBUY]: "Sony WH-1000XM4 Wireless Headphones - Black" });
  const r = finalizeResult("submit_product_check", submit([offer({ retailer: "Best Buy", url: BESTBUY, price: 179 })]), ev) as ProductCheckResult;
  assert.equal(r.offers.find((x) => x.retailer === "Best Buy")!.variantMatch, "different");
});

test("out-of-stock cheaper offer can't support Better elsewhere", () => {
  const ev = evidence([attempt(BESTBUY, {})], { [BESTBUY]: "Sony WH-1000XM5 - Black" });
  const r = finalizeResult(
    "submit_product_check",
    submit([offer({ retailer: "Best Buy", url: BESTBUY, price: 199, availability: "out of stock" })], [], "Better elsewhere"),
    ev,
  ) as ProductCheckResult;
  assert.equal(r.verdict, "Not enough data");
  assert.match(r.verdictNote ?? "", /out of stock/);
});

test("price from a store search results page is not confirmed", () => {
  const ev = evidence([attempt(SONY_SEARCH, { tool: "store_search", purpose: "search", searchState: "results" })]);
  const r = finalizeResult("submit_product_check", submit([offer({ retailer: "Sony", seller: "Sony", url: SONY_SEARCH, price: 198 })]), ev) as ProductCheckResult;
  assert.equal(r.offers.find((x) => x.retailer === "Sony")!.confirmed, false);
});

test("lookupGaps lists sites never looked up on their own domain", () => {
  const ev = evidence([attempt(SONY_SEARCH, { tool: "store_search", purpose: "search", searchState: "results" })]);
  const gaps = lookupGaps(submit([]), ev).map((g) => g.site);
  assert.ok(!gaps.some((g) => g.startsWith("Sony")));
  assert.ok(!gaps.includes("Amazon (sold by Amazon)")); // the viewed page's own site
  assert.ok(gaps.includes("Best Buy") && gaps.includes("Adorama"));
});

test('Sony Black $198 that says "Email me when available": shown, but Good deal becomes Wait', () => {
  const ev = evidence([attempt(SONY, {})], { [SONY]: "WH-1000XM5 Premium Wireless Noise Cancelling Headphones | Black" });
  ev.pageStock.set(urlKey(SONY)!, "Email me when available");
  const r = finalizeResult(
    "submit_product_check",
    submit([offer({ retailer: "Sony", seller: "Sony", url: SONY, price: 198, variant: "Black", availability: "unknown" })]),
    ev,
  ) as ProductCheckResult;
  const o = r.offers.find((x) => x.retailer === "Sony")!;
  assert.equal(o.confirmed, true);
  assert.equal(o.availability, "out of stock");
  assert.equal(row(r, "Sony").status, "confirmed");
  assert.equal(r.verdict, "Wait");
  assert.match(r.verdictNote ?? "", /198\.00.*isn't available for delivery/);
});

test("refurbished offer is not compared with a new item", () => {
  const url = "https://www.newegg.com/sony-wh1000xm5-b/p/0TH";
  const ev = evidence([attempt(url, {})], { [url]: "Sony WH1000XM5/B Black (Refurbished)" });
  const r = finalizeResult("submit_product_check", submit([offer({ retailer: "Newegg", seller: "Sybershop", url, price: 198 })]), ev) as ProductCheckResult;
  assert.equal(r.verdict, "Not enough data");
  assert.match(r.offers.find((x) => x.retailer === "Newegg")!.issues.join(), /refurbished: not comparable/);
});

// Sony's Black page embeds every color's price, stock and delivery message.
const SONY_PINK = "https://electronics.sony.com/audio/headphones/headband/p/wh1000xm5-p";
const SONY_TITLE = "Sony WH-1000XM5 Premium Wireless Noise Cancelling Headphones | Black | Sony Electronics | WH1000XM5/B";
function sonyEvidence() {
  const ev = evidence([attempt(SONY, {})], { [SONY]: SONY_TITLE });
  const d = (url: string, label: string | null, price: number, stock: "in stock" | "out of stock", delivery: string) => ({
    url, label, code: null, price, currency: "USD", stock, delivery, source: "inline JSON" as const, readFrom: SONY,
  });
  ev.pageData = [
    d(SONY, null, 198, "out of stock", "Out Of Stock"),
    d(SONY_PINK, "Smoky Pink", 198, "in stock", "Est. Delivery Dec 16-17"),
    d("https://electronics.sony.com/audio/headphones/headband/p/wh1000xm5-s", "Silver", 198, "out of stock", "Out Of Stock"),
    d("https://electronics.sony.com/audio/headphones/headband/p/wh1000xm5-ples", null, 399.99, "out of stock", "Out Of Stock"),
  ];
  return ev;
}
const sonyOffers = [
  offer({ retailer: "Sony", seller: "Sony", url: SONY, price: 198, variant: "Black", availability: "unknown" }),
  offer({ retailer: "Sony", seller: "Sony", url: SONY_PINK, price: 198, variant: "Smoky Pink", same_variant: "no", availability: "unknown" }),
];

test("other colors: Pink listed separately with stock and delivery from page data; strict verdict", () => {
  const r = finalizeResult("submit_product_check", submit(sonyOffers, [], "Good deal"), sonyEvidence()) as ProductCheckResult;
  assert.ok(!r.offers.some((o) => o.url === SONY_PINK), "pink not among same-variant offers");
  const pink = r.otherColors.find((o) => o.url === SONY_PINK)!;
  assert.equal(pink.colorConfirmed, true);
  assert.equal(pink.availability, "in stock");
  assert.equal(pink.fulfillment, "Est. Delivery Dec 16-17");
  assert.equal(pink.stockSource, "page data");
  assert.equal(pink.countsTowardVerdict, false);
  const silver = r.otherColors.find((o) => o.color === "Silver")!;
  assert.equal(silver.verifiedBy.includes("page data"), true);
  assert.ok(!r.otherColors.some((o) => o.url.endsWith("-ples")), "unnamed bundle variant skipped");
  const black = r.offers.find((o) => o.url === SONY)!;
  assert.equal(black.availability, "out of stock");
  assert.equal(black.stockSource, "page data");
  assert.equal(r.verdict, "Wait"); // Black is cheaper but can't ship; Pink doesn't count
  assert.match(r.verdictNote ?? "", /Same model in Smoky Pink is \$198\.00 at Sony, in stock for delivery \(Est\. Delivery Dec 16-17\)/);
});

test('"Color is flexible": Pink counts, labeled as another color', () => {
  const ev = sonyEvidence();
  ev.colorFlexible = true;
  const r = finalizeResult("submit_product_check", submit(sonyOffers, [], "Good deal"), ev) as ProductCheckResult;
  assert.equal(r.otherColors.find((o) => o.url === SONY_PINK)!.countsTowardVerdict, true);
  assert.equal(r.verdict, "Better elsewhere");
  assert.match(r.verdictNote ?? "", /Smoky Pink \(another color, counted because "Color is flexible" is on\)/);
});

test("page-data variants from another model's page are not added", () => {
  const ev = sonyEvidence();
  ev.pageTitles.set(urlKey(SONY)!, "Sony WH-1000XM4 Wireless Headphones | Black");
  const r = finalizeResult("submit_product_check", submit([]), ev) as ProductCheckResult;
  assert.equal(r.otherColors.length, 0);
});

console.log(`\n${n} validator checks passed`);
