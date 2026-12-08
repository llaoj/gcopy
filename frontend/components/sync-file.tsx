import { DragEvent, useId, useRef, useState } from "react";
import { DocumentIcon } from "@heroicons/react/24/outline";
import clsx from "clsx";
import { useTranslations } from "next-intl";
import { useDevice } from "@/hooks/useDevice";

export function SyncFileHeader() {
  const t = useTranslations("SyncClipboard");

  return (
    <div className="pb-2 text-sm">
      <span className="font-bold">{t("syncFile.title")}</span>
      <span className="opacity-70">
        {" "}
        {t.rich("syncFile.subTitle", {
          code: (chunks) => (
            <code className="rounded bg-base-content/10 px-1 py-0.5 font-mono text-[0.85em]">
              {chunks}
            </code>
          ),
        })}
      </span>
    </div>
  );
}

export default function SyncFile({
  fileName,
  uploading,
  waiting = false,
  streaming = false,
  onCancelTransfer,
  onFilesChange,
}: {
  fileName: string;
  uploading: boolean;
  waiting?: boolean;
  streaming?: boolean;
  onCancelTransfer?: () => void;
  onFilesChange: (files: File[]) => Promise<void>;
}) {
  const t = useTranslations("SyncClipboard");
  const { isMobile } = useDevice();
  const inputId = useId();
  const [dragging, setDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const transferLocked = waiting || streaming;
  const disabled = uploading || transferLocked;
  const showCancel = transferLocked && Boolean(onCancelTransfer);

  return (
    <div className="pb-4 flex flex-col">
      <div className="relative flex-1 flex flex-col">
        <label
          htmlFor={disabled ? undefined : inputId}
          className={clsx(
            "preview flex-1 min-h-28 md:min-h-40 border rounded-box flex flex-col items-center justify-center gap-y-1 px-4 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-base-content/20",
            disabled ? "cursor-progress" : "cursor-pointer",
            dragging
              ? "border-primary text-primary"
              : "border-base-content/20 hover:border-base-content/40",
          )}
          aria-busy={uploading || streaming}
          aria-disabled={disabled}
          onDragOver={(ev: DragEvent<HTMLElement>) => {
            ev.preventDefault();
          }}
          onDragEnter={() => {
            if (!disabled) {
              setDragging(true);
            }
          }}
          onDragLeave={() => {
            setDragging(false);
          }}
          onDrop={async (ev: DragEvent<HTMLElement>) => {
            ev.preventDefault();
            setDragging(false);
            if (disabled) {
              return;
            }
            const droppedFiles = Array.from(ev.dataTransfer?.files ?? []);
            if (droppedFiles.length > 0) {
              await onFilesChange(droppedFiles);
            }
          }}
          role={disabled ? undefined : "button"}
          tabIndex={disabled ? -1 : 0}
          onClick={(ev) => {
            if (disabled) {
              ev.preventDefault();
            }
          }}
          onKeyDown={(ev) => {
            if (!disabled && (ev.key === "Enter" || ev.key === " ")) {
              ev.preventDefault();
              ev.stopPropagation();
              fileInputRef.current?.click();
            }
          }}
        >
          {!dragging && (
            <>
              <p className="w-full truncate text-center">
                {uploading ? (
                  t("syncFile.uploading")
                ) : fileName ? (
                  fileName
                ) : (
                  <DocumentIcon
                    className="mx-auto h-5 w-5 opacity-40"
                    aria-hidden="true"
                  />
                )}
              </p>
              <div className="text-sm opacity-40 text-center">
                {streaming
                  ? t("syncFile.uploading")
                  : waiting
                    ? t("syncFile.waitingReceiver")
                    : isMobile
                      ? t("syncFile.selectFileTip")
                      : t("syncFile.dragDropTip")}
              </div>
              {showCancel && (
                <button
                  type="button"
                  className="text-sm font-medium text-base-content/50 hover:text-base-content hover:underline focus-visible:underline"
                  onClick={(ev) => {
                    ev.preventDefault();
                    ev.stopPropagation();
                    onCancelTransfer?.();
                  }}
                >
                  {t("syncFile.cancelTransfer")}
                </button>
              )}
            </>
          )}
        </label>
      </div>
      <input
        id={inputId}
        type="file"
        hidden
        multiple
        ref={fileInputRef}
        disabled={disabled}
        onChange={async () => {
          const selectedFiles = Array.from(fileInputRef.current?.files ?? []);
          if (fileInputRef.current) {
            fileInputRef.current.value = "";
          }
          if (selectedFiles.length > 0) {
            await onFilesChange(selectedFiles);
          }
        }}
      />
    </div>
  );
}
