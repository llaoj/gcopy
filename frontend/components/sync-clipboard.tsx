"use client";

import { useTranslations } from "next-intl";
import History from "@/components/history";
import LogBox from "@/components/log-box";
import QuickInput, { QuickInputHeader } from "@/components/quick-input";
import SyncButton from "@/components/sync-button";
import SyncFile, { SyncFileHeader } from "@/components/sync-file";
import SyncShortcut from "@/components/sync-shortcut";
import useClipboardSync from "@/hooks/useClipboardSync";

// route: /
export default function SyncClipboard() {
  const t = useTranslations("SyncClipboard");
  const {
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
  } = useClipboardSync();

  return (
    <>
      <div className="pb-4">
        <div className="pb-2 text-base font-bold">{t("title")}</div>
        <div className="pb-2 text-sm opacity-70">
          {t("subTitle")}
          <SyncShortcut />
        </div>
        <div className="grid grid-cols-9 gap-3 w-full">
          <SyncButton
            onSync={handleSync}
            hasNew={hasNew}
            prompt={prompt}
            onCancelPrompt={cancelPrompt}
          />
          <LogBox logs={logs} direction={syncDirection} />
        </div>
      </div>
      <div className="flex flex-col md:grid md:grid-cols-2 md:grid-rows-[auto_1fr] md:grid-flow-col md:gap-x-3 md:gap-y-0">
        <SyncFileHeader />
        <SyncFile
          fileName={syncedFileName}
          uploading={fileUploading}
          waiting={streamStatus === "waiting"}
          streaming={streamStatus === "streaming"}
          onCancelTransfer={handleCancelTransfer}
          onFilesChange={handleFilesChange}
        />
        <QuickInputHeader />
        <QuickInput value={quickText} onChange={setQuickText} />
      </div>
      <History addLog={addLog} onShare={shareHistoryItem} />
    </>
  );
}
