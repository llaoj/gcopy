import { useTranslations } from "next-intl";
import { EllipsisHorizontalIcon } from "@heroicons/react/24/solid";
import HistoryItemScreenshot from "@/components/history-item-screenshot";
import HistoryItemText from "@/components/history-item-text";
import { useRef, useCallback, memo, useState, useEffect } from "react";
import { HISTORY_PIN_LIMIT, HistoryItemEntity } from "@/models/history";
import moment from "moment";
import { db } from "@/models/db";
import { Log, LogLevel } from "@/lib/log";
import {
  clipboardWriteBlob,
  clipboardWriteBlobPromise,
  usesWebKitClipboardGesture,
} from "@/lib/clipboard";
import { downloadBlob } from "@/lib/file-utils";
import { browserName, isIOS } from "react-device-detect";

type HistoryItemProps = {
  item: HistoryItemEntity;
  rowNumber?: number;
  addLog: (log: Log) => void;
  onShare: (item: HistoryItemEntity) => Promise<boolean>;
  isNew?: boolean;
};

// 自定义比较函数：只有核心字段变化时才重新渲染
function arePropsEqual(
  prevProps: HistoryItemProps,
  nextProps: HistoryItemProps,
) {
  return (
    prevProps.isNew === nextProps.isNew &&
    prevProps.rowNumber === nextProps.rowNumber &&
    prevProps.onShare === nextProps.onShare &&
    prevProps.item.createdAt === nextProps.item.createdAt &&
    prevProps.item.pin === nextProps.item.pin &&
    prevProps.item.index === nextProps.item.index &&
    prevProps.item.blobId === nextProps.item.blobId &&
    prevProps.item.type === nextProps.item.type &&
    prevProps.item.fileName === nextProps.item.fileName
  );
}

// 使用 React.memo 包裹组件，配合自定义比较函数实现局部刷新
const HistoryItem = memo(function HistoryItem({
  item,
  rowNumber,
  addLog,
  onShare,
  isNew,
}: HistoryItemProps) {
  const t = useTranslations("SyncClipboard");
  const menuRef = useRef<HTMLUListElement>(null);
  const [sharing, setSharing] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<"copied" | "downloaded" | null>(
    null,
  );
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showFeedback = useCallback((kind: "copied" | "downloaded") => {
    setFeedback(kind);
    if (feedbackTimerRef.current) {
      clearTimeout(feedbackTimerRef.current);
    }
    feedbackTimerRef.current = setTimeout(() => setFeedback(null), 2000);
  }, []);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) {
        clearTimeout(feedbackTimerRef.current);
      }
    };
  }, []);

  // 使用 useCallback 缓存事件处理函数
  const handleUse = useCallback(async () => {
    try {
      menuRef.current?.blur();

      if (!item.dataArrayBuffer) {
        return;
      }

      if (item.type == "file") {
        // iOS Safari: 强制使用 application/octet-stream 避免 Safari 渲染 PDF 等文件
        const blob = new Blob([item.dataArrayBuffer], {
          type: "application/octet-stream",
        });
        downloadBlob(blob, item.fileName ?? "file");
        showFeedback("downloaded");
        addLog({
          message: t("logs.autoDownload"),
          level: LogLevel.Success,
        });
        return;
      }

      if (item.type == "text" || item.type == "screenshot") {
        const blob = new Blob([item.dataArrayBuffer], {
          type: item.dataType,
        });

        if (usesWebKitClipboardGesture(isIOS, browserName)) {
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
    const count = await db.history.where("pin").equals("true").count();
    if (count >= HISTORY_PIN_LIMIT) {
      menuRef.current?.blur();
      addLog({
        message: t("logs.pinLimit"),
        level: LogLevel.Warn,
      });
      return;
    }
    await db.history.update(item.createdAt!, { pin: "true" });
  }, [item.createdAt, addLog, t]);

  const handleUnpin = useCallback(async () => {
    await db.history.update(item.createdAt!, { pin: "false" });
  }, [item.createdAt]);

  const handleDelete = useCallback(async () => {
    await db.history.delete(item.createdAt!);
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
          {item.pin == "true" ? (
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
          {item.type == "text" && (
            <span className="w-full min-w-0">
              <HistoryItemText item={item} />
            </span>
          )}
          {item.type == "screenshot" && <HistoryItemScreenshot item={item} />}
          {item.type == "file" && (
            <span className="w-full min-w-0 line-clamp-1 opacity-70 break-all">
              {"[" + t("file") + "]" + decodeURI(item.fileName ?? "")}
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
            <span className="opacity-50">
              {moment(item.createdAt).fromNow()}
            </span>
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
            className="dropdown-content menu bg-base-100 rounded-box z-[1] w-32 p-2 shadow-lg border border-base-300"
            ref={menuRef}
          >
            <li>
              <a className="hover:bg-base-300 opacity-70" onClick={handleUse}>
                {t("history.use")}
              </a>
            </li>
            <li>
              <a
                className={`hover:bg-base-300 ${
                  sharing ? "pointer-events-none opacity-40" : "opacity-70"
                }`}
                onClick={sharing ? undefined : handleShare}
                aria-disabled={sharing}
              >
                {t("history.share")}
              </a>
            </li>
            {item.pin == "true" && (
              <li>
                <a
                  className="hover:bg-base-300 opacity-70"
                  onClick={handleUnpin}
                >
                  Unpin
                </a>
              </li>
            )}
            {item.pin == "false" && (
              <li>
                <a className="hover:bg-base-300 opacity-70" onClick={handlePin}>
                  Pin
                </a>
              </li>
            )}
            <li>
              <a
                className="hover:bg-base-300 opacity-70"
                onClick={handleDelete}
              >
                {t("history.delete")}
              </a>
            </li>
          </ul>
        </div>
      </div>
    </div>
  );
}, arePropsEqual);

export default HistoryItem;
