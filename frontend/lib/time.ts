const rtfCache = new Map<string, Intl.RelativeTimeFormat>();

function getRelativeFormatter(locale: string): Intl.RelativeTimeFormat {
  const normalized = locale === "zh-CN" ? "zh-CN" : "en";
  let formatter = rtfCache.get(normalized);
  if (!formatter) {
    formatter = new Intl.RelativeTimeFormat(normalized, { numeric: "auto" });
    rtfCache.set(normalized, formatter);
  }
  return formatter;
}

export function formatRelativeTime(
  isoString: string | undefined,
  locale: string,
  nowMs: number = Date.now(),
): string {
  if (!isoString) {
    return "";
  }
  const timestampMs = Date.parse(isoString);
  if (Number.isNaN(timestampMs)) {
    return "";
  }

  const formatter = getRelativeFormatter(locale);
  const diffSeconds = Math.round((timestampMs - nowMs) / 1000);
  const absSeconds = Math.abs(diffSeconds);

  if (absSeconds < 5) {
    return formatter.format(0, "second");
  }
  if (absSeconds < 60) {
    return formatter.format(diffSeconds, "second");
  }

  const diffMinutes = Math.round(diffSeconds / 60);
  if (Math.abs(diffMinutes) < 60) {
    return formatter.format(diffMinutes, "minute");
  }

  const diffHours = Math.round(diffSeconds / 3600);
  if (Math.abs(diffHours) < 24) {
    return formatter.format(diffHours, "hour");
  }

  const diffDays = Math.round(diffSeconds / 86_400);
  if (Math.abs(diffDays) < 30) {
    return formatter.format(diffDays, "day");
  }

  const diffMonths = Math.round(diffSeconds / (86_400 * 30));
  if (Math.abs(diffMonths) < 12) {
    return formatter.format(diffMonths, "month");
  }

  const diffYears = Math.round(diffSeconds / (86_400 * 365));
  return formatter.format(diffYears, "year");
}

export function formatCompactTimestamp(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-` +
    `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}
