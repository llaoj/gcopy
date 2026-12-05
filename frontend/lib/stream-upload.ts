export const STREAM_CHUNK_BYTES = 8 * 1024 * 1024; // 8 MiB
const MAX_CHUNK_RETRIES = 3;
const DEFAULT_RETRY_BASE_DELAY_MS = 800;

export type StreamPushResult =
  | { outcome: "completed" }
  | { outcome: "paused" }
  | { outcome: "aborted" }
  | { outcome: "superseded" }
  | { outcome: "unauthorized" }
  | { outcome: "failed"; message: string };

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
  const response = await fetchImpl("/api/v1/clipboard", {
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
    await fetchImpl("/api/v1/clipboard", {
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
    return "/api/v1/clipboard";
  }
  return `/api/v1/clipboard?token=${encodeURIComponent(trimmed)}`;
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
  fetchImpl = fetch,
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
  fetchImpl?: typeof fetch;
}): Promise<StreamPushResult> {
  let offset = Math.max(0, startOffset);
  let attempt = 0;

  while (offset < blob.size) {
    if (signal.aborted) {
      return { outcome: "aborted" };
    }

    const end = Math.min(offset + chunkSize, blob.size);
    const chunk = blob.slice(offset, end);

    let response: Response;
    try {
      response = await fetchImpl("/api/v1/clipboard", {
        method: "PUT",
        headers: {
          ...headers,
          "Content-Type": "application/octet-stream",
          "X-Index": String(index),
          "X-Offset": String(offset),
        },
        body: chunk,
        signal,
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
      const rawNext = response.headers.get("x-offset");
      const nextOffset = rawNext !== null ? Number(rawNext) : end;
      offset =
        Number.isFinite(nextOffset) && nextOffset > offset ? nextOffset : end;
      const percent =
        blob.size > 0
          ? Math.min(100, Math.round((offset / blob.size) * 100))
          : 100;
      onProgress?.(percent, offset);
      continue;
    }

    if (response.status === 409) {
      const rawExpected = response.headers.get("x-offset");
      const expectedOffset = rawExpected !== null ? Number(rawExpected) : -1;
      if (!Number.isFinite(expectedOffset) || expectedOffset < 0) {
        return { outcome: "paused" };
      }
      attempt = 0;
      offset = expectedOffset;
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
