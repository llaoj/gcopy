"use client";

import { useCallback, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import {
  ClipboardType,
  hashBlob,
  isClipboardType,
  toPngBlob,
  toTextBlob,
} from "@/lib/clipboard";
import {
  loadClipboardCursor,
  saveClipboardCursor,
} from "@/lib/clipboard-cursor";
import { validateFileSize } from "@/lib/file-utils";
import { Log, LogLevel } from "@/lib/log";
import { DEFAULT_INLINE_CONTENT_LIMIT_MB } from "@/lib/system-info";
import { createTarFile } from "@/lib/tar-files";
import type { HistoryItemEntity } from "@/models/history";
import { saveHistoryItem } from "@/models/history-store";

export default function useFileTransfer({
  userId,
  inlineContentLimitMB,
  ensureLoggedIn,
  confirmInterruptActiveStream,
  clearActiveStream,
  startStreamOffer,
  pushPayloadToServer,
  onSetFileName,
  onClearFileName,
  addLog,
  resetLog,
}: {
  userId?: string;
  // Threshold between inline upload and live streaming, in MiB.
  inlineContentLimitMB?: number;
  ensureLoggedIn: () => Promise<boolean>;
  confirmInterruptActiveStream: () => boolean;
  clearActiveStream: () => void;
  startStreamOffer: (file: File, maxInlineMB: number) => Promise<boolean>;
  pushPayloadToServer: (
    blob: Blob,
    type: ClipboardType,
    fileName: string,
    blobId: string,
  ) => Promise<{ index: number; blobId: string; encrypted: boolean } | null>;
  onSetFileName: (fileName: string) => void;
  onClearFileName: () => void;
  addLog: (log: Log) => void;
  resetLog: () => void;
}) {
  const t = useTranslations("SyncClipboard");
  const [fileUploading, setFileUploading] = useState(false);
  const fileUploadingRef = useRef(false);

  const uploadFile = useCallback(
    async (file: File) => {
      const inlineLimitMB =
        inlineContentLimitMB ?? DEFAULT_INLINE_CONTENT_LIMIT_MB;
      const isLargeFile = !validateFileSize(file, inlineLimitMB).valid;
      if (isLargeFile) {
        await startStreamOffer(file, inlineLimitMB);
        return;
      }

      const fileBlobId = await hashBlob(file);
      const { blobId: lastBlobId } = loadClipboardCursor(userId);
      if (fileBlobId === lastBlobId) {
        addLog({ message: t("logs.fileUnchanged") });
        return;
      }

      clearActiveStream();
      const uploaded = await pushPayloadToServer(
        file,
        "file",
        file.name,
        fileBlobId,
      );
      if (!uploaded) {
        return;
      }

      saveClipboardCursor(userId, uploaded);
      onSetFileName(file.name);

      await saveHistoryItem({
        index: uploaded.index,
        blobId: uploaded.blobId,
        data: file,
        type: "file",
        fileName: file.name,
      });

      addLog({
        message: t(
          uploaded.encrypted ? "logs.uploadedEncrypted" : "logs.uploaded",
          {
            type: t("file"),
            index: uploaded.index,
          },
        ),
        level: LogLevel.Success,
      });
    },
    [
      addLog,
      clearActiveStream,
      inlineContentLimitMB,
      onSetFileName,
      pushPayloadToServer,
      startStreamOffer,
      t,
      userId,
    ],
  );

  const handleFilesChange = useCallback(
    async (files: File[]) => {
      if (files.length === 0 || fileUploadingRef.current) {
        return;
      }
      if (!confirmInterruptActiveStream()) {
        return;
      }

      fileUploadingRef.current = true;
      setFileUploading(true);
      resetLog();

      try {
        if (!(await ensureLoggedIn())) {
          return;
        }
        const targetFile = files.length === 1 ? files[0] : createTarFile(files);
        if (files.length > 1) {
          addLog({
            message: t("logs.multiFilePacked", {
              count: files.length,
              fileName: targetFile.name,
            }),
          });
        }
        await uploadFile(targetFile);
      } catch (err) {
        addLog({ message: String(err), level: LogLevel.Error });
      } finally {
        fileUploadingRef.current = false;
        setFileUploading(false);
      }
    },
    [
      addLog,
      confirmInterruptActiveStream,
      ensureLoggedIn,
      resetLog,
      t,
      uploadFile,
    ],
  );

  const shareHistoryItem = useCallback(
    async (item: HistoryItemEntity): Promise<boolean> => {
      if (!(await ensureLoggedIn())) {
        return false;
      }
      if (!confirmInterruptActiveStream()) {
        return false;
      }
      if (!item.dataArrayBuffer) {
        addLog({ message: t("logs.historyItemEmpty"), level: LogLevel.Error });
        return false;
      }

      const type = item.type;
      if (!isClipboardType(type)) {
        addLog({
          message: t("logs.unsupportedFormat", { format: type ?? "" }),
          level: LogLevel.Error,
        });
        return false;
      }

      try {
        let processedBlob = new Blob([item.dataArrayBuffer], {
          type: item.dataType,
        });
        if (type === "text") {
          processedBlob = await toTextBlob(processedBlob);
        } else if (type === "screenshot") {
          processedBlob = await toPngBlob(processedBlob);
        }

        if (inlineContentLimitMB !== undefined) {
          const validation = validateFileSize(
            processedBlob,
            inlineContentLimitMB,
          );
          if (!validation.valid) {
            addLog({
              message: t("logs.fileTooLarge", {
                size: (processedBlob.size / (1024 * 1024)).toFixed(2),
                limit: inlineContentLimitMB,
              }),
              level: LogLevel.Error,
            });
            return false;
          }
        }

        clearActiveStream();
        if (type === "file" && item.fileName) {
          onSetFileName(item.fileName);
        } else {
          onClearFileName();
        }

        const blobId = await hashBlob(processedBlob);
        const uploaded = await pushPayloadToServer(
          processedBlob,
          type,
          item.fileName ?? "",
          blobId,
        );
        if (!uploaded) {
          return false;
        }

        // Sharing does not modify the local system clipboard, so advance `index`
        // while preserving the local `blobId`.
        const { blobId: lastBlobId } = loadClipboardCursor(userId);
        saveClipboardCursor(userId, {
          index: uploaded.index,
          blobId: lastBlobId,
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
      } catch (err) {
        addLog({ message: String(err), level: LogLevel.Error });
        return false;
      }
    },
    [
      addLog,
      clearActiveStream,
      confirmInterruptActiveStream,
      ensureLoggedIn,
      inlineContentLimitMB,
      onClearFileName,
      onSetFileName,
      pushPayloadToServer,
      t,
      userId,
    ],
  );

  return {
    fileUploading,
    handleFilesChange,
    shareHistoryItem,
  };
}
