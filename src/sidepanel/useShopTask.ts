import { useCallback, useEffect, useRef, useState } from "react";
import { SHOP_PORT, type PanelToShop, type ShopToPanel } from "../shared/messages";
import type { ActivityEntry, CartOutcome, ShopTurn } from "../shared/shop/types";
import type { RunUsage } from "../shared/types";

export type ChatItem =
  | { kind: "user"; id: string; text: string }
  | { kind: "agent"; id: string; text: string }
  | { kind: "activity"; id: string }
  | { kind: "done"; id: string; status: string; summary: string; cartUrl: string | null; cart: CartOutcome[]; usage: RunUsage }
  | { kind: "error"; id: string; code: string; message: string; usage?: RunUsage };

export interface ShopState {
  items: ChatItem[];
  activity: Record<string, ActivityEntry>;
  running: boolean;
  /** Approval requests waiting for the user, by activity id. */
  pending: string[];
}

const uid = () => Math.random().toString(36).slice(2);

/** One shopping task at a time over a long-lived port; chat history stays in the panel. */
export function useShopTask(onFinished?: () => void) {
  const [state, setState] = useState<ShopState>({ items: [], activity: {}, running: false, pending: [] });
  const portRef = useRef<chrome.runtime.Port | null>(null);
  const pingRef = useRef<number | null>(null);
  const itemsRef = useRef<ChatItem[]>([]);
  useEffect(() => {
    itemsRef.current = state.items;
  }, [state.items]);

  const cleanup = useCallback(() => {
    if (pingRef.current) clearInterval(pingRef.current);
    pingRef.current = null;
    portRef.current?.disconnect();
    portRef.current = null;
  }, []);
  useEffect(() => cleanup, [cleanup]);

  const history = (items: ChatItem[]): ShopTurn[] =>
    items
      .flatMap((i): ShopTurn[] =>
        i.kind === "user" ? [{ role: "user", text: i.text }] : i.kind === "done" ? [{ role: "agent", text: i.summary }] : [],
      )
      .slice(-8);

  const send = useCallback(
    (goal: string) => {
      cleanup();
      const prior = history(itemsRef.current);
      setState((s) => ({ ...s, running: true, pending: [], items: [...s.items, { kind: "user", id: uid(), text: goal }] }));
      const port = chrome.runtime.connect({ name: SHOP_PORT });
      portRef.current = port;
      const finish = (item: ChatItem) => {
        setState((s) => ({ ...s, running: false, pending: [], items: [...s.items, item] }));
        cleanup();
        onFinished?.();
      };
      port.onMessage.addListener((m: ShopToPanel) => {
        if (m.type === "ACTIVITY")
          setState((s) => ({
            ...s,
            activity: { ...s.activity, [m.entry.id]: m.entry },
            items: s.activity[m.entry.id] ? s.items : [...s.items, { kind: "activity", id: m.entry.id }],
            pending: m.entry.status === "awaiting_approval" ? s.pending : s.pending.filter((p) => p !== m.entry.id),
          }));
        else if (m.type === "APPROVAL") setState((s) => ({ ...s, pending: [...s.pending, m.entry.id] }));
        else if (m.type === "TEXT") setState((s) => ({ ...s, items: [...s.items, { kind: "agent", id: uid(), text: m.text }] }));
        else if (m.type === "DONE") finish({ kind: "done", id: uid(), status: m.status, summary: m.summary, cartUrl: m.cartUrl, cart: m.cart, usage: m.usage });
        else if (m.type === "ERROR") finish({ kind: "error", id: uid(), code: m.code, message: m.message, usage: m.usage });
      });
      port.onDisconnect.addListener(() => {
        setState((s) =>
          s.running ? { ...s, running: false, pending: [], items: [...s.items, { kind: "error", id: uid(), code: "disconnected", message: "Lost connection to the agent." }] } : s,
        );
        cleanup();
      });
      port.postMessage({ type: "SHOP_RUN", goal, history: prior } satisfies PanelToShop);
      pingRef.current = window.setInterval(() => port.postMessage({ type: "PING" } satisfies PanelToShop), 20_000);
    },
    [cleanup, onFinished],
  );

  const decide = useCallback((id: string, approve: boolean) => {
    portRef.current?.postMessage({ type: "DECIDE", id, approve } satisfies PanelToShop);
    setState((s) => ({ ...s, pending: s.pending.filter((p) => p !== id) }));
  }, []);

  const stop = useCallback(() => portRef.current?.postMessage({ type: "CANCEL" } satisfies PanelToShop), []);
  const clear = useCallback(() => {
    cleanup();
    setState({ items: [], activity: {}, running: false, pending: [] });
  }, [cleanup]);

  return { state, send, decide, stop, clear };
}
