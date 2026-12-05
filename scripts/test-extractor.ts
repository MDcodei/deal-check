// Runs the real extractor (src/shared/extract.ts) against live product pages.
//
//   npx tsx scripts/test-extractor.ts <url> [<url> ...]
//   npx tsx scripts/test-extractor.ts --file saved.html --url <original-url>
//
// No fixtures or sample data: every run fetches real pages (or reads HTML you
// saved from a real page). Bot-block / captcha pages are reported as such.

import { readFileSync } from "node:fs";
import { parseHTML } from "linkedom";
import { extractProduct } from "../src/shared/extract";
import { detectBlock } from "../src/shared/blocking";

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

async function load(url: string): Promise<{ html: string; status: number; finalUrl: string }> {
  const res = await fetch(url, {
    headers: {
      "user-agent": UA,
      accept: "text/html,application/xhtml+xml",
      "accept-language": "en-US,en;q=0.9",
    },
    redirect: "follow",
    signal: AbortSignal.timeout(25_000),
  });
  return { html: await res.text(), status: res.status, finalUrl: res.url };
}

function run(html: string, url: string, status: number) {
  const block = detectBlock(html, status);
  if (block) {
    console.log(`  BLOCKED (${status}): ${block}`);
    return false;
  }
  const { document } = parseHTML(html);
  const p = extractProduct(document as unknown as Document, url);
  console.log(
    JSON.stringify(
      {
        title: p.title,
        price: p.price,
        currency: p.currency,
        priceSource: p.priceSource,
        seller: p.seller,
        availability: p.availability,
        condition: p.condition,
        wasPrice: p.wasPrice,
        brand: p.brand,
        sku: p.sku,
        gtin: p.gtin,
        notes: p.notes,
      },
      null,
      2,
    ),
  );
  return p.price !== null;
}

async function main() {
  const args = process.argv.slice(2);
  if (args[0] === "--file") {
    const file = args[1];
    const url = args[args.indexOf("--url") + 1];
    console.log(`\n== ${url} (from ${file})`);
    run(readFileSync(file, "utf8"), url, 200);
    return;
  }
  if (args.length === 0) {
    console.error("Pass one or more real product URLs.");
    process.exit(1);
  }
  let ok = 0;
  for (const url of args) {
    console.log(`\n== ${url}`);
    try {
      const { html, status, finalUrl } = await load(url);
      if (run(html, finalUrl, status)) ok++;
    } catch (e) {
      console.log(`  FETCH FAILED: ${(e as Error).message}`);
    }
  }
  console.log(`\n${ok}/${args.length} pages produced a price.`);
}

main();
