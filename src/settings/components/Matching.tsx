import { useColorFlexible } from "../../shared/useColorFlexible";

export function Matching() {
  const [flexible, setFlexible] = useColorFlexible();
  return (
    <section>
      <h2>Matching</h2>
      <label className="toggle">
        <input type="checkbox" checked={flexible} onChange={(e) => setFlexible(e.target.checked)} />
        Color is flexible
      </label>
      <p className="muted small">
        Off (default): only the exact color you're viewing can support a verdict. Other colors of the same model are still
        listed separately. On: confirmed, in-stock offers for other colors of the same model can count too, and are labeled
        as another color. Also available as a toggle in the side panel.
      </p>
    </section>
  );
}
