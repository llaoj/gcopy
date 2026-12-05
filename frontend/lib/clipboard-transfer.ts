import type { ClipboardType } from "./clipboard";
import {
  DecryptionError,
  decryptClipboardBlob,
  encryptClipboardBlob,
  isEncryptedBlob,
} from "./crypto";
import { safeDecodeURIComponent, validateFileSize } from "./file-utils";
import { DEFAULT_INLINE_CONTENT_LIMIT_MB } from "./system-info";
import { buildStreamDownloadUrl } from "./stream-upload";
import { UploadError, uploadBlobWithRetry } from "./upload";

export type UploadPayloadResult =
  | { outcome: "uploaded"; index: number; blobId: string; encrypted: boolean }
  | { outcome: "unauthorized" }
  | { outcome: "too_large"; sizeMB: string; limitMB: number }
  | { outcome: "server_error"; message: string }
  | { outcome: "timeout" }
  | { outcome: "network_error" }
  | { outcome: "unexpected_error"; message: string };

export type UnpackPayloadResult =
  | {
      outcome: "ok";
      blob: Blob;
      type: ClipboardType;
      fileName: string;
      encrypted: boolean;
    }
  | { outcome: "need_key" }
  | { outcome: "decrypt_failed" };

export async function fetchWithProgress(
  url: string,
  options: RequestInit,
  onProgress: (progress: number) => void,
  fetchImpl: typeof fetch = fetch,
): Promise<{ response: Response; blob: () => Promise<Blob> }> {
  const response = await fetchImpl(url, options);

  if (!response.ok || !response.body) {
    return {
      response,
      blob: () => response.blob(),
    };
  }

  const contentLength = response.headers.get("content-length");
  const total = contentLength ? parseInt(contentLength, 10) : 0;
  if (!total || Number.isNaN(total)) {
    return {
      response,
      blob: () => response.blob(),
    };
  }

  const reader = response.body.getReader();
  const stream = new ReadableStream({
    async start(controller) {
      let loaded = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        if (value) {
          loaded += value.length;
          onProgress(Math.min(100, Math.round((loaded / total) * 100)));
          controller.enqueue(value);
        }
      }
      controller.close();
    },
  });

  return {
    response,
    blob: async () => new Response(stream).blob(),
  };
}

export async function uploadClipboardPayload({
  blob,
  type,
  fileName,
  blobId,
  passphrase,
  inlineContentLimitMB,
  authHeaders,
  onProgress,
  onRetry,
  uploadImpl = uploadBlobWithRetry,
}: {
  blob: Blob;
  type: ClipboardType;
  fileName: string;
  blobId: string;
  passphrase: string;
  inlineContentLimitMB?: number;
  authHeaders: Record<string, string>;
  onProgress?: (progress: number) => void;
  onRetry?: () => void;
  uploadImpl?: typeof uploadBlobWithRetry;
}): Promise<UploadPayloadResult> {
  try {
    // Text and screenshots have no streaming fallback, so enforce the inline
    // limit against their plaintext size. Files are checked by the caller
    // before choosing between inline upload and streaming.
    if (type !== "file" && inlineContentLimitMB !== undefined) {
      const validation = validateFileSize(blob, inlineContentLimitMB);
      if (!validation.valid) {
        return {
          outcome: "too_large",
          sizeMB: (blob.size / (1024 * 1024)).toFixed(2),
          limitMB: inlineContentLimitMB,
        };
      }
    }

    const encrypted = passphrase.length > 0;
    let wireBlob = blob;
    let wireType: ClipboardType = type;
    let wireFileName = type === "file" ? encodeURIComponent(fileName) : "";

    if (encrypted) {
      wireBlob = await encryptClipboardBlob(
        blob,
        { type, mimeType: blob.type, fileName },
        passphrase,
      );
      wireType = "text";
      wireFileName = "";
    }

    const response = await uploadImpl({
      url: "/api/v1/clipboard",
      blob: wireBlob,
      headers: {
        ...authHeaders,
        "Content-Type": wireBlob.type,
        "X-Type": wireType,
        "X-FileName": wireFileName,
      },
      onProgress,
      onRetry,
    });

    if (response.status === 401) {
      return { outcome: "unauthorized" };
    }

    if (response.status === 413) {
      return {
        outcome: "too_large",
        sizeMB: (wireBlob.size / (1024 * 1024)).toFixed(2),
        limitMB: inlineContentLimitMB ?? DEFAULT_INLINE_CONTENT_LIMIT_MB,
      };
    }

    if (response.status !== 200) {
      try {
        const body = JSON.parse(response.body) as { message?: string };
        return {
          outcome: "server_error",
          message: body.message || response.body,
        };
      } catch {
        return { outcome: "server_error", message: response.body };
      }
    }

    const index = Number(response.headers.get("x-index"));
    if (!Number.isInteger(index) || index <= 0) {
      return { outcome: "network_error" };
    }

    return { outcome: "uploaded", index, blobId, encrypted };
  } catch (err) {
    if (err instanceof UploadError) {
      return {
        outcome: err.kind === "timeout" ? "timeout" : "network_error",
      };
    }
    return { outcome: "unexpected_error", message: String(err) };
  }
}

export async function unpackClipboardPayload({
  blob,
  rawType,
  rawFileNameHeader,
  passphrase,
}: {
  blob: Blob;
  rawType: ClipboardType;
  rawFileNameHeader: string | null;
  passphrase: string;
}): Promise<UnpackPayloadResult> {
  const encrypted = await isEncryptedBlob(blob);
  if (!encrypted) {
    return {
      outcome: "ok",
      blob,
      type: rawType,
      fileName: safeDecodeURIComponent(rawFileNameHeader),
      encrypted: false,
    };
  }

  if (!passphrase) {
    return { outcome: "need_key" };
  }

  try {
    const decrypted = await decryptClipboardBlob(blob, passphrase);
    return {
      outcome: "ok",
      blob: decrypted.blob,
      type: decrypted.metadata.type,
      fileName: decrypted.metadata.fileName ?? "",
      encrypted: true,
    };
  } catch (err) {
    if (err instanceof DecryptionError) {
      return { outcome: "decrypt_failed" };
    }
    throw err;
  }
}

export function triggerStreamBrowserDownload(
  token: string,
  fileName?: string,
): void {
  const anchor = document.createElement("a");
  anchor.href = buildStreamDownloadUrl(token);
  anchor.download = fileName ?? "";
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}
