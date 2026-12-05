import { memo, useCallback, useRef, useState } from "react";
import { DocumentIcon } from "@heroicons/react/24/outline";
import { EllipsisHorizontalIcon } from "@heroicons/react/24/solid";
import { useTranslations } from "next-intl";
import HistoryItemScreenshot from "@/components/history-item-screenshot";
import HistoryItemText from "@/components/history-item-text";
import { useTransientValue } from "@/hooks/useTransientValue";
import { clipboardWriteBlob, clipboardWriteBlobPromise } from "@/lib/clipboard";
import { getClientDevice } from "@/lib/device";
import { downloadBlob, safeDecodeURIComponent } from "@/lib/file-utils";
import { Log, LogLevel } from "@/lib/log";
import { HistoryItemEntity } from "@/models/history";
import {
  deleteHistoryItem,
  pinHistoryItem,
  unpinHistoryItem,
} from "@/models/history-store";

type HistoryItemProps = {
  item: HistoryItemEntity;
  rowNumber?: number;
  relativeTime: string;
  addLog: (log: Log) => void;
  onShare: (item: HistoryItemEntity) => Promise<boolean>;
  isNew?: boolean;
};

function arePropsEqual(
  prevProps: HistoryItemProps,
  nextProps: HistoryItemProps,
) {
  return (
    prevProps.isNew === nextProps.isNew &&
    prevProps.rowNumber === nextProps.rowNumber &&
    prevProps.relativeTime === nextProps.relativeTime &&
    prevProps.onShare === nextProps.onShare &&
    prevProps.item.createdAt === nextProps.item.createdAt &&
    prevProps.item.pin === nextProps.item.pin &&
    prevProps.item.index === nextProps.item.index &&
    prevProps.item.blobId === nextProps.item.blobId &&
    prevProps.item.type === nextProps.item.type &&
    prevProps.item.fileName === nextProps.item.fileName
  );
}

