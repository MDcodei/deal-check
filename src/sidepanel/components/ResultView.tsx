import type { ProductCheckResult, RunUsage } from "../../shared/types";
import { formatUsd } from "../../shared/pricing";
import { CheckedSites } from "./CheckedSites";
import { OfferCards } from "./OfferCards";
import { OtherColors } from "./OtherColors";
import { VerdictCard } from "./VerdictCard";
import { WarningsChip } from "./WarningsChip";

export function ProductCheckView({
  result,
  pagePrice,
  pageCurrency,
  productTitle,
}: {
  result: ProductCheckResult;
  pagePrice: number | null;
  pageCurrency: string | null;
  productTitle: string;
}) {
  return (
    <>
      <VerdictCard result={result} pagePrice={pagePrice} pageCurrency={pageCurrency} />
      <WarningsChip items={result.warnings} />
      <OfferCards offers={result.offers} productTitle={productTitle} />
      <OtherColors offers={result.otherColors} flexible={result.colorFlexible} />
      <CheckedSites entries={result.checked} />
    </>
  );
}

export function RunCost({ usage }: { usage: RunUsage }) {
  const tokens = usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens;
  return (
    <p className="footer" title="Estimated from token usage reported by the API">
      Est. cost {formatUsd(usage.costUsd)} · {tokens.toLocaleString()} in / {usage.outputTokens.toLocaleString()} out tokens ·{" "}
      {plural(usage.webSearches, "search", "searches")} · {plural(usage.pageReadsAttempted, "page read")}
      {usage.pageReadsAttempted > 0 && ` (${usage.pageReadsFailed} failed)`}
    </p>
  );
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}
