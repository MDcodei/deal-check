// Cost estimation from the token usage the API returns.
// Rates for claude-sonnet-5-5 on the Claude API (USD), from the published
// pricing at the time of writing. Update here if Anthropic changes prices.

export const MODEL = "claude-sonnet-5-5";

export const RATES = {
  inputPerMTok: 2.0,
  outputPerMTok: 10.0,
  cacheWritePerMTok: 2.5, // 5-minute cache writes are 1.25x input
  cacheReadPerMTok: 0.1,
  webSearchPerCall: 10 / 1000, // $10 per 1,000 searches
  webFetchPerCall: 0, // web fetch has no per-call fee, tokens only
};

export interface UsageLike {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  server_tool_use?: { web_search_requests?: number | null; web_fetch_requests?: number | null } | null;
}

export function costOf(u: UsageLike): number {
  const m = 1_000_000;
  return (
    ((u.input_tokens ?? 0) * RATES.inputPerMTok) / m +
    ((u.output_tokens ?? 0) * RATES.outputPerMTok) / m +
    ((u.cache_creation_input_tokens ?? 0) * RATES.cacheWritePerMTok) / m +
    ((u.cache_read_input_tokens ?? 0) * RATES.cacheReadPerMTok) / m +
    (u.server_tool_use?.web_search_requests ?? 0) * RATES.webSearchPerCall +
    (u.server_tool_use?.web_fetch_requests ?? 0) * RATES.webFetchPerCall
  );
}

export function formatUsd(n: number): string {
  if (n > 0 && n < 0.01) return `$${n.toFixed(4)}`;
  return `$${n.toFixed(2)}`;
}
