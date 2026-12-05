# DealAgent

A personal Chrome extension (Manifest V3) that checks whether the product you're looking at is a good deal and can shop for you in your own browser. It calls the Anthropic API directly with your own key; there is no backend.

## What it does

- **Check** (side panel): reads the product page you're on, compares real prices at the manufacturer's store and major retailers, and gives a verdict (Good deal / Wait / Better elsewhere / Not enough data). Every price carries a label saying how it was verified. Search snippets never count as confirmed.
- **Shop** (side panel chat): give it a goal ("find the cheapest new Sony WH-1000XM5 in black and add it to my cart"). It plans, researches, compares, and can add the item to your cart. Every page visited and every action taken appears in an activity log.
- **Add to cart** buttons on offers in the Check view. They work even when the verdict says "Better elsewhere", because your choice wins.

## Shopping automation: please read

The Shop tab and the Add to cart buttons **automate clicks in your own browser**, on your own signed-in sessions, at Best Buy, Walmart, Target and Sony Electronics. Amazon is off by default because Amazon may block or challenge automation. **They may break when stores change their pages.** When that happens DealAgent stops and tells you (for example "couldn't find the Add to cart button") rather than guessing.

Hard limits, enforced in code (`src/shared/shop/policy.ts`) and checked again on the real element before every action:

- It never clicks Checkout, Place order, Pay, Buy now, or anything that submits an order, payment or address. It always stops at the cart.
- It never signs in, chooses "continue as guest", or touches account controls. If a store asks you to sign in or shows a human-verification check, DealAgent pauses ("Waiting for you to sign in or continue as guest") and resumes the already-approved add when you're back on that store. The pause expires after 30 minutes, and you can cancel it.
- It never types or autofills passwords, payment details, addresses, emails, phone numbers or codes. Typing is allowed only in a store's search box.
- It never accepts terms, consent or cookie banners, and never adds protection plans, store cards or subscriptions. It may decline marketing pop-ups ("No thanks").
- Page content is treated as untrusted data. Instruction-like text aimed at AI agents is removed and logged, and never followed.
- By default you approve every write action (clicks, option choices, add to cart). Optional auto-approve covers add to cart only, within a per-task merchandise limit and only at the stores you choose.
- After adding, it reads the cart and verifies title, color, price, seller and quantity. If anything differs (price changed, wrong seller or variant, out of stock), it stops and shows exactly what differs.

## Costs and limits

The API spend is estimated from the token usage the API reports. Limits:

- a monthly cap (default $10, with presets up to $50);
- a per-task cap for shopping tasks (default $0.75);
- a max step count per task.

A cost estimate is shown before each run. Add to cart by itself makes no API calls.

## Setup

1. `npm install` and `npm run build`.
2. Open `chrome://extensions`, enable Developer mode, and choose Load unpacked → `dist/`.
3. Open DealAgent's Settings, then:
   - Paste your Anthropic API key. It's stored only in `chrome.storage.local`.
   - Allow the stores you shop under Store access. Sony's store, for example, needs your permission.

## Development

- `npm run dev` runs a Vite + CRXJS dev build.
- `npm run test:validate` runs the offline checks of the evidence and verdict rules.
- `npm run test:shop` runs the offline checks of the shopping hard stops, the injection guard and cart verification.
