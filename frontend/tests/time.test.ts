import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatCompactTimestamp, formatRelativeTime } from "../lib/time";

describe("time utilities", () => {
  it("formats compact YYYYMMDD-HHmmss timestamps deterministically", () => {
    const sample = new Date(2026, 11, 2, 8, 5, 9);
    assert.equal(formatCompactTimestamp(sample), "20261202-080509");
  });

  it("formats relative times in English and Chinese using Intl.RelativeTimeFormat", () => {
    const nowMs = Date.parse("2026-12-02T12:00:00.000Z");
    assert.equal(
      formatRelativeTime("2026-12-02T11:59:58.000Z", "en", nowMs),
      "now",
    );
    assert.match(
      formatRelativeTime("2026-12-02T11:55:00.000Z", "en", nowMs),
      /5 minutes ago/,
    );
    assert.match(
      formatRelativeTime("2026-12-02T10:00:00.000Z", "zh-CN", nowMs),
      /2\s*小时前/,
    );
    assert.equal(formatRelativeTime("invalid-date", "en", nowMs), "");
    assert.equal(formatRelativeTime(undefined, "en", nowMs), "");
  });
});
