import { useEffect, useState } from "react";
import { retailerById } from "../../shared/shop/retailers";
import type { CartIntent, CartOutcome } from "../../shared/shop/types";
import { getLastCartOutcome, getPendingCart, setLastCartOutcome, setPendingCart } from "../../shared/storage";
import { SafeLink } from "./bits";
import { Alert, Check, Clock, External } from "./icons";

/** Pending (paused) cart add + the latest cart outcome, from storage so they survive panel restarts. */
export function CartStatus() {
  const [pending, setPending] = useState<CartIntent | null>(null);
  const [outcome, setOutcome] = useState<CartOutcome | null>(null);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const load = async () => {
      setPending(await getPendingCart());
      setOutcome(await getLastCartOutcome());
    };
    load();
    const on = (ch: Record<string, chrome.storage.StorageChange>) => {
      if (ch.pendingCart || ch.lastCartOutcome) load();
    };
    chrome.storage.onChanged.addListener(on);
    const t = window.setInterval(() => setNow(Date.now()), 15000);
    return () => {
      chrome.storage.onChanged.removeListener(on);
      clearInterval(t);
    };
  }, []);

  const live = pending && pending.expiresAt > now ? pending : null;
  const showOutcome = outcome && !(live && outcome.status === "waiting_signin") && now - outcome.at < 60 * 60 * 1000;

  return (
    <>
      {live && <PendingBanner p={live} now={now} />}
      {showOutcome && <OutcomeCard o={outcome!} onDismiss={() => setLastCartOutcome(null)} />}
    </>
  );
}

function PendingBanner({ p, now }: { p: CartIntent; now: number }) {
  const r = retailerById(p.retailer);
  const mins = Math.max(1, Math.round((p.expiresAt - now) / 60000));
  const goToTab = async () => {
    const t = p.tabId !== null ? await chrome.tabs.get(p.tabId).catch(() => null) : null;
    if (t?.id !== undefined) {
      await chrome.tabs.update(t.id, { active: true });
      if (t.windowId !== undefined) await chrome.windows.update(t.windowId, { focused: true });
    } else await chrome.tabs.create({ url: p.productUrl });
  };
  return (
    <section className="card pending" role="status" aria-live="polite">
      <div className="pending-head">
        <Clock size={16} />
        <strong>{p.status === "resuming" ? `Adding to your ${r.name} cart…` : p.reason === "challenge" ? `Waiting for you to complete ${r.name}'s verification check` : "Waiting for you to sign in or continue as guest"}</strong>
      </div>
      <p className="small">
        {p.expected.title.slice(0, 70)}
        {p.expected.variant ? ` · ${p.expected.variant}` : ""}
        {p.expected.price !== null ? ` · $${p.expected.price.toFixed(2)}` : ""} · qty {p.quantity}
      </p>
      <p className="small muted">
        {p.reason === "challenge"
          ? "Complete the check yourself in the store's tab. DealAgent never does these."
          : `Sign in or choose guest yourself on ${r.name}. DealAgent never touches sign-in.`}{" "}
        When you're back on {r.name}, it adds the item automatically with the same checks. Expires in {mins} min.
      </p>
      <div className="state-actions">
        <button className="secondary" onClick={goToTab}>
          Go to {r.name}
        </button>
        <button className="ghost" onClick={() => setPendingCart(null)}>
          Cancel
        </button>
      </div>
    </section>
  );
}

const TITLE: Record<CartOutcome["status"], string> = {
  added: "Added to cart",
  unverified: "Added to cart (not fully verified)",
  mismatch: "Stopped: something differs",
  failed: "Couldn't add to cart",
  waiting_signin: "Waiting for you",
};

function OutcomeCard({ o, onDismiss }: { o: CartOutcome; onDismiss: () => void }) {
  const ok = o.status === "added" || o.status === "unverified";
  return (
    <section className={`card handoff ${o.status === "added" ? "ok" : ""}`} role="status">
      <div className="handoff-head">
        {o.status === "added" ? <Check /> : <Alert size={16} />}
        <strong>
          {TITLE[o.status]} · {o.retailerName}
        </strong>
      </div>
      <p>{o.message}</p>
      {o.diffs.length > 0 && (
        <ul className="diffs">
          {o.diffs.map((d, i) => (
            <li key={i}>
              <strong>{d.field}</strong>: approved {d.expected}; found {d.found}
            </li>
          ))}
        </ul>
      )}
      <div className="state-actions">
        {(ok || o.status === "mismatch") && (
          <SafeLink href={o.cartUrl} className="primary view-btn">
            Open cart <External />
          </SafeLink>
        )}
        {!ok && o.status !== "mismatch" && (
          <SafeLink href={o.productUrl} className="secondary view-btn">
            Open product page <External />
          </SafeLink>
        )}
        <button className="ghost" onClick={onDismiss}>
          Dismiss
        </button>
      </div>
      {ok && <p className="small muted">DealAgent stops at the cart. Review it and check out yourself.</p>}
    </section>
  );
}
