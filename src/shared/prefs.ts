import type { Preferences } from "./types";
import type { PreferenceChange } from "../background/agent/tools";

/** Empty preferences: nothing is assumed about the user until they say so. */
export function emptyPreferences(): Preferences {
  return {
    preferredRetailers: [],
    avoidedRetailers: [],
    avoidMarketplaceSellers: false,
    likedBrands: [],
    dislikedBrands: [],
    budgetNotes: [],
    otherNotes: [],
  };
}

const LIST_FIELDS = [
  "preferredRetailers",
  "avoidedRetailers",
  "likedBrands",
  "dislikedBrands",
  "budgetNotes",
  "otherNotes",
] as const;
type ListField = (typeof LIST_FIELDS)[number];

export function applyPreferenceChange(prefs: Preferences, change: PreferenceChange): Preferences {
  const next: Preferences = structuredClone(prefs);
  const value = String(change.value ?? "").trim();

  if (change.field === "avoidMarketplaceSellers") {
    if (!/^(true|false)$/i.test(value)) throw new Error("avoidMarketplaceSellers takes 'true' or 'false'");
    next.avoidMarketplaceSellers = value.toLowerCase() === "true";
    return next;
  }
  if (!(LIST_FIELDS as readonly string[]).includes(change.field)) throw new Error(`Unknown field ${change.field}`);
  if (!value) throw new Error("value must not be empty");
  if (value.length > 200) throw new Error("value too long (max 200 chars)");

  const field = change.field as ListField;
  const list = next[field];
  const same = (x: string) => x.toLowerCase() === value.toLowerCase();
  if (change.action === "remove") {
    next[field] = list.filter((x) => !same(x));
  } else if (change.action === "set") {
    next[field] = [value];
  } else if (!list.some(same)) {
    list.push(value);
  }

  // Keep preferred/avoided retailers (and liked/disliked brands) mutually exclusive.
  if (change.action === "add") {
    const opposite: Partial<Record<ListField, ListField>> = {
      preferredRetailers: "avoidedRetailers",
      avoidedRetailers: "preferredRetailers",
      likedBrands: "dislikedBrands",
      dislikedBrands: "likedBrands",
    };
    const o = opposite[field];
    if (o) next[o] = next[o].filter((x) => !same(x));
  }
  return next;
}
