import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { useTranslations } from "next-intl";
import HistoryItem from "@/components/history-item";
import { useLocale } from "@/lib/i18n";
import { Log } from "@/lib/log";
import { formatRelativeTime } from "@/lib/time";
import { db } from "@/models/db";
import {
  HISTORY_RECENT_LIMIT,
  HistoryItemEntity,
  createdAtMs,
  sortByCreatedAtDesc,
} from "@/models/history";

const RELATIVE_TIME_REFRESH_MS = 30_000;

export default function History({
  addLog,
  onShare,
}: {
  addLog: (log: Log) => void;
  onShare: (item: HistoryItemEntity) => Promise<boolean>;
}) {
  const t = useTranslations("SyncClipboard.history");
  const locale = useLocale();
  const [newId, setNewId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const maxSeenRef = useRef<number | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const rectsRef = useRef<Map<string, number>>(new Map());

  const pinnedItems = useLiveQuery(async () => {
    const items = await db.history.where("pin").equals("true").toArray();
    return sortByCreatedAtDesc(items);
  }, []);

  const recentItems = useLiveQuery(async () => {
    const items = await db.history.where("pin").equals("false").toArray();
    return sortByCreatedAtDesc(items).slice(0, HISTORY_RECENT_LIMIT);
  }, []);

  useEffect(() => {
    const timer = setInterval(
      () => setNowMs(Date.now()),
      RELATIVE_TIME_REFRESH_MS,
    );
    return () => clearInterval(timer);
  }, []);

  useLayoutEffect(() => {
    if (!pinnedItems || !recentItems) return;

    let currentMax = -Infinity;
    let newest: HistoryItemEntity | undefined;
    for (const item of [...pinnedItems, ...recentItems]) {
      const ms = createdAtMs(item.createdAt);
      if (ms > currentMax) {
        currentMax = ms;
        newest = item;
      }
    }
    const prevMax = maxSeenRef.current;
    let newTop: string | null = null;
    if (prevMax !== null && currentMax > prevMax && newest?.createdAt) {
      newTop = newest.createdAt;
    }
    if (
      currentMax !== -Infinity &&
      (prevMax === null || currentMax > prevMax)
    ) {
      maxSeenRef.current = currentMax;
    }
    if (newTop) {
      setNewId(newTop);
      setNowMs(Date.now());
    }

    const container = listRef.current;
    if (!container) return;
    const rows = Array.from(
      container.querySelectorAll<HTMLElement>("[data-key]"),
    );
    const lasts = rows.map((el) => ({
      el,
      key: el.dataset.key as string,
      top: el.offsetTop,
    }));

    const reduceMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (newTop && !reduceMotion) {
      lasts.forEach(({ el, key, top: lastTop }) => {
        const stored = rectsRef.current.get(key);
        if (stored == null) return;
        const delta = stored - lastTop;
        if (Math.abs(delta) < 0.5) return;
        el.style.transition = "none";
        el.style.transform = `translateY(${delta}px)`;
        requestAnimationFrame(() => {
          el.style.transition = "transform 350ms ease-out";
          el.style.transform = "";
        });
      });
    }

    rectsRef.current = new Map(lasts.map((l) => [l.key, l.top]));
  }, [recentItems, pinnedItems]);

  useEffect(() => {
    if (!newId) return;
    const timer = setTimeout(() => setNewId(null), 600);
    return () => clearTimeout(timer);
  }, [newId]);

  if (!pinnedItems || !recentItems) return null;

  return (
    <div className="pb-4">
      <div className="pb-2 text-base font-bold">{t("title")}</div>
      <div className="pb-2 text-sm opacity-70">{t("subTitle")}</div>
      <div
        ref={listRef}
        className="history-list relative bg-base-100 rounded-box mb-2 border border-base-content/20 divide-y divide-base-content/10"
      >
        {pinnedItems.length === 0 && recentItems.length === 0 && (
          <div className="px-2 py-2 text-sm opacity-50 text-center">
            {t("empty")}
          </div>
        )}
        {pinnedItems.map((item) => (
          <HistoryItem
            key={item.createdAt}
            item={item}
            relativeTime={formatRelativeTime(item.createdAt, locale, nowMs)}
            addLog={addLog}
            onShare={onShare}
          />
        ))}
        {recentItems.map((item, rowIndex) => (
          <HistoryItem
            key={item.createdAt}
            item={item}
            rowNumber={rowIndex + 1}
            relativeTime={formatRelativeTime(item.createdAt, locale, nowMs)}
            addLog={addLog}
            onShare={onShare}
            isNew={item.createdAt === newId}
          />
        ))}
      </div>
    </div>
  );
}
