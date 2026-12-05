import type { ExtractedProduct } from "../../shared/types";
import { BrandStoreAccess } from "./BrandStoreAccess";
import { CostEstimate } from "./CostEstimate";

interface Props {
  product: ExtractedProduct;
  note: string;
  setNote: (v: string) => void;
  thorough: boolean;
  setThorough: (v: boolean) => void;
  colorFlexible: boolean;
  setColorFlexible: (v: boolean) => void;
  remaining: number | null;
  canRun: boolean;
  overCap: boolean;
  extracting: boolean;
  onCheck: () => void;
  onRescan: () => void;
}

export function CheckForm(p: Props) {
  return (
    <section className="card form" aria-label="Check this deal">
      <BrandStoreAccess product={p.product} />
      <label className="sr-only" htmlFor="note">
        Optional note
      </label>
      <input
        id="note"
        className="input"
        placeholder="Optional note, e.g. need it by Friday"
        value={p.note}
        onChange={(e) => p.setNote(e.target.value)}
        maxLength={300}
      />
      <Switch
        id="thorough"
        checked={p.thorough}
        onChange={p.setThorough}
        label="Thorough"
        help="Also checks refurbished/open-box, bundles and coupon pricing. Slower, costs more."
      />
      <Switch
        id="color"
        checked={p.colorFlexible}
        onChange={p.setColorFlexible}
        label="Color is flexible"
        help="Same model in another color may count toward the verdict (always labeled)."
      />
      <hr className="divider" />
      <CostEstimate kind={p.thorough ? "product_check_thorough" : "product_check"} remaining={p.remaining} />
      <button className="primary cta" onClick={p.onCheck} disabled={!p.canRun}>
        {p.thorough ? "Check thoroughly" : "Check this deal"}
      </button>
      <button className="ghost" onClick={p.onRescan} disabled={p.extracting} style={{ alignSelf: "center" }}>
        Re-scan page
      </button>
      {p.overCap && <p className="warn-text small">Monthly spending cap reached. Raise it in Settings.</p>}
    </section>
  );
}

function Switch(p: { id: string; checked: boolean; onChange: (v: boolean) => void; label: string; help: string }) {
  return (
    <label className="switch-row" htmlFor={p.id}>
      <span className="label">{p.label}</span>
      <input
        id={p.id}
        className="switch"
        type="checkbox"
        role="switch"
        aria-checked={p.checked}
        checked={p.checked}
        onChange={(e) => p.onChange(e.target.checked)}
      />
      <span className="help">{p.help}</span>
    </label>
  );
}
