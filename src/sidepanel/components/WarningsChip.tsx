import { useId, useState } from "react";
import { Collapse } from "./bits";
import { Alert, Chevron } from "./icons";

export function WarningsChip({ items }: { items: string[] }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  if (!items.length) return null;
  return (
    <section>
      <button className="chip-btn" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
        <Alert /> {items.length} warning{items.length === 1 ? "" : "s"} <Chevron size={14} />
      </button>
      <Collapse open={open} id={id}>
        <ul className="warn-list">
          {items.map((w, i) => (
            <li key={i}>{w}</li>
          ))}
        </ul>
      </Collapse>
    </section>
  );
}
