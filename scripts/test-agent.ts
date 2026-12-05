// Runs the real agent loop from Node against the real Anthropic API.
//
//   npx tsx scripts/test-agent.ts research "best noise-cancelling headphones under $300"
//   npx tsx scripts/test-agent.ts check <product-url>
//
// Reads ANTHROPIC_API_KEY from .env (never printed). Uses an honest User-Agent
// for fetch_page; bot-blocked pages surface as errors, same as in the extension.
// Preferences start empty and persist only for the test in .test-state/.
// Price history is empty because nothing has been tracked from Node.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { parseHTML } from "linkedom";
import { runAgent, AgentError } from "../src/background/agent/loop";
import { FetchPageError, type ToolDeps } from "../src/background/agent/tools";
import { digestDocument } from "../src/shared/pageDigest";
import { detectBlock } from "../src/shared/blocking";
import { emptyPreferences, applyPreferenceChange } from "../src/shared/prefs";
import { formatUsd } from "../src/shared/pricing";
import type { Preferences } from "../src/shared/types";

const TEST_CAP_USD = 1.0;

function loadKey(): string {
  const raw = readFileSync(".env", "utf8");
  const m = raw.match(/^\s*(?:export\s+)?ANTHROPIC_API_KEY\s*=\s*["']?([^"'\s]+)["']?\s*$/m);
  if (!m) throw new Error("ANTHROPIC_API_KEY not found in .env");
  return m[1];
}

const STATE_DIR = ".test-state";
const PREFS_FILE = `${STATE_DIR}/prefs.json`;
function readPrefs(): Preferences {
  return existsSync(PREFS_FILE) ? JSON.parse(readFileSync(PREFS_FILE, "utf8")) : emptyPreferences();
}

const deps: ToolDeps = {
  async fetchPage(url) {
    let res: Response;
    try {
      res = await fetch(url, {
        headers: { "user-agent": "DealAgent-test/0.1 (personal price research)", accept: "text/html" },
        signal: AbortSignal.timeout(20_000),
      });
    } catch (e) {
      throw new FetchPageError(`network error: ${(e as Error).message}`, "network");
    }
    const html = await res.text();
    const block = detectBlock(html, res.status);
    if (block) throw new FetchPageError(`blocked by the site (${block})`, "blocked");
    if (!res.ok) throw new FetchPageError(`HTTP ${res.status}`, "http", res.status);
    const { document } = parseHTML(html);
    return digestDocument(document as unknown as Document, res.url || url);
  },
  async getPriceHistory() {
    return [];
  },
  async getPreferences() {
    return readPrefs();
  },
  async updatePreferences(change) {
    const next = applyPreferenceChange(readPrefs(), change);
    mkdirSync(STATE_DIR, { recursive: true });
    writeFileSync(PREFS_FILE, JSON.stringify(next, null, 2));
    return next;
  },
};

async function main() {
  const argv = process.argv.slice(2);
  const thorough = argv.includes("--thorough");
  const [mode, ...rest] = argv.filter((a) => a !== "--thorough");
  const arg = rest.join(" ");
  if (!arg || (mode !== "research" && mode !== "check")) {
    console.error('Usage: research "<goal>" | check <product-url>');
    process.exit(1);
  }

  let page = null;
  if (mode === "check") {
    try {
      page = (await deps.fetchPage(arg)).product;
      console.log(`Extracted from page: ${page.title} — ${page.price ?? "no price"} ${page.currency ?? ""}`);
    } catch (e) {
      console.log(`Could not load the page from Node (${(e as Error).message}); running without page data.`);
    }
  }

  let spent = 0;
  const t0 = Date.now();
  try {
    const out = await runAgent(
      { mode: mode === "check" ? "product_check" : "research", userText: mode === "research" ? arg : "", page, thorough },
      {
        apiKey: loadKey(),
        tools: deps,
        onTrace: (e) => console.log(`  [${((e.at - t0) / 1000).toFixed(1)}s] ${e.type === "tool" ? `(${e.tool}) ` : ""}${e.text}`),
        checkBudget: async () => {
          if (spent >= TEST_CAP_USD) throw new AgentError(`Test cap of ${formatUsd(TEST_CAP_USD)} reached`, "budget");
        },
        recordCost: async (usd) => {
          spent += usd;
        },
      },
    );
    console.log("\n=== RESULT ===");
    console.log(JSON.stringify(out.result, null, 2));
    console.log("\n=== USAGE ===");
    console.log({ ...out.usage, costUsd: formatUsd(out.usage.costUsd) });
  } catch (e) {
    if (e instanceof AgentError) {
      console.log(`\nAGENT ERROR [${e.code}]: ${e.message}`);
      if (e.usage) console.log({ ...e.usage, costUsd: formatUsd(e.usage.costUsd) });
    } else throw e;
  }
}

main();
