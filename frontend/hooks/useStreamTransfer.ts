"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import type { ClipboardEvent } from "@/hooks/useClipboardEvents";
import { getAuthHeaders, loadAuthToken } from "@/lib/auth-token";
import {
  loadClipboardCursor,
  saveClipboardCursor,
} from "@/lib/clipboard-cursor";
import { triggerStreamBrowserDownload } from "@/lib/clipboard-transfer";
import { loadEncryptionPassphrase } from "@/lib/encryption-passphrase";
import { Log, LogLevel, SyncDirection } from "@/lib/log";
import {
  deleteStreamClipboard,
  pushStreamChunks,
  registerStreamClipboard,
} from "@/lib/stream-upload";

export type StreamTransferStatus = "waiting" | "streaming";

interface ActiveStream {
  index: number;
  file: File;
  abortController: AbortController | null;
  // Offset of the push currently in flight. A duplicate pullOffset event (for
  // example the SSE initial snapshot arriving right after a live event) must
  // not abort and restart the same push.
  startedOffset: number | null;
}

export default function useStreamTransfer({
  userId,
  addLog,
  updateProgressLog,
  setSyncDirection,
  onSetFileName,
  onClearFileName,
  onCursorUpdated,
  onUnauthorized,
}: {
  userId?: string;
  addLog: (log: Log) => void;
  updateProgressLog: (message: string) => void;
  setSyncDirection: (direction: SyncDirection) => void;
  onSetFileName: (fileName: string) => void;
  onClearFileName: () => void;
  onCursorUpdated: () => void;
  onUnauthorized: () => Promise<void>;
}) {
  const t = useTranslations("SyncClipboard");
  const [streamStatus, setStreamStatus] = useState<StreamTransferStatus | null>(
    null,
  );
  const activeStreamRef = useRef<ActiveStream | null>(null);

  const isActivelyStreaming = useCallback(
    () => Boolean(activeStreamRef.current?.abortController),
    [],
  );

  const getActiveStreamIndex = useCallback(
    () => activeStreamRef.current?.index ?? 0,
    [],
  );

  const clearActiveStream = useCallback(() => {
    const current = activeStreamRef.current;
    if (current?.abortController) {
      current.abortController.abort();
    }
    activeStreamRef.current = null;
    setStreamStatus(null);
  }, []);

  const confirmInterruptActiveStream = useCallback((): boolean => {
    const current = activeStreamRef.current;
    if (!current || !current.abortController) {
      return true;
    }
    const confirmed = window.confirm(
      t("logs.streamReplaceConfirm", { fileName: current.file.name }),
    );
    if (!confirmed) {
      return false;
    }
    clearActiveStream();
    return true;
  }, [clearActiveStream, t]);

  const handleCancelTransfer = useCallback(async () => {
    const current = activeStreamRef.current;
    if (!current) {
      return;
    }
    const streamIndex = current.index;
    clearActiveStream();
    onClearFileName();
    setSyncDirection(null);
    addLog({ message: t("logs.streamCanceled"), level: LogLevel.Warn });
    await deleteStreamClipboard({
      index: streamIndex,
      headers: getAuthHeaders(),
    });
  }, [addLog, clearActiveStream, onClearFileName, setSyncDirection, t]);

  const startStreamOffer = useCallback(
    async (file: File, maxInlineMB: number): Promise<boolean> => {
      clearActiveStream();
      const { status, index } = await registerStreamClipboard({
        fileName: file.name,
        fileSize: file.size,
        mimeType: file.type,
        headers: getAuthHeaders(),
      });

      if (status === 401) {
        await onUnauthorized();
        return false;
      }

      if (status !== 200 || index <= 0) {
        addLog({
          message: t("logs.uploadNetworkError"),
          level: LogLevel.Error,
        });
        return false;
      }

      if (loadEncryptionPassphrase(userId).length > 0) {
        addLog({
          message: t("logs.streamE2eeWarning", { limit: maxInlineMB }),
          level: LogLevel.Warn,
        });
      }

      const { blobId: lastBlobId } = loadClipboardCursor(userId);
      saveClipboardCursor(userId, { index, blobId: lastBlobId });
      onCursorUpdated();

      activeStreamRef.current = {
        index,
        file,
        abortController: null,
        startedOffset: null,
      };
      setStreamStatus("waiting");
      onSetFileName(file.name);
      addLog({
        message: t("logs.streamWaiting", {
          size: (file.size / (1024 * 1024)).toFixed(2),
        }),
        level: LogLevel.Success,
      });
      return true;
    },
    [
      addLog,
      clearActiveStream,
      onCursorUpdated,
      onSetFileName,
      onUnauthorized,
      t,
      userId,
    ],
  );

  const downloadRemoteStream = useCallback(
    (remoteIndex: number, clientName?: string | null, fileName?: string) => {
      const { blobId: localBlobId } = loadClipboardCursor(userId);
      saveClipboardCursor(userId, {
        index: remoteIndex,
        blobId: localBlobId,
      });
      onCursorUpdated();

      triggerStreamBrowserDownload(loadAuthToken(), fileName);
      onClearFileName();

      if (clientName) {
        addLog({
          message: t("logs.received", {
            type: t("file"),
            index: remoteIndex,
            clientName,
          }),
        });
      }
      addLog({
        message: t("logs.streamDownloadStarted"),
        level: LogLevel.Success,
      });
    },
    [addLog, onClearFileName, onCursorUpdated, t, userId],
  );

  const handleClipboardEvent = useCallback(
    (event: ClipboardEvent) => {
      const current = activeStreamRef.current;
      if (!current) {
        return;
      }

      if (event.index !== current.index) {
        clearActiveStream();
        onClearFileName();
        setSyncDirection(null);
        if (event.index === 0) {
          addLog({ message: t("logs.streamCanceled"), level: LogLevel.Warn });
        }
        return;
      }

      if (typeof event.pullOffset !== "number") {
        return;
      }

      const offset = Math.max(0, event.pullOffset);
      if (
        current.abortController !== null &&
        current.startedOffset === offset
      ) {
        return;
      }

      current.abortController?.abort();
      const controller = new AbortController();
      current.abortController = controller;
      current.startedOffset = offset;
      setStreamStatus("streaming");
      setSyncDirection("out");

      const initialPercent =
        current.file.size > 0
          ? Math.min(100, Math.round((offset / current.file.size) * 100))
          : 0;
      addLog({ message: t("logs.streamStarted") });
      addLog({
        message: `${t("logs.uploading")} ${initialPercent}%`,
        isProgress: true,
      });

      void (async () => {
        const result = await pushStreamChunks({
          blob: current.file,
          index: current.index,
          startOffset: offset,
          headers: getAuthHeaders(),
          signal: controller.signal,
          onProgress: (percent) => {
            updateProgressLog(`${t("logs.uploading")} ${percent}%`);
          },
          onRetry: () => {
            addLog({
              message: t("logs.uploadRetrying"),
              level: LogLevel.Warn,
            });
          },
        });

        if (
          activeStreamRef.current !== current ||
          current.abortController !== controller
        ) {
          return;
        }
        current.abortController = null;
        current.startedOffset = null;

        switch (result.outcome) {
          case "completed":
            setStreamStatus("waiting");
            setSyncDirection(null);
            addLog({
              message: t("logs.uploaded", {
                type: t("file"),
                index: current.index,
              }),
              level: LogLevel.Success,
            });
            break;
          case "paused":
            setStreamStatus("waiting");
            setSyncDirection(null);
            addLog({
              message: t("logs.streamPaused"),
              level: LogLevel.Warn,
            });
            break;
          case "superseded":
            clearActiveStream();
            onClearFileName();
            setSyncDirection(null);
            break;
          case "unauthorized":
            clearActiveStream();
            setSyncDirection(null);
            await onUnauthorized();
            break;
          case "failed":
            setStreamStatus("waiting");
            setSyncDirection(null);
            addLog({ message: result.message, level: LogLevel.Error });
            break;
          case "aborted":
            break;
        }
      })();
    },
    [
      addLog,
      clearActiveStream,
      onClearFileName,
      onUnauthorized,
      setSyncDirection,
      t,
      updateProgressLog,
    ],
  );

  useEffect(() => {
    if (streamStatus === null) {
      return;
    }
    const handlePageHide = () => {
      const current = activeStreamRef.current;
      if (!current) {
        return;
      }
      current.abortController?.abort();
      void deleteStreamClipboard({
        index: current.index,
        headers: getAuthHeaders(),
        keepalive: true,
      });
    };
    window.addEventListener("pagehide", handlePageHide);
    return () => window.removeEventListener("pagehide", handlePageHide);
  }, [streamStatus]);

  return {
    streamStatus,
    isActivelyStreaming,
    getActiveStreamIndex,
    startStreamOffer,
    downloadRemoteStream,
    handleClipboardEvent,
    confirmInterruptActiveStream,
    clearActiveStream,
    handleCancelTransfer,
  };
}
