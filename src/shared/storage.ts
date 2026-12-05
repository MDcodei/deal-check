// Typed wrappers over chrome.storage.local. Everything DealAgent persists
// lives here: API key, settings, preferences, spending, price history.

import type { PriceObservation, Preferences, TrackedItem } from "./types";
import { emptyPreferences } from "./prefs";
import { DEFAULT_SHOP_SETTINGS, type ActivityEntry, type CartIntent, type CartOutcome, type ShopSettings } from "./shop/types";

// Keep in sync with manifest.config.ts host_permissions.
export const DEFAULT_RETAILERS = [
  "amazon.com",
  "bestbuy.com",
  "walmart.com",
  "target.com",
  "bhphotovideo.com",
  "newegg.com",
  "costco.com",
  "adorama.com",
];
export const DEFAULT_MONTHLY_CAP_USD = 10;
/** Presets offered in Settings. */
export const MONTHLY_CAP_PRESETS = [5, 10, 20, 50];

export interface Settings {
  monthlyCapUsd: number;
  /** Retailer domains the user has enabled (host permissions + content script). */
  retailers: string[];
  /**
   * "Color is flexible": same-model offers in other colors may count toward
   * the verdict (clearly labeled). Off by default.
   */
  colorFlexible: boolean;
  /** Shopping agent capabilities, approvals and limits. */
  shop: ShopSettings;
}

/** One finished shopping task, for the activity history in Settings. */
export interface ShopTaskRecord {
  id: string;
  goal: string;
  startedAt: number;
  endedAt: number;
  status: string;
  summary: string;
  costUsd: number;
  activity: ActivityEntry[];
}

export interface Spend {
  /** "YYYY-MM" in local time. */
  month: string;
  usd: number;
  runs: number;
}

interface Schema {
  apiKey: string;
  settings: Settings;
  preferences: Preferences;
  spend: Spend;
  /** urlKey → observations recorded by this extension. */
  priceHistory: Record<string, PriceObservation[]>;
  tracked: TrackedItem[];
  /** Costs (USD) of recent completed runs per run kind, newest last. */
  runStats: Partial<Record<RunKind, number[]>>;
  shopHistory: ShopTaskRecord[];
  /** A cart add paused for sign-in; resumed when the user returns to the retailer. */
  pendingCart: CartIntent | null;
  /** Latest cart outcome, shown in the panel until dismissed. */
  lastCartOutcome: CartOutcome | null;
}

export type RunKind = "product_check" | "product_check_thorough" | "research" | "shop";

async function get<K extends keyof Schema>(key: K): Promise<Schema[K] | undefined> {
  const r = await chrome.storage.local.get(key);
  return r[key] as Schema[K] | undefined;
}

async function set<K extends keyof Schema>(key: K, value: Schema[K]): Promise<void> {
  await chrome.storage.local.set({ [key]: value });
}

// --- API key ----------------------------------------------------------------

export async function getApiKey(): Promise<string | null> {
  const k = await get("apiKey");
  return k && k.trim() ? k.trim() : null;
}
export const setApiKey = (key: string) => set("apiKey", key.trim());
export const clearApiKey = () => chrome.storage.local.remove("apiKey");

// --- Settings -----------------------------------------------------------------

export async function getSettings(): Promise<Settings> {
  const s = await get("settings");
  return {
    monthlyCapUsd: s?.monthlyCapUsd ?? DEFAULT_MONTHLY_CAP_USD,
    retailers: s?.retailers ?? DEFAULT_RETAILERS,
    colorFlexible: s?.colorFlexible ?? false,
    shop: { ...DEFAULT_SHOP_SETTINGS, ...(s?.shop ?? {}) },
  };
}
export async function updateSettings(patch: Partial<Settings>): Promise<Settings> {
  const next = { ...(await getSettings()), ...patch };
  await set("settings", next);
  return next;
}

// --- Preferences --------------------------------------------------------------

export async function getPreferences(): Promise<Preferences> {
  return { ...emptyPreferences(), ...((await get("preferences")) ?? {}) };
}
export const setPreferences = (p: Preferences) => set("preferences", p);

// --- Spending -----------------------------------------------------------------

export function currentMonth(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export async function getSpend(): Promise<Spend> {
  const s = await get("spend");
  const month = currentMonth();
  return s && s.month === month ? s : { month, usd: 0, runs: 0 };
}

export async function addSpend(usd: number, countRun = false): Promise<Spend> {
  const s = await getSpend();
  const next = { ...s, usd: s.usd + usd, runs: s.runs + (countRun ? 1 : 0) };
  await set("spend", next);
  return next;
}

// --- Price history ------------------------------------------------------------

export async function getPriceHistory(key: string): Promise<PriceObservation[]> {
  return (await get("priceHistory"))?.[key] ?? [];
}

export async function addPriceObservation(key: string, obs: PriceObservation): Promise<void> {
  const all = (await get("priceHistory")) ?? {};
  all[key] = [...(all[key] ?? []), obs];
  await set("priceHistory", all);
}

export async function getTracked(): Promise<TrackedItem[]> {
  return (await get("tracked")) ?? [];
}
export const setTracked = (items: TrackedItem[]) => set("tracked", items);

// --- Run cost stats (for the pre-run estimate) -------------------------------

const MAX_STATS = 10;

export async function recordRunCost(kind: RunKind, usd: number): Promise<void> {
  const all = (await get("runStats")) ?? {};
  all[kind] = [...(all[kind] ?? []), Math.round(usd * 10000) / 10000].slice(-MAX_STATS);
  await set("runStats", all);
}

export async function getRunCosts(kind: RunKind): Promise<number[]> {
  return (await get("runStats"))?.[kind] ?? [];
}

// --- Shopping tasks -------------------------------------------------------------

const MAX_HISTORY = 30;

export async function getShopHistory(): Promise<ShopTaskRecord[]> {
  return (await get("shopHistory")) ?? [];
}
export async function addShopHistory(rec: ShopTaskRecord): Promise<void> {
  await set("shopHistory", [...(await getShopHistory()), rec].slice(-MAX_HISTORY));
}
export const clearShopHistory = () => chrome.storage.local.remove(["shopHistory", "lastCartOutcome"]);

export const getPendingCart = async () => (await get("pendingCart")) ?? null;
export const setPendingCart = (i: CartIntent | null) => set("pendingCart", i);
export const getLastCartOutcome = async () => (await get("lastCartOutcome")) ?? null;
export const setLastCartOutcome = (o: CartOutcome | null) => set("lastCartOutcome", o);
