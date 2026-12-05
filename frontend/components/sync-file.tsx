import { DragEvent, useRef, useState } from "react";
import { DocumentIcon } from "@heroicons/react/24/outline";
import clsx from "clsx";
import { useTranslations } from "next-intl";
import { useDevice } from "@/hooks/useDevice";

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
  const [dragging, setDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const showCancel = (waiting || streaming) && Boolean(onCancelTransfer);

  return (
    <div className="pb-4 flex flex-col">
      <div className="pb-2 text-sm">
        <span className="font-bold">{t("syncFile.title")}</span>
        <span className="opacity-70">{" " + t("syncFile.subTitle")}</span>
      </div>
      <div className="relative flex-1 flex flex-col">
        <div
          className={clsx(
            "preview flex-1 min-h-28 md:min-h-40 border rounded-box flex flex-col items-center justify-center gap-y-1 px-4 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-base-content/20",
            showCancel && "pb-7",
            uploading ? "cursor-progress" : "cursor-pointer",
            dragging
              ? "border-primary text-primary"
              : "border-base-content/20 hover:border-base-content/40",
          )}
          aria-busy={uploading || streaming}
          onDragOver={(ev: DragEvent<HTMLElement>) => {
            ev.preventDefault();
          }}
          onDragEnter={() => {
            if (!uploading) {
              setDragging(true);
            }
          }}
          onDragLeave={() => {
            setDragging(false);
          }}
          onDrop={async (ev: DragEvent<HTMLElement>) => {
            ev.preventDefault();
            setDragging(false);
            if (uploading) {
              return;
            }
            const droppedFiles = Array.from(ev.dataTransfer?.files ?? []);
            if (droppedFiles.length > 0) {
              await onFilesChange(droppedFiles);
            }
          }}
          role="button"
          tabIndex={0}
          onClick={(ev) => {
            ev.currentTarget.blur();
            if (!uploading) {
              fileInputRef.current?.click();
            }
          }}
          onKeyDown={(ev) => {
            if (!uploading && (ev.key === "Enter" || ev.key === " ")) {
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
            </>
          )}
        </div>
        {showCancel && !dragging && (
          <button
            type="button"
            className="btn btn-xs btn-ghost text-error absolute bottom-2 left-1/2 -translate-x-1/2"
            onClick={onCancelTransfer}
          >
            {t("syncFile.cancelTransfer")}
          </button>
        )}
      </div>
      <input
        type="file"
        hidden
        multiple
        ref={fileInputRef}
        disabled={uploading}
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
