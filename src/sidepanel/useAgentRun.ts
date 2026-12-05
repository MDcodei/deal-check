import { useCallback, useEffect, useRef, useState } from "react";
import { AGENT_PORT, type PanelToWorker, type WorkerToPanel } from "../shared/messages";
import type { AgentResult, ExtractedProduct, RunUsage, TraceEvent } from "../shared/types";

export interface RunState {
  running: boolean;
  trace: TraceEvent[];
  result: AgentResult | null;
  error: { code: string; message: string } | null;
  usage: RunUsage | null;
}

const idle: RunState = { running: false, trace: [], result: null, error: null, usage: null };

/** Drives one agent run at a time over a long-lived port to the service worker. */
export function useAgentRun(onFinished?: () => void) {
  const [state, setState] = useState<RunState>(idle);
  const portRef = useRef<chrome.runtime.Port | null>(null);
  const pingRef = useRef<number | null>(null);

  const cleanup = useCallback(() => {
    if (pingRef.current) clearInterval(pingRef.current);
    pingRef.current = null;
    portRef.current?.disconnect();
    portRef.current = null;
  }, []);

  useEffect(() => cleanup, [cleanup]);

  const start = useCallback(
    (
      mode: "product_check" | "research",
      userText: string,
      page: ExtractedProduct | null,
      thorough = false,
      colorFlexible = false,
    ) => {
      cleanup();
      setState({ ...idle, running: true });
      const port = chrome.runtime.connect({ name: AGENT_PORT });
      portRef.current = port;
      const finish = (patch: Partial<RunState>) => {
        setState((s) => ({ ...s, ...patch, running: false }));
        cleanup();
        onFinished?.();
      };
      port.onMessage.addListener((m: WorkerToPanel) => {
        if (m.type === "TRACE") setState((s) => ({ ...s, trace: [...s.trace, m.event] }));
        else if (m.type === "RESULT") finish({ result: m.result, usage: m.usage });
        else if (m.type === "ERROR") finish({ error: { code: m.code, message: m.message }, usage: m.usage ?? null });
      });
      port.onDisconnect.addListener(() => {
        setState((s) =>
          s.running ? { ...s, running: false, error: { code: "disconnected", message: "Lost connection to the agent. Try again." } } : s,
        );
        cleanup();
      });
      const send = (m: PanelToWorker) => port.postMessage(m);
      send({ type: "RUN", mode, userText, page, thorough, colorFlexible });
      // Keep the MV3 service worker alive during long runs.
      pingRef.current = window.setInterval(() => send({ type: "PING" }), 20_000);
    },
    [cleanup, onFinished],
  );

  const cancel = useCallback(() => {
    portRef.current?.postMessage({ type: "CANCEL" } satisfies PanelToWorker);
  }, []);

  const reset = useCallback(() => {
    cleanup();
    setState(idle);
  }, [cleanup]);

  return { state, start, cancel, reset };
}
