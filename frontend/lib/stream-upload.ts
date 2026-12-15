// Keep chunks small: some deployments sit behind a proxy that buffers the whole
// upload before forwarding it, so the receiver sees no bytes until a chunk
// completes. An 8 MiB chunk can exceed the server's receiver wait timeout on a
// slow uplink; 1 MiB starts streaming much sooner.
export const STREAM_CHUNK_BYTES = 1 * 1024 * 1024; // 1 MiB
const STREAM_CHUNK_URL = "/api/v1/clipboard";
const MAX_CHUNK_RETRIES = 3;
const DEFAULT_RETRY_BASE_DELAY_MS = 800;
const DEFAULT_PROGRESS_THROTTLE_MS = 200;

export type StreamPushResult =
  | { outcome: "completed" }
  | { outcome: "paused" }
  | { outcome: "aborted" }
  | { outcome: "superseded" }
  | { outcome: "unauthorized" }
  | { outcome: "failed"; message: string };

export interface StreamChunkPutRequest {
  headers: Record<string, string>;
  body: Blob;
  signal: AbortSignal;
  onUploadProgress?: (loadedBytes: number) => void;
}

export interface StreamChunkPutResponse {
  status: number;
  offsetHeader: string | null;
}

export type StreamChunkPut = (
  request: StreamChunkPutRequest,
) => Promise<StreamChunkPutResponse>;

export async function registerStreamClipboard({
  fileName,
  fileSize,
  mimeType,
  headers,
  fetchImpl = fetch,
}: {
  fileName: string;
  fileSize: number;
  mimeType: string;
  headers: Record<string, string>;
  fetchImpl?: typeof fetch;
}): Promise<{ status: number; index: number }> {
  const response = await fetchImpl(STREAM_CHUNK_URL, {
    method: "POST",
    headers: {
      ...headers,
      "Content-Type": mimeType || "application/octet-stream",
      "X-Type": "file",
      "X-FileName": encodeURIComponent(fileName),
      "X-FileSize": String(fileSize),
      "X-Stream": "true",
    },
  });

  const index = Number(response.headers.get("x-index")) || 0;
  return { status: response.status, index };
}

export async function deleteStreamClipboard({
  index,
  headers,
  keepalive = false,
  fetchImpl = fetch,
}: {
  index: number;
  headers: Record<string, string>;
  keepalive?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<void> {
  if (index <= 0) {
    return;
  }
  try {
    await fetchImpl(STREAM_CHUNK_URL, {
      method: "DELETE",
      headers: {
        ...headers,
        "X-Index": String(index),
      },
      keepalive,
    });
  } catch {
    // Ignore teardown network failures (e.g. tab closing).
  }
}

export function buildStreamDownloadUrl(token: string): string {
  const trimmed = token.trim();
  if (!trimmed) {
    return STREAM_CHUNK_URL;
  }
  return `${STREAM_CHUNK_URL}?token=${encodeURIComponent(trimmed)}`;
}

function waitWithSignal(ms: number, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve(false);
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve(true);
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

// putChunkWithXHR is the browser transport. XHR is used instead of fetch
// because only `xhr.upload.onprogress` exposes the bytes handed to the network
// while a chunk is still in flight.
function putChunkWithXHR({
  headers,
  body,
  signal,
  onUploadProgress,
}: StreamChunkPutRequest): Promise<StreamChunkPutResponse> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let settled = false;

    const settle = (finish: () => void) => {
      if (settled) {
        return;
      }
      settled = true;
      signal.removeEventListener("abort", handleAbort);
      finish();
    };

    const handleAbort = () => xhr.abort();

    xhr.open("PUT", STREAM_CHUNK_URL, true);
    for (const [name, value] of Object.entries(headers)) {
      xhr.setRequestHeader(name, value);
    }
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        onUploadProgress?.(event.loaded);
      }
    };
    xhr.onload = () => {
      settle(() =>
        resolve({
          status: xhr.status,
          offsetHeader: xhr.getResponseHeader("X-Offset"),
        }),
      );
    };
    xhr.onerror = () => settle(() => reject(new Error("network")));
    xhr.onabort = () =>
      settle(() => reject(new DOMException("Aborted", "AbortError")));

    if (signal.aborted) {
      settle(() => reject(new DOMException("Aborted", "AbortError")));
      return;
    }
    signal.addEventListener("abort", handleAbort, { once: true });
    xhr.send(body);
  });
}

