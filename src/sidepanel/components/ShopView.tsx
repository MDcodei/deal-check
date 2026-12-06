import { useEffect, useRef, useState } from "react";
import { formatUsd } from "../../shared/pricing";
import type { ActivityEntry } from "../../shared/shop/types";
import { useShopTask, type ChatItem } from "../useShopTask";
import { CostEstimate } from "./CostEstimate";
import { SafeLink } from "./bits";
import { Alert, Check, External } from "./icons";
import { RunCost } from "./ResultView";

const EXAMPLES = [
  "Find the cheapest new Sony WH-1000XM5 in black and add it to my cart",
  "Best wireless earbuds under $100; add the top pick to my cart",
  "Compare this product's price at Best Buy, Target and Walmart",
];

const STATUS: Record<ActivityEntry["status"], { icon: string; cls: string; text: string }> = {
  planned: { icon: "·", cls: "si-muted", text: "Planned" },
  awaiting_approval: { icon: "?", cls: "si-warn", text: "Needs your approval" },
  approved: { icon: "✓", cls: "si-ok", text: "Approved" },
  denied: { icon: "✕", cls: "si-muted", text: "Declined" },
  running: { icon: "…", cls: "si-muted", text: "Running" },
  done: { icon: "✓", cls: "si-ok", text: "Done" },
  blocked: { icon: "⛔", cls: "si-bad", text: "Stopped by a hard limit" },
  failed: { icon: "!", cls: "si-bad", text: "Failed" },
};

export function ShopView({
  hidden,
  canRun,
  blockedReason,
  remaining,
  taskCap,
  onFinished,
}: {
  hidden: boolean;
  canRun: boolean;
  blockedReason: string | null;
  remaining: number | null;
  taskCap: number;
  onFinished: () => void;
}) {
  const { state, send, decide, stop, clear } = useShopTask(onFinished);
  const [goal, setGoal] = useState("");
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    void end.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [state.items.length, state.pending.length]);

  const submit = () => {
    const g = goal.trim();
    if (!g || state.running || !canRun) return;
    setGoal("");
    send(g);
  };

  return (
    <div className="shop" hidden={hidden}>
      {state.items.length === 0 && (
        <section className="card state">
          <h2>Shop with DealAgent</h2>
          <p>
            Tell it what you want. It researches real prices, and can add the item to your cart in this browser. You approve each
            action, and it always stops at the cart: you check out yourself.
          </p>
          <div className="examples">
            {EXAMPLES.map((e) => (
              <button key={e} className="example" onClick={() => setGoal(e)}>
                {e}
              </button>
            ))}
          </div>
        </section>
      )}

      <div className="chat" aria-live="polite">
        {state.items.map((it) => (
          <Item key={it.id} it={it} activity={state.activity} pending={state.pending} decide={decide} />
        ))}
        {state.running && (
          <div className="thinking">
            <span className="bar" style={{ flex: 1 }} />
            <button className="secondary stop" onClick={stop}>
              Stop
            </button>
          </div>
        )}
        <div ref={end} />
      </div>

      <section className="card composer">
        {blockedReason && <p className="small warn-text">{blockedReason}</p>}
        <label className="sr-only" htmlFor="goal">
          What should DealAgent shop for?
        </label>
        <textarea
          id="goal"
          className="input"
          rows={2}
          placeholder={state.items.length ? "Reply or give a new goal…" : "What are you shopping for?"}
          value={goal}
          maxLength={600}
          onChange={(e) => setGoal(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              submit();
            }
          }}
        />
        <div className="composer-row">
          <div className="estimate">
            <CostEstimate kind="shop" remaining={remaining} />
            <span className="muted">Stops at {formatUsd(taskCap)} per task.</span>
          </div>
          {state.items.length > 0 && !state.running && (
            <button className="ghost" onClick={clear}>
              New chat
            </button>
          )}
          <button className="primary" onClick={submit} disabled={!goal.trim() || state.running || !canRun}>
            Send
          </button>
        </div>
      </section>
    </div>
  );
}

function Item({
  it,
  activity,
  pending,
  decide,
}: {
  it: ChatItem;
  activity: Record<string, ActivityEntry>;
  pending: string[];
  decide: (id: string, yes: boolean) => void;
}) {
  if (it.kind === "user") return <div className="bubble user">{it.text}</div>;
  if (it.kind === "agent") return <div className="bubble agent">{it.text}</div>;
  if (it.kind === "activity") {
    const a = activity[it.id];
    if (!a) return null;
    const waiting = pending.includes(a.id);
    return waiting ? <ApprovalCard a={a} decide={decide} /> : <ActivityRow a={a} />;
  }
  if (it.kind === "error")
    return (
      <section className="card state error-state" role="alert">
        <h2>{it.code === "aborted" ? "Stopped" : "The task didn't finish"}</h2>
        <p>{it.message}</p>
        {it.usage && <RunCost usage={it.usage} />}
      </section>
    );
  return (
    <section className={`card handoff ${it.status === "added_to_cart" ? "ok" : ""}`}>
      <div className="handoff-head">
        {it.status === "added_to_cart" ? <Check /> : <Alert size={16} />}
        <strong>{HANDOFF[it.status] ?? "Done"}</strong>
      </div>
      <p>{it.summary}</p>
      {it.cart.length > 0 && (
        <ul className="diffs">
          {it.cart.map((c, i) => (
            <li key={i}>
              <strong>{c.retailerName}</strong>: {c.message}
            </li>
          ))}
        </ul>
      )}
      {it.cartUrl && (
        <SafeLink href={it.cartUrl} className="primary view-btn">
          Open cart <External />
        </SafeLink>
      )}
      <p className="small muted">DealAgent stops here. Review the cart and check out yourself.</p>
      <RunCost usage={it.usage} />
    </section>
  );
}

const HANDOFF: Record<string, string> = {
  added_to_cart: "Added to cart",
  ready_for_review: "Ready for your review",
  needs_user: "Your turn",
  answered: "Done",
  could_not_complete: "Couldn't complete",
};

function ActivityRow({ a }: { a: ActivityEntry }) {
  const s = STATUS[a.status];
  return (
    <div className={`act ${a.write ? "write" : ""}`}>
      <span className={`status-icon ${s.cls}`} aria-label={s.text} title={s.text}>
        {s.icon}
      </span>
      <div>
        <div className="act-summary">
          {a.summary}
          {a.autoApproved && <span className="badge badge-fetched">auto-approved</span>}
        </div>
        {a.detail && <div className="act-detail">{a.detail}</div>}
      </div>
    </div>
  );
}

function ApprovalCard({ a, decide }: { a: ActivityEntry; decide: (id: string, yes: boolean) => void }) {
  return (
    <section className="card approval" role="alertdialog" aria-label="Approve action">
      <div className="small muted">DealAgent wants to</div>
      <strong>{a.summary}</strong>
      {a.url && <div className="small muted">{a.url.replace(/^https?:\/\/(www\.)?/, "").slice(0, 70)}</div>}
      <div className="state-actions">
        <button className="primary" onClick={() => decide(a.id, true)} autoFocus>
          Approve
        </button>
        <button className="secondary" onClick={() => decide(a.id, false)}>
          Decline
        </button>
      </div>
    </section>
  );
}
