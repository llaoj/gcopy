"use client";

import { useCallback, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import useAuth from "@/hooks/useAuth";
import useClipboardEvents from "@/hooks/useClipboardEvents";
import useFileTransfer from "@/hooks/useFileTransfer";
import useLog from "@/hooks/useLog";
import useStreamTransfer from "@/hooks/useStreamTransfer";
import useSyncPrompt from "@/hooks/useSyncPrompt";
import useSystemInfo from "@/hooks/useSystemInfo";
import { getAuthHeaders } from "@/lib/auth-token";
import {
  ClipboardPermissionError,
  ClipboardType,
  clipboardRead,
  clipboardWriteBlob,
  clipboardWriteBlobPromise,
  hashBlob,
  isClipboardType,
  normalizeClipboardBlob,
  toPngBlob,
  toTextBlob,
} from "@/lib/clipboard";
import {
  loadClipboardCursor,
  saveClipboardCursor,
} from "@/lib/clipboard-cursor";
import {
  fetchWithProgress,
  unpackClipboardPayload,
  uploadClipboardPayload,
} from "@/lib/clipboard-transfer";
import { getClientDevice } from "@/lib/device";
import { loadEncryptionPassphrase } from "@/lib/encryption-passphrase";
import { downloadBlob, safeDecodeURIComponent } from "@/lib/file-utils";
import { LogLevel, SyncDirection } from "@/lib/log";
import { redirectToLogin } from "@/lib/navigation";
import { saveHistoryItem } from "@/models/history-store";

export default function useClipboardSync() {
  const t = useTranslations("SyncClipboard");
  const router = useRouter();
  const { loggedIn, userId, logout } = useAuth();
  const { systemInfo } = useSystemInfo();
  const { logs, addLog, resetLog, updateProgressLog } = useLog();

  const [syncedFileName, setSyncedFileName] = useState("");
  const [quickText, setQuickText] = useState("");
  const [syncDirection, setSyncDirection] = useState<SyncDirection>(null);
  const refreshHasNewRef = useRef<() => void>(() => {});

  const handleCursorUpdated = useCallback(() => {
    refreshHasNewRef.current();
  }, []);

  const clearSyncedFileName = useCallback(() => {
    setSyncedFileName("");
  }, []);

  const handleUnauthorized = useCallback(async () => {
    await logout();
    redirectToLogin(router);
  }, [logout, router]);

  const ensureLoggedIn = useCallback(async () => {
    if (!loggedIn) {
      redirectToLogin(router);
      return false;
    }
    return true;
  }, [loggedIn, router]);

  const {
    streamStatus,
    isActivelyStreaming,
    getActiveStreamIndex,
    startStreamOffer,
    downloadRemoteStream,
    handleClipboardEvent,
    confirmInterruptActiveStream,
    clearActiveStream,
    handleCancelTransfer,
  } = useStreamTransfer({
    userId,
    addLog,
    updateProgressLog,
    setSyncDirection,
    onSetFileName: setSyncedFileName,
    onClearFileName: clearSyncedFileName,
    onCursorUpdated: handleCursorUpdated,
    onUnauthorized: handleUnauthorized,
  });

  const restoreIdleDirection = useCallback(() => {
    setSyncDirection(isActivelyStreaming() ? "out" : null);
  }, [isActivelyStreaming]);

  const pushPayloadToServer = useCallback(
    async (
      blob: Blob,
      type: ClipboardType,
      fileName: string,
      blobId: string,
    ): Promise<{
      index: number;
      blobId: string;
      encrypted: boolean;
    } | null> => {
      addLog({ message: t("logs.uploading"), isProgress: true });
      setSyncDirection("out");

      try {
        const result = await uploadClipboardPayload({
          blob,
          type,
          fileName,
          blobId,
          passphrase: loadEncryptionPassphrase(userId),
          inlineContentLimitMB: systemInfo?.inlineContentLimitMB,
          authHeaders: getAuthHeaders(),
          onProgress: (progress) => {
            updateProgressLog(`${t("logs.uploading")} ${progress}%`);
          },
          onRetry: () => {
            addLog({ message: t("logs.uploadRetrying"), level: LogLevel.Warn });
          },
        });

        switch (result.outcome) {
          case "uploaded":
            return {
              index: result.index,
              blobId: result.blobId,
              encrypted: result.encrypted,
            };
          case "unauthorized":
            await handleUnauthorized();
            return null;
          case "too_large":
            addLog({
              message: t("logs.fileTooLarge", {
                size: result.sizeMB,
                limit: result.limitMB,
              }),
              level: LogLevel.Error,
            });
            return null;
          case "timeout":
            addLog({ message: t("logs.uploadTimeout"), level: LogLevel.Error });
            return null;
          case "network_error":
            addLog({
              message: t("logs.uploadNetworkError"),
              level: LogLevel.Error,
            });
            return null;
          case "server_error":
          case "unexpected_error":
            addLog({ message: result.message, level: LogLevel.Error });
            return null;
        }
      } finally {
        restoreIdleDirection();
      }
    },
    [
      addLog,
      handleUnauthorized,
      restoreIdleDirection,
      systemInfo,
      t,
      updateProgressLog,
      userId,
    ],
  );

  const { fileUploading, handleFilesChange, shareHistoryItem } =
    useFileTransfer({
      userId,
      inlineContentLimitMB: systemInfo?.inlineContentLimitMB,
      ensureLoggedIn,
      confirmInterruptActiveStream,
      clearActiveStream,
      startStreamOffer,
      pushPayloadToServer,
      onSetFileName: setSyncedFileName,
      onClearFileName: clearSyncedFileName,
      addLog,
      resetLog,
    });

  const uploadClipboardBlob = useCallback(
    async (blob: Blob): Promise<boolean> => {
      const normalized = await normalizeClipboardBlob(blob);
      if (!normalized) {
        addLog({
          message: t("logs.unsupportedFormat", { format: blob.type }),
          level: LogLevel.Error,
        });
        return false;
      }

      const { type, blob: processedBlob } = normalized;
      const nextBlobId = await hashBlob(processedBlob);
      const { blobId: lastBlobId } = loadClipboardCursor(userId);
      if (nextBlobId === lastBlobId) {
        addLog({ message: t("logs.unchanged") });
        return false;
      }

      clearActiveStream();
      clearSyncedFileName();

      const uploaded = await pushPayloadToServer(
        processedBlob,
        type,
        "",
        nextBlobId,
      );
      if (!uploaded) {
        return false;
      }

      saveClipboardCursor(userId, uploaded);
      await saveHistoryItem({
        index: uploaded.index,
        blobId: uploaded.blobId,
        data: processedBlob,
        type,
      });

      addLog({
        message: t(
          uploaded.encrypted ? "logs.uploadedEncrypted" : "logs.uploaded",
          {
            type: t(type),
            index: uploaded.index,
          },
        ),
        level: LogLevel.Success,
      });
      return true;
    },
    [
      addLog,
      clearActiveStream,
      clearSyncedFileName,
      pushPayloadToServer,
      t,
      userId,
    ],
  );

  const handlePastedFile = useCallback(
    async (file: File) => {
      try {
        if (await ensureLoggedIn()) {
          await uploadClipboardBlob(file);
        }
      } finally {
        restoreIdleDirection();
      }
    },
    [ensureLoggedIn, restoreIdleDirection, uploadClipboardBlob],
  );

  const {
    prompt,
    promptRef,
    pendingClipboard,
    setPendingClipboard,
    setPendingPrompt,
    cancelPrompt,
  } = useSyncPrompt({
    addLog,
    onPromptDismissed: restoreIdleDirection,
    onPastedFile: handlePastedFile,
  });

  const { hasNew, latestEvent, refreshHasNew } = useClipboardEvents({
    userId,
    enabled: loggedIn,
    paused: syncDirection !== null && streamStatus === null,
    keepAlive: streamStatus !== null,
    onEvent: handleClipboardEvent,
  });
  refreshHasNewRef.current = refreshHasNew;

  const handlePermissionDenied = useCallback(() => {
    addLog({ message: t("logs.denyRead"), level: LogLevel.Error });
  }, [addLog, t]);

  const pushClipboard = useCallback(async () => {
    if (!confirmInterruptActiveStream()) {
      return;
    }

    const { isMobile } = getClientDevice();
    let blob: Blob | null = null;

    if (quickText !== "") {
      blob = new Blob([quickText], { type: "text/plain" });
      addLog({ message: t("logs.readQuickInputSuccess") });
    } else {
      if (!navigator.clipboard?.read) {
        return;
      }
      try {
        blob = await clipboardRead();
      } catch (err) {
        if (err instanceof ClipboardPermissionError) {
          handlePermissionDenied();
          return;
        }
        throw err;
      }

      if (!blob && !isMobile) {
        addLog({
          message: t("logs.specialClipboardPleasePaste"),
          level: LogLevel.Warn,
        });
        setSyncDirection("out");
        setPendingPrompt("paste");
        return;
      }

      if (blob) {
        addLog({ message: t("logs.readClipboardSuccess") });
      }
    }

    if (!blob) {
      addLog({ message: t("logs.emptyClipboard") });
      return;
    }

    const success = await uploadClipboardBlob(blob);
    if (success && quickText !== "") {
      setQuickText("");
    }
  }, [
    addLog,
    confirmInterruptActiveStream,
    handlePermissionDenied,
    quickText,
    setPendingPrompt,
    t,
    uploadClipboardBlob,
  ]);

  const pullClipboard = useCallback(async () => {
    resetLog();
    addLog({ message: t("logs.fetching"), isProgress: true });

    const { needsWebKitClipboardGesture } = getClientDevice();
    const { index: localIndex, blobId: localBlobId } =
      loadClipboardCursor(userId);

    const { response, blob: getBlob } = await fetchWithProgress(
      "/api/v1/clipboard",
      {
        headers: {
          ...getAuthHeaders(),
          "X-Index": String(localIndex),
        },
      },
      (progress) => {
        updateProgressLog(`${t("logs.fetching")} ${progress}%`);
      },
    );

    if (response.status === 401) {
      await handleUnauthorized();
      return;
    }

    if (response.status !== 200) {
      const body = (await response.json()) as { message?: string };
      addLog({ message: body.message ?? "", level: LogLevel.Error });
      return;
    }

    const remoteIndex = Number(response.headers.get("x-index"));
    const rawType = response.headers.get("x-type");
    if (
      !Number.isInteger(remoteIndex) ||
      remoteIndex <= 0 ||
      remoteIndex === localIndex ||
      !isClipboardType(rawType)
    ) {
      addLog({ message: t("logs.upToDate") });

      if (needsWebKitClipboardGesture) {
        setSyncDirection("pending");
        setPendingPrompt("safari-read");
        addLog({ message: t("logs.pressAgain"), level: LogLevel.Warn });
        addLog({ message: t("logs.pressPaste"), level: LogLevel.Warn });
        return;
      }

      await pushClipboard();
      return;
    }

    const clientName = response.headers.get("x-clientname");
    if (response.headers.get("x-stream") === "true") {
      const streamFileName = safeDecodeURIComponent(
        response.headers.get("x-filename"),
      );
      downloadRemoteStream(remoteIndex, clientName, streamFileName);
      return;
    }

    setSyncDirection("in");
    const rawBlob = await getBlob();
    const unpacked = await unpackClipboardPayload({
      blob: rawBlob,
      rawType,
      rawFileNameHeader: response.headers.get("x-filename"),
      passphrase: loadEncryptionPassphrase(userId),
    });

    if (unpacked.outcome === "need_key") {
      addLog({ message: t("logs.encryptedNeedKey"), level: LogLevel.Error });
      return;
    }
    if (unpacked.outcome === "decrypt_failed") {
      addLog({ message: t("logs.decryptFailed"), level: LogLevel.Error });
      return;
    }

    const { type, fileName, encrypted } = unpacked;
    let { blob } = unpacked;

    addLog({
      message: t(encrypted ? "logs.receivedEncrypted" : "logs.received", {
        type: t(type),
        index: remoteIndex,
        clientName: clientName ?? "UNKNOWN",
      }),
    });

    if (type === "text" || type === "screenshot") {
      blob = type === "text" ? await toTextBlob(blob) : await toPngBlob(blob);
      const nextBlobId = await hashBlob(blob);
      if (nextBlobId === localBlobId) {
        saveClipboardCursor(userId, { index: remoteIndex, blobId: nextBlobId });
        return;
      }

      clearSyncedFileName();

      if (needsWebKitClipboardGesture) {
        setPendingClipboard({
          blobId: nextBlobId,
          index: remoteIndex,
          data: blob,
          type,
        });
        setSyncDirection("in");
        setPendingPrompt("safari-write");
        addLog({ message: t("logs.pressAgain"), level: LogLevel.Warn });
        return;
      }

      await clipboardWriteBlob(blob);
      addLog({ message: t("logs.writeSuccess"), level: LogLevel.Success });

      saveClipboardCursor(userId, { index: remoteIndex, blobId: nextBlobId });
      await saveHistoryItem({
        index: remoteIndex,
        blobId: nextBlobId,
        data: blob,
        type,
      });
      return;
    }

    if (type === "file" && fileName) {
      const arrayBuffer = await blob.arrayBuffer();
      const downloadedFile = new File([arrayBuffer], fileName, {
        type: "application/octet-stream",
      });
      const fileBlobId = await hashBlob(downloadedFile);
      saveClipboardCursor(userId, { index: remoteIndex, blobId: fileBlobId });
      await saveHistoryItem({
        index: remoteIndex,
        blobId: fileBlobId,
        data: downloadedFile,
        type,
        fileName,
      });

      downloadBlob(downloadedFile, fileName);
      clearSyncedFileName();
      addLog({ message: t("logs.autoDownload"), level: LogLevel.Success });
    }
  }, [
    addLog,
    clearSyncedFileName,
    downloadRemoteStream,
    handleUnauthorized,
    pushClipboard,
    resetLog,
    setPendingClipboard,
    setPendingPrompt,
    t,
    updateProgressLog,
    userId,
  ]);

  const handleSync = useCallback(async () => {
    try {
      if (!loggedIn) {
        await ensureLoggedIn();
        return;
      }

      // Start a pending stream download inside the original click/Enter
      // gesture. Chrome blocks programmatic downloads that happen after async
      // work when "Ask where to save..." is disabled.
      const { index: streamIndex } = loadClipboardCursor(userId);
      if (
        latestEvent &&
        latestEvent.stream &&
        latestEvent.index > 0 &&
        latestEvent.index !== streamIndex &&
        getActiveStreamIndex() !== latestEvent.index
      ) {
        resetLog();
        downloadRemoteStream(latestEvent.index, latestEvent.clientName);
        return;
      }

      const { needsWebKitClipboardGesture } = getClientDevice();
      if (!needsWebKitClipboardGesture) {
        try {
          const permission = await navigator.permissions.query({
            name: "clipboard-read" as PermissionName,
          });
          if (permission.state === "denied") {
            handlePermissionDenied();
            return;
          }
        } catch {
          // Permission query is unsupported by this browser.
        }
      }

      if (prompt === "safari-write" && pendingClipboard) {
        await clipboardWriteBlobPromise(pendingClipboard.data);
        saveClipboardCursor(userId, {
          index: pendingClipboard.index,
          blobId: pendingClipboard.blobId ?? "",
        });
        await saveHistoryItem({
          index: pendingClipboard.index,
          blobId: pendingClipboard.blobId,
          data: pendingClipboard.data,
          type: pendingClipboard.type,
        });

        addLog({ message: t("logs.writeSuccess"), level: LogLevel.Success });
        setPendingClipboard(null);
        setPendingPrompt(null);
        restoreIdleDirection();
        return;
      }

      if (prompt === "safari-read") {
        setPendingPrompt(null);
        await pushClipboard();
        if (!promptRef.current) {
          restoreIdleDirection();
        }
        return;
      }

      setSyncDirection("pending");
      await pullClipboard();
      if (!promptRef.current) {
        restoreIdleDirection();
      }
    } catch (err) {
      addLog({ message: String(err), level: LogLevel.Error });
      setPendingPrompt(null);
      setPendingClipboard(null);
      restoreIdleDirection();
    }
  }, [
    addLog,
    downloadRemoteStream,
    ensureLoggedIn,
    getActiveStreamIndex,
    handlePermissionDenied,
    latestEvent,
    loggedIn,
    pendingClipboard,
    prompt,
    promptRef,
    pullClipboard,
    pushClipboard,
    resetLog,
    restoreIdleDirection,
    setPendingClipboard,
    setPendingPrompt,
    t,
    userId,
  ]);

  return {
    logs,
    addLog,
    syncDirection,
    hasNew,
    prompt,
    cancelPrompt,
    syncedFileName,
    fileUploading,
    streamStatus,
    quickText,
    setQuickText,
    handleSync,
    handleFilesChange,
    handleCancelTransfer,
    shareHistoryItem,
  };
}
