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
  stream?: boolean;
  pullOffset?: number;
}

const INITIAL_RECONNECT_DELAY_MS = 1000;
const MAX_RECONNECT_DELAY_MS = 30000;

// Listen to `/api/v1/clipboard/events` (SSE over fetch so Authorization Bearer
// headers are sent cleanly) while the tab is visible (or hosting an active
// large-file stream via `keepAlive`); abort the stream when hidden otherwise so
// idle background tabs hold zero server connections.
export default function useClipboardEvents({
  userId,
  enabled,
  paused,
  keepAlive = false,
  onEvent,
}: {
  userId?: string;
  enabled: boolean;
  paused: boolean;
  keepAlive?: boolean;
  onEvent?: (event: ClipboardEvent) => void;
}) {
  const [hasNew, setHasNew] = useState(false);
  const [latestEvent, setLatestEvent] = useState<ClipboardEvent | null>(null);
  const latestIndexRef = useRef<number>(0);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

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
        prev.clientName === event.clientName &&
        prev.stream === event.stream &&
        prev.pullOffset === event.pullOffset
          ? prev
          : event,
      );
      recomputeHasNew(event.index);
      onEventRef.current?.(event);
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
    const handleStorage = () => recomputeHasNew(latestIndexRef.current);
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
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

    function canConnect() {
      return keepAlive || document.visibilityState === "visible";
    }

    function scheduleReconnect() {
      if (disposed || !canConnect()) {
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
      if (disposed || !canConnect() || controller) {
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
      } catch {
        // Network error or intentional stream abort; handled below.
      } finally {
        if (controller === currentController) {
          controller = null;
        }
      }

      if (!currentController.signal.aborted) {
        scheduleReconnect();
      }
    }

    function handleVisibilityChange() {
      if (document.visibilityState === "visible") {
        reconnectDelay = INITIAL_RECONNECT_DELAY_MS;
        void connect();
      } else if (!keepAlive) {
        close();
      }
    }

    function handleReconnect() {
      if (canConnect()) {
        reconnectDelay = INITIAL_RECONNECT_DELAY_MS;
        void connect();
      }
    }

    void connect();

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("online", handleReconnect);
    window.addEventListener("pageshow", handleReconnect);

    return () => {
      disposed = true;
      close();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("online", handleReconnect);
      window.removeEventListener("pageshow", handleReconnect);
    };
  }, [enabled, paused, keepAlive, userId, applyEvent]);

  const refreshHasNew = useCallback(() => {
    recomputeHasNew(latestIndexRef.current);
  }, [recomputeHasNew]);

  return { hasNew, latestEvent, refreshHasNew };
}
