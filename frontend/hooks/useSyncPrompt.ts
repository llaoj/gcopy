"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import type { Clipboard } from "@/lib/clipboard";
import { Log, LogLevel } from "@/lib/log";
import { PendingPrompt, PROMPT_TIMEOUT_MS } from "@/lib/sync-prompt";

// Coordinates multi-step user-gesture prompts:
// - "safari-read" / "safari-write": WebKit requires each Clipboard API call to
//   run inside a fresh user activation.
// - "paste": W3C async Clipboard API sanitizes non-standard clipboard payloads
//   (such as WeChat copied images, where `items[0].types` is empty), whereas the
//   synchronous DataTransfer `paste` event exposes the raw image/text item.
export default function useSyncPrompt({
  addLog,
  onPromptDismissed,
  onPastedFile,
}: {
  addLog: (log: Log) => void;
  onPromptDismissed: () => void;
  onPastedFile: (file: File) => Promise<void>;
}) {
  const t = useTranslations("SyncClipboard");
  const [prompt, setPrompt] = useState<PendingPrompt | null>(null);
  const promptRef = useRef<PendingPrompt | null>(null);
  const [pendingClipboard, setPendingClipboard] = useState<Clipboard | null>(
    null,
  );

  const onPastedFileRef = useRef(onPastedFile);
  onPastedFileRef.current = onPastedFile;
  const onPromptDismissedRef = useRef(onPromptDismissed);
  onPromptDismissedRef.current = onPromptDismissed;

  const setPendingPrompt = useCallback((kind: PendingPrompt | null) => {
    promptRef.current = kind;
    setPrompt(kind);
  }, []);

  const clearPrompt = useCallback(
    (reason: "canceled" | "timeout") => {
      setPendingPrompt(null);
      setPendingClipboard(null);
      onPromptDismissedRef.current();
      addLog({
        message: t(reason === "timeout" ? "prompt.timeout" : "prompt.canceled"),
        level: LogLevel.Warn,
      });
    },
    [addLog, setPendingPrompt, t],
  );

  const cancelPrompt = useCallback(
    () => clearPrompt("canceled"),
    [clearPrompt],
  );

  useEffect(() => {
    if (!prompt) {
      return;
    }
    const timer = setTimeout(() => clearPrompt("timeout"), PROMPT_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [prompt, clearPrompt]);

  useEffect(() => {
    if (prompt !== "paste") {
      return;
    }

    const handlePaste = async (event: globalThis.ClipboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }

      const items = event.clipboardData?.items;
      if (!items) {
        return;
      }

      for (let i = 0; i < items.length; i += 1) {
        const item = items[i];

        if (item.kind === "file" && item.type.startsWith("image/")) {
          const file = item.getAsFile();
          if (file) {
            event.preventDefault();
            setPendingPrompt(null);
            addLog({ message: t("logs.readClipboardSuccess") });
            await onPastedFileRef.current(file);
          }
          return;
        }

        if (item.kind === "string") {
          const text = event.clipboardData.getData(item.type);
          if (text) {
            event.preventDefault();
            setPendingPrompt(null);
            addLog({ message: t("logs.readClipboardSuccess") });
            const file = new File([text], "clipboard.txt", {
              type: "text/plain",
            });
            await onPastedFileRef.current(file);
            return;
          }
        }
      }

      setPendingPrompt(null);
      onPromptDismissedRef.current();
      addLog({ message: t("logs.emptyClipboard") });
    };

    document.addEventListener("paste", handlePaste);
    return () => document.removeEventListener("paste", handlePaste);
  }, [prompt, addLog, setPendingPrompt, t]);

  return {
    prompt,
    promptRef,
    pendingClipboard,
    setPendingClipboard,
    setPendingPrompt,
    cancelPrompt,
  };
}
