"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getAuthHeaders } from "@/lib/auth-token";
import type { ClipboardType } from "@/lib/clipboard";
import { loadClipboardCursor } from "@/lib/clipboard-cursor";
import { consumeSSEStream } from "@/lib/sse";

export interface ClipboardEvent {
  index: number;
  type?: ClipboardType;
  clientName?: string;
}

const INITIAL_RECONNECT_DELAY_MS = 1000;
const MAX_RECONNECT_DELAY_MS = 30000;

// Listen to `/api/v1/clipboard/events` (SSE over fetch so Authorization Bearer
// headers are sent cleanly) while the tab is visible; abort the stream when
// hidden so background tabs hold zero server connections.
export default function useClipboardEvents({
  userId,
  enabled,
  paused,
}: {
  userId?: string;
  enabled: boolean;
  paused: boolean;
}) {
  const [hasNew, setHasNew] = useState(false);
  const [latestEvent, setLatestEvent] = useState<ClipboardEvent | null>(null);
  const latestIndexRef = useRef<number>(0);

  const recomputeHasNew = useCallback(
    (remoteIndex: number) => {
      if (!userId) {
        setHasNew(false);
        return;
      }
      setHasNew(
        remoteIndex > 0 && remoteIndex !== loadClipboardCursor(userId).index,
      );
    },
    [userId],
  );

  const applyEvent = useCallback(
    (event: ClipboardEvent) => {
      if (typeof event.index !== "number") {
        return;
      }
      latestIndexRef.current = event.index;
      setLatestEvent((prev) =>
        prev &&
        prev.index === event.index &&
        prev.type === event.type &&
        prev.clientName === event.clientName
          ? prev
          : event,
      );
      recomputeHasNew(event.index);
    },
    [recomputeHasNew],
  );

  // Re-evaluate `hasNew` immediately when a local sync finishes (`paused`
  // flips back to false after updating localStorage) or when another tab
  // updates localStorage.
  useEffect(() => {
    if (!paused) {
      recomputeHasNew(latestIndexRef.current);
    }
  }, [paused, recomputeHasNew]);

  useEffect(() => {
    if (!userId) {
      return;
    }
    const onStorage = () => recomputeHasNew(latestIndexRef.current);
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [userId, recomputeHasNew]);

  useEffect(() => {
    if (!enabled || paused || !userId || typeof window === "undefined") {
      return;
    }

    let disposed = false;
    let controller: AbortController | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let reconnectDelay = INITIAL_RECONNECT_DELAY_MS;

    function clearReconnectTimer() {
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    }

    function close() {
      clearReconnectTimer();
      if (controller) {
        controller.abort();
        controller = null;
      }
    }

    function scheduleReconnect() {
      if (disposed || document.visibilityState !== "visible") {
        return;
      }
      clearReconnectTimer();
      const delay = reconnectDelay;
      reconnectDelay = Math.min(reconnectDelay * 2, MAX_RECONNECT_DELAY_MS);
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        void connect();
      }, delay);
    }

    async function connect() {
      if (disposed || document.visibilityState !== "visible" || controller) {
        return;
      }
      clearReconnectTimer();
      const currentController = new AbortController();
      controller = currentController;

      try {
        const response = await fetch("/api/v1/clipboard/events", {
          headers: {
            Accept: "text/event-stream",
            ...getAuthHeaders(),
          },
          cache: "no-store",
          signal: currentController.signal,
        });

        if (response.status === 401 || response.status === 403) {
          return;
        }
        if (!response.ok || !response.body) {
          throw new Error(`SSE status ${response.status}`);
        }

        reconnectDelay = INITIAL_RECONNECT_DELAY_MS;
        await consumeSSEStream(response.body, (data) => {
          try {
            applyEvent(JSON.parse(data) as ClipboardEvent);
          } catch {
            // Ignore malformed event payloads.
          }
        });

        if (!currentController.signal.aborted) {
          scheduleReconnect();
        }
      } catch {
        if (!currentController.signal.aborted) {
          scheduleReconnect();
        }
      } finally {
        if (controller === currentController) {
          controller = null;
        }
      }
    }

    function onVisibilityChange() {
      if (document.visibilityState === "visible") {
        reconnectDelay = INITIAL_RECONNECT_DELAY_MS;
        void connect();
      } else {
        close();
      }
    }

    function onReconnectTrigger() {
      if (document.visibilityState === "visible") {
        reconnectDelay = INITIAL_RECONNECT_DELAY_MS;
        void connect();
      }
    }

    void connect();

    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("online", onReconnectTrigger);
    window.addEventListener("pageshow", onReconnectTrigger);

    return () => {
      disposed = true;
      close();
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("online", onReconnectTrigger);
      window.removeEventListener("pageshow", onReconnectTrigger);
    };
  }, [enabled, paused, userId, applyEvent]);

  return { hasNew, latestEvent };
}