const HistoryItem = memo(function HistoryItem({
  item,
  rowNumber,
  relativeTime,
  addLog,
  onShare,
  isNew,
}: HistoryItemProps) {
  const t = useTranslations("SyncClipboard");
  const menuRef = useRef<HTMLUListElement>(null);
  const [sharing, setSharing] = useState(false);
  const [feedback, showFeedback] = useTransientValue<"copied" | "downloaded">(
    2000,
  );

  const handleUse = useCallback(async () => {
    try {
      menuRef.current?.blur();

      if (!item.dataArrayBuffer) {
        return;
      }

      if (item.type === "file") {
        // Force application/octet-stream so iOS Safari downloads instead of rendering inline.
        const blob = new Blob([item.dataArrayBuffer], {
          type: "application/octet-stream",
        });
        downloadBlob(blob, safeDecodeURIComponent(item.fileName) || "file");
        showFeedback("downloaded");
        addLog({
          message: t("logs.autoDownload"),
          level: LogLevel.Success,
        });
        return;
      }

      if (item.type === "text" || item.type === "screenshot") {
        const blob = new Blob([item.dataArrayBuffer], {
          type: item.dataType,
        });

        if (getClientDevice().needsWebKitClipboardGesture) {
          await clipboardWriteBlobPromise(blob);
        } else {
          await clipboardWriteBlob(blob);
        }

        showFeedback("copied");
        addLog({
          message: t("logs.writeSuccess"),
          level: LogLevel.Success,
        });
      }
    } catch (err) {
      addLog({ message: String(err), level: LogLevel.Error });
    }
  }, [
    item.type,
    item.dataArrayBuffer,
    item.dataType,
    item.fileName,
    addLog,
    t,
    showFeedback,
  ]);

  const handleShare = useCallback(async () => {
    if (sharing) {
      return;
    }
    menuRef.current?.blur();
    setSharing(true);
    try {
      await onShare(item);
    } finally {
      setSharing(false);
    }
  }, [item, onShare, sharing]);

  const handlePin = useCallback(async () => {
    if (!item.createdAt) {
      return;
    }
    const pinned = await pinHistoryItem(item.createdAt);
    if (!pinned) {
      menuRef.current?.blur();
      addLog({
        message: t("logs.pinLimit"),
        level: LogLevel.Warn,
      });
    }
  }, [item.createdAt, addLog, t]);

  const handleUnpin = useCallback(async () => {
    if (!item.createdAt) {
      return;
    }
    await unpinHistoryItem(item.createdAt);
  }, [item.createdAt]);

  const handleDelete = useCallback(async () => {
    if (!item.createdAt) {
      return;
    }
    await deleteHistoryItem(item.createdAt);
    menuRef.current?.blur();
  }, [item.createdAt]);

  return (
    <div
      data-key={item.createdAt}
      role="button"
      tabIndex={0}
      onClick={handleUse}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) {
          return;
        }
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          void handleUse();
        }
      }}
      className={`flex items-center gap-2 h-14 pr-2 text-sm cursor-pointer transition-colors hover:bg-base-200/60${
        isNew ? " history-enter" : ""
      }`}
    >
      <div className="flex flex-1 min-w-0 items-center gap-2 h-full pl-2 pr-1 text-left">
        <span className="w-4 shrink-0 text-center text-sm opacity-50">
          {item.pin === "true" ? (
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              fill="currentColor"
              className="w-4 h-4 mx-auto rotate-45"
            >
              <path d="M16 9V4h1c.55 0 1-.45 1-1s-.45-1-1-1H7c-.55 0-1 .45-1 1s.45 1 1 1h1v5c0 1.66-1.34 3-3 3v2h5.97v7l1 1 1-1v-7H19v-2c-1.66 0-3-1.34-3-3z" />
            </svg>
          ) : (
            <span>{rowNumber}</span>
          )}
        </span>
        <span className="flex-1 min-w-0 h-full flex items-center px-2">
          {item.type === "text" && (
            <span className="w-full min-w-0">
              <HistoryItemText item={item} />
            </span>
          )}
          {item.type === "screenshot" && <HistoryItemScreenshot item={item} />}
          {item.type === "file" && (
            <span className="flex w-full min-w-0 items-center gap-1.5 opacity-70">
              <DocumentIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span
                className="min-w-0 truncate"
                title={safeDecodeURIComponent(item.fileName)}
              >
                {safeDecodeURIComponent(item.fileName)}
              </span>
            </span>
          )}
        </span>
        <span className="shrink-0 whitespace-pre text-xs text-nowrap text-right">
          {feedback ? (
            <span role="status" className="text-success">
              {feedback === "copied"
                ? t("history.copied")
                : t("history.downloaded")}
            </span>
          ) : (
            <span className="opacity-50">{relativeTime}</span>
          )}
        </span>
      </div>
      <div
        className="w-9 shrink-0 flex justify-center"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="dropdown dropdown-end">
          <div tabIndex={0} role="button" className="btn btn-ghost btn-xs">
            <EllipsisHorizontalIcon className="h-4 w-4" />
          </div>
          <ul
            tabIndex={0}
            className="dropdown-content menu menu-sm bg-base-100 rounded-box z-20 w-32 p-2 shadow-lg border border-base-300"
            ref={menuRef}
          >
            <li>
              <button type="button" onClick={handleUse}>
                {t("history.use")}
              </button>
            </li>
            <li>
              <button type="button" disabled={sharing} onClick={handleShare}>
                {t("history.share")}
              </button>
            </li>
            {item.pin === "true" && (
              <li>
                <button type="button" onClick={handleUnpin}>
                  {t("history.unpin")}
                </button>
              </li>
            )}
            {item.pin === "false" && (
              <li>
                <button type="button" onClick={handlePin}>
                  {t("history.pin")}
                </button>
              </li>
            )}
            <li>
              <button type="button" onClick={handleDelete}>
                {t("history.delete")}
              </button>
            </li>
          </ul>
        </div>
      </div>
    </div>
  );
}, arePropsEqual);

export default HistoryItem;
