import Anthropic from "@anthropic-ai/sdk";
import { useEffect, useState } from "react";
import { MODEL } from "../../shared/pricing";
import { clearApiKey, getApiKey, setApiKey } from "../../shared/storage";

type Status = { kind: "idle" } | { kind: "checking" } | { kind: "ok"; text: string } | { kind: "err"; text: string };

export function ApiKey() {
  const [stored, setStored] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [status, setStatus] = useState<Status>({ kind: "idle" });

  useEffect(() => {
    getApiKey().then(setStored);
  }, []);

  const verifyAndSave = async () => {
    const key = draft.trim();
    if (!key) return;
    setStatus({ kind: "checking" });
    try {
      // Model lookup is a free call; it confirms the key works and can see the model.
      const client = new Anthropic({ apiKey: key, dangerouslyAllowBrowser: true, maxRetries: 0 });
      await client.models.retrieve(MODEL);
      await setApiKey(key);
      setStored(key);
      setDraft("");
      setStatus({ kind: "ok", text: `Key works and can use ${MODEL}. Saved.` });
    } catch (e) {
      if (e instanceof Anthropic.AuthenticationError) setStatus({ kind: "err", text: "That key was rejected by Anthropic." });
      else if (e instanceof Anthropic.NotFoundError) setStatus({ kind: "err", text: `Key works but ${MODEL} isn't available to it.` });
      else if (e instanceof Anthropic.APIConnectionError) setStatus({ kind: "err", text: "Couldn't reach api.anthropic.com." });
      else setStatus({ kind: "err", text: `Check failed: ${(e as Error).message}` });
    }
  };

  const remove = async () => {
    await clearApiKey();
    setStored(null);
    setStatus({ kind: "idle" });
  };

  return (
    <section>
      <h2>Anthropic API key</h2>
      <p className="muted small">
        Stored only in this browser (chrome.storage.local) and sent only to api.anthropic.com. This extension is for
        personal use: the key is used directly from the browser.
      </p>
      {stored ? (
        <p>
          Saved key: <code>{stored.slice(0, 10)}…{stored.slice(-4)}</code>{" "}
          <button className="link" onClick={remove}>
            Remove
          </button>
        </p>
      ) : (
        <p className="warn-text">No key saved.</p>
      )}
      <div className="row">
        <input
          className="input"
          type="password"
          autoComplete="off"
          placeholder="sk-ant-…"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />
        <button className="primary" onClick={verifyAndSave} disabled={!draft.trim() || status.kind === "checking"}>
          {status.kind === "checking" ? "Checking…" : stored ? "Replace" : "Save"}
        </button>
      </div>
      {status.kind === "ok" && <p className="status-ok small">{status.text}</p>}
      {status.kind === "err" && <p className="status-err small">{status.text}</p>}
    </section>
  );
}
