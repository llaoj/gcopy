"use client";

import { useCallback, useEffect, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { getClientDevice } from "@/lib/device";
import { Log, LogLevel, RECOMMENDED_BROWSERS } from "@/lib/log";

export default function useLog() {
  const t = useTranslations("SyncClipboard");
  const format = useFormatter();
  const [logs, setLogs] = useState<Log[]>([]);

  useEffect(() => {
    const { osName, browserName } = getClientDevice();
    const initialLogs: Log[] = [
      {
        level: LogLevel.Warn,
        message: t("logs.pressToSync"),
      },
    ];

    RECOMMENDED_BROWSERS.forEach((entry) => {
      if (osName === entry.osName && !entry.browsers.includes(browserName)) {
        initialLogs.unshift({
          level: LogLevel.Info,
          message: t("logs.recommendedBrowsers", {
            os: entry.osName,
            browsers: format.list(entry.browsers),
          }),
        });
      }
    });

    setLogs(initialLogs);
  }, [t, format]);

  const addLog = useCallback((log: Log) => {
    setLogs((current) => [
      ...current,
      {
        level: log.level ?? LogLevel.Info,
        message: log.message,
        isProgress: log.isProgress,
      },
    ]);
  }, []);

  const updateProgressLog = useCallback((message: string) => {
    setLogs((current) => {
      const lastIndex = current.length - 1;
      if (lastIndex >= 0 && current[lastIndex].isProgress) {
        const updated = [...current];
        updated[lastIndex] = { ...updated[lastIndex], message };
        return updated;
      }
      return [...current, { message, isProgress: true }];
    });
  }, []);

  const resetLog = useCallback(() => {
    setLogs([]);
  }, []);

  return { logs, addLog, resetLog, updateProgressLog };
}
