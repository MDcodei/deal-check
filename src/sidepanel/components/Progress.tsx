import { useEffect, useId, useRef, useState } from "react";
import type { TraceEvent } from "../../shared/types";
import { Collapse } from "./bits";
import { Alert, Check, Chevron } from "./icons";

/**
 * Live trace: a slim animated progress area while running (current step +
 * expandable step list), collapsed to a one-line "Done" afterwards.
 */
export function Progress({ events, running, failed, onStop }: { events: TraceEvent[]; running: boolean; failed: boolean; onStop: () => void }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const end = useRef<HTMLLIElement>(null);
  // Block body on purpose: scrollIntoView() returns a Promise in current Chrome,
  // and an effect's return value is treated as its cleanup.
  useEffect(() => {
    if (open) void end.current?.scrollIntoView({ block: "nearest" });
  }, [events.length, open]);
  if (!events.length && !running) return null;
  const t0 = events[0]?.at ?? 0;
  const current = [...events].reverse().find((e) => e.type !== "error")?.text ?? "Starting…";
  const steps = events.filter((e) => e.type === "tool").length;

  return (
    <section className="card progress" aria-live="polite" aria-busy={running}>
      {running ? (
        <>
          <div className="progress-head">
            <span className="progress-step" title={current}>
              {current}
            </span>
            <button className="secondary" onClick={onStop} style={{ padding: "4px 10px", fontSize: "var(--text-xs)" }}>
              Stop
            </button>
          </div>
          <div className="bar" role="progressbar" aria-label="Checking" />
        </>
      ) : (
        <div className="done-line">
          {failed ? <Alert size={16} /> : <Check size={16} />}
          <span>{failed ? "Stopped" : "Done"}</span>
          <span className="muted">· {steps} tool calls</span>
        </div>
      )}
      <button className="ghost" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)} style={{ alignSelf: "flex-start", fontSize: "var(--text-xs)" }}>
        {open ? "Hide log" : `Show log (${events.length} entries)`} <Chevron size={14} />
      </button>
      <Collapse open={open} id={id}>
        <ol className="steps">
          {events.map((e, i) => (
            <li key={i} className={e.type === "error" ? "err" : undefined} ref={i === events.length - 1 ? end : undefined}>
              <span className="t">{((e.at - t0) / 1000).toFixed(0)}s</span>
              <span>{e.text}</span>
            </li>
          ))}
        </ol>
      </Collapse>
    </section>
  );
}
