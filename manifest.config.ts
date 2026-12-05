import { defineManifest } from "@crxjs/vite-plugin";
import pkg from "./package.json";

// Sensible default retailers — users can add more in Settings, which
// requests the additional host permission at runtime via
// chrome.permissions.request (see src/settings/components/Retailers.tsx).
const DEFAULT_RETAILER_ORIGINS = [
  "https://*.amazon.com/*",
  "https://*.bestbuy.com/*",
  "https://*.walmart.com/*",
  "https://*.target.com/*",
  // Rest of the product-check coverage checklist (src/shared/checklist.ts).
  "https://*.bhphotovideo.com/*",
  "https://*.newegg.com/*",
  "https://*.costco.com/*",
  "https://*.adorama.com/*",
];

export default defineManifest({
  manifest_version: 3,
  name: "DealAgent",
  description:
    "Agentic AI shopping assistant: checks product pages for real prices and better deals, and researches open-ended shopping questions. Personal use — calls the Anthropic API directly from the browser.",
  version: pkg.version,
  icons: {
    16: "public/icons/icon16.png",
    32: "public/icons/icon32.png",
    48: "public/icons/icon48.png",
    128: "public/icons/icon128.png",
  },
  action: {
    default_icon: {
      16: "public/icons/icon16.png",
      32: "public/icons/icon32.png",
    },
    default_title: "DealAgent",
  },
  side_panel: {
    default_path: "src/sidepanel/index.html",
  },
  options_page: "src/settings/index.html",
  background: {
    service_worker: "src/background/index.ts",
    type: "module",
  },
  permissions: [
    "sidePanel",
    "activeTab",
    "storage",
    "scripting",
    "alarms",
    "notifications",
    "offscreen",
  ],
  host_permissions: DEFAULT_RETAILER_ORIGINS,
  // Content script for the default retailers. Retailers added in Settings get
  // the same script registered at runtime via chrome.scripting.
  content_scripts: [
    {
      matches: DEFAULT_RETAILER_ORIGINS,
      js: ["src/content/index.ts"],
      run_at: "document_idle",
    },
  ],
  optional_host_permissions: ["https://*/*"],
});
