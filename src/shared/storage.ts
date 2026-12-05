// Typed wrappers over chrome.storage.local. Everything DealAgent persists
// lives here: API key, settings, preferences, spending, price history.

import type { PriceObservation, Preferences, TrackedItem } from "./types";
import { emptyPreferences } from "./prefs";

export const DEFAULT_RETAILERS = ["amazon.com", "bestbuy.com", "walmart.com", "target.com"];
export const DEFAULT_MONTHLY_CAP_USD = 5;

export interface Settings {
  monthlyCapUsd: number;
  /** Retailer domains the user has enabled (host permissions + content script). */
  retailers: string[];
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
}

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
