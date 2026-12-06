// Heuristics for recognizing bot-block / captcha / interstitial pages so we
// report "blocked" instead of extracting garbage from them.

const BLOCK_PATTERNS: [RegExp, string][] = [
  [/api-services-support@amazon\.com|Type the characters you see in this image|opfcaptcha/i, "Amazon captcha page"],
  [/Robot or human\?|px-captcha|perimeterx/i, "Bot check (PerimeterX)"],
  [/Access Denied[\s\S]{0,400}(Reference #|errors\.edgesuite\.net)/i, "Akamai access denied"],
  [/cf-chl-|<title>\s*Just a moment\.\.\./i, "Cloudflare challenge"],
  [/<title>\s*(Attention Required|Pardon Our Interruption)/i, "Bot check interstitial"],
  [/^\s*blocked - redirecting/i, "Walmart bot block"],
  [/geo\.captcha-delivery\.com/i, "DataDome bot check"],
];

export function detectBlock(html: string, status: number): string | null {
  const head = html.slice(0, 200_000);
  for (const [re, label] of BLOCK_PATTERNS) if (re.test(head)) return label;
  if (status === 403 || status === 429 || status === 503) return `HTTP ${status}`;
  if (html.trim().length < 500) return "Empty or near-empty response";
  return null;
}
