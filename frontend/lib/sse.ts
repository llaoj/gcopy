// The server sends an SSE heartbeat comment every 25s. A 45s idle deadline
// leaves ~20s of delivery jitter past a heartbeat; no chunk for that long means
// the connection is dead (e.g. NAT/proxy timeout or a half-open socket after a
// network switch) and is canceled so the caller can reconnect and resync from
// the initial snapshot.
export const SSE_IDLE_TIMEOUT_MS = 45_000;

export class SSEIdleTimeoutError extends Error {
  constructor() {
    super("SSE stream idle timeout");
    this.name = "SSEIdleTimeoutError";
  }
}

// Consumes a Server-Sent Events (SSE) ReadableStream and invokes `onData` with
// each complete event's joined `data:` payload. A stalled stream is canceled
// and rejected with SSEIdleTimeoutError after `idleTimeoutMs`.
export async function consumeSSEStream(
  body: ReadableStream<Uint8Array>,
  onData: (data: string) => void,
  { idleTimeoutMs = SSE_IDLE_TIMEOUT_MS }: { idleTimeoutMs?: number } = {},
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let dataLines: string[] = [];
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  let idleTimedOut = false;
  let lastActivityAt = Date.now();

  const clearIdleTimer = () => {
    if (idleTimer !== null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  };

  const handleIdle = () => {
    idleTimer = null;
    const idleFor = Date.now() - lastActivityAt;
    if (idleFor < idleTimeoutMs) {
      // A chunk arrived after this callback was queued (e.g. a throttled
      // background timer); wait out the remainder instead of reconnecting.
      idleTimer = setTimeout(handleIdle, idleTimeoutMs - idleFor);
      return;
    }
    idleTimedOut = true;
    // Canceling the reader unblocks the pending read() and closes the
    // underlying connection; the caller schedules a reconnect.
    void reader.cancel().catch(() => {});
  };

  // Records activity and restarts the inactivity watchdog.
  const resetIdleTimer = () => {
    if (idleTimeoutMs <= 0) {
      return;
    }
    lastActivityAt = Date.now();
    clearIdleTimer();
    idleTimer = setTimeout(handleIdle, idleTimeoutMs);
  };

  const flushEvent = () => {
    if (dataLines.length === 0) {
      return;
    }
    onData(dataLines.join("\n"));
    dataLines = [];
  };

  const processLine = (rawLine: string) => {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (line === "") {
      flushEvent();
      return;
    }
    if (line.startsWith(":")) {
      // SSE keepalive comment.
      return;
    }
    if (line.startsWith("data:")) {
      const value = line.slice(5);
      dataLines.push(value.startsWith(" ") ? value.slice(1) : value);
    }
  };

  try {
    resetIdleTimer();
    while (true) {
      let value: Uint8Array | undefined;
      let done = false;
      try {
        const result = await reader.read();
        value = result.value;
        done = result.done;
      } catch (err) {
        if (!idleTimedOut) {
          throw err;
        }
        break;
      }
      if (done) {
        break;
      }
      resetIdleTimer();
      if (!value) {
        continue;
      }
      buffer += decoder.decode(value, { stream: true });
      let newlineIndex = buffer.indexOf("\n");
      while (newlineIndex !== -1) {
        processLine(buffer.slice(0, newlineIndex));
        buffer = buffer.slice(newlineIndex + 1);
        newlineIndex = buffer.indexOf("\n");
      }
    }

    buffer += decoder.decode();
    if (buffer.length > 0) {
      processLine(buffer);
    }
    flushEvent();

    if (idleTimedOut) {
      throw new SSEIdleTimeoutError();
    }
  } finally {
    clearIdleTimer();
    reader.releaseLock();
  }
}
