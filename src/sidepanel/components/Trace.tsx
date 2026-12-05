import { useEffect, useRef } from "react";
import type { TraceEvent } from "../../shared/types";

const ICON: Record<string, string> = {
  web_search: "🔎",
  web_fetch: "📄",
  fetch_page: "📄",
  get_price_history: "📈",
  get_preferences: "⚙️",
  update_preferences: "💾",
};

export function Trace({ events, running }: { events: TraceEvent[]; running: boolean }) {
  const end = useRef<HTMLLIElement>(null);
  // Block body on purpose: an effect's return value is its cleanup, and in
  // current Chrome scrollIntoView() returns a Promise, which React would later
  // try to call ("d is not a function").
  useEffect(() => {
    void end.current?.scrollIntoView({ block: "nearest" });
  }, [events.length]);
  if (!events.length && !running) return null;
  return (
    <section className="trace" aria-live="polite">
      <ol>
        {events.map((e, i) => (
          <li key={i} className={`trace-${e.type}`}>
            <span className="trace-icon">{e.type === "tool" ? ICON[e.tool] ?? "•" : e.type === "error" ? "⚠️" : "•"}</span>
            <span>{e.text}</span>
          </li>
        ))}
        {running && (
          <li className="trace-status" ref={end}>
            <span className="spinner" aria-hidden /> <span className="muted">Working…</span>
          </li>
        )}
      </ol>
    </section>
  );
}