export async function pushStreamChunks({
  blob,
  index,
  startOffset,
  chunkSize = STREAM_CHUNK_BYTES,
  headers,
  signal,
  onProgress,
  onRetry,
  retryBaseDelayMs = DEFAULT_RETRY_BASE_DELAY_MS,
  progressThrottleMs = DEFAULT_PROGRESS_THROTTLE_MS,
  putImpl,
}: {
  blob: Blob;
  index: number;
  startOffset: number;
  chunkSize?: number;
  headers: Record<string, string>;
  signal: AbortSignal;
  onProgress?: (percent: number, sentBytes: number) => void;
  onRetry?: () => void;
  retryBaseDelayMs?: number;
  progressThrottleMs?: number;
  // putImpl injects a transport for tests or non-browser environments.
  // Production always uses XHR so upload progress is observable.
  putImpl?: StreamChunkPut;
}): Promise<StreamPushResult> {
  let offset = Math.max(0, startOffset);
  let attempt = 0;
  let displayedPercent =
    blob.size > 0 ? Math.min(99, Math.round((offset / blob.size) * 100)) : 0;
  let lastProgressAt = 0;

  const put: StreamChunkPut = putImpl ?? putChunkWithXHR;

  // reportSent shows transport-level progress inside the current chunk.
  const reportSent = (chunkStart: number, loadedBytes: number) => {
    if (!onProgress || blob.size <= 0) {
      return;
    }
    const sent = Math.min(blob.size, chunkStart + loadedBytes);
    const percent = Math.min(99, Math.floor((sent / blob.size) * 100));
    if (percent <= displayedPercent) {
      return;
    }
    const now = Date.now();
    if (progressThrottleMs > 0 && now - lastProgressAt < progressThrottleMs) {
      return;
    }
    displayedPercent = percent;
    lastProgressAt = now;
    onProgress(percent, sent);
  };

  // reportAcked calibrates the displayed progress with the server-confirmed
  // offset. It is also the only path that may report 100%.
  const reportAcked = (ackedOffset: number) => {
    if (!onProgress || blob.size <= 0) {
      return;
    }
    const complete = ackedOffset >= blob.size;
    const percent = complete
      ? 100
      : Math.min(99, Math.floor((ackedOffset / blob.size) * 100));
    if (percent <= displayedPercent) {
      return;
    }
    displayedPercent = percent;
    lastProgressAt = Date.now();
    onProgress(percent, ackedOffset);
  };

  while (offset < blob.size) {
    if (signal.aborted) {
      return { outcome: "aborted" };
    }

    const chunkStart = offset;
    const end = Math.min(chunkStart + chunkSize, blob.size);
    const chunk = blob.slice(chunkStart, end);

    let response: StreamChunkPutResponse;
    try {
      response = await put({
        headers: {
          ...headers,
          "Content-Type": "application/octet-stream",
          "X-Index": String(index),
          "X-Offset": String(chunkStart),
        },
        body: chunk,
        signal,
        onUploadProgress: (loadedBytes) => reportSent(chunkStart, loadedBytes),
      });
    } catch {
      if (signal.aborted) {
        return { outcome: "aborted" };
      }
      if (attempt >= MAX_CHUNK_RETRIES) {
        return { outcome: "failed", message: "Network error while streaming" };
      }
      onRetry?.();
      const ok = await waitWithSignal(retryBaseDelayMs * 2 ** attempt, signal);
      if (!ok) {
        return { outcome: "aborted" };
      }
      attempt += 1;
      continue;
    }

    if (response.status === 200) {
      attempt = 0;
      const rawNext = response.offsetHeader;
      const parsedNext = rawNext !== null ? Number(rawNext) : NaN;
      offset =
        Number.isFinite(parsedNext) && parsedNext > chunkStart
          ? parsedNext
          : end;
      reportAcked(offset);
      continue;
    }

    if (response.status === 409) {
      const rawExpected = response.offsetHeader;
      const expectedOffset = rawExpected !== null ? Number(rawExpected) : -1;
      if (!Number.isFinite(expectedOffset) || expectedOffset < 0) {
        return { outcome: "paused" };
      }
      attempt = 0;
      offset = expectedOffset;
      reportAcked(expectedOffset);
      continue;
    }

    if (response.status === 410) {
      return { outcome: "superseded" };
    }

    if (response.status === 401) {
      return { outcome: "unauthorized" };
    }

    if (response.status >= 500 && attempt < MAX_CHUNK_RETRIES) {
      onRetry?.();
      const ok = await waitWithSignal(retryBaseDelayMs * 2 ** attempt, signal);
      if (!ok) {
        return { outcome: "aborted" };
      }
      attempt += 1;
      continue;
    }

    return {
      outcome: "failed",
      message: `Stream upload failed (${response.status})`,
    };
  }

  return { outcome: "completed" };
}
