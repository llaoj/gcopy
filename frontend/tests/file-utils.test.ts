import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { safeDecodeURIComponent, validateFileSize } from "../lib/file-utils";

describe("validateFileSize", () => {
  it("accepts blobs within or equal to the limit", () => {
    const oneMiB = new Blob([new Uint8Array(1024 * 1024)]);
    assert.deepEqual(validateFileSize(oneMiB, 1), { valid: true });
    assert.deepEqual(validateFileSize(new Blob(["small"]), 10), {
      valid: true,
    });
  });

  it("rejects blobs exceeding the limit with formatted message", () => {
    const twoAndHalfMiB = new Blob([
      new Uint8Array(Math.ceil(2.5 * 1024 * 1024)),
    ]);
    const result = validateFileSize(twoAndHalfMiB, 2);
    assert.equal(result.valid, false);
    assert.match(result.message ?? "", /2\.50 MiB.*exceeds.*2 MiB/);
  });
});

describe("safeDecodeURIComponent", () => {
  it("decodes encoded names and preserves literal percent characters without throwing", () => {
    assert.equal(
      safeDecodeURIComponent("%E6%B5%8B%E8%AF%95%20100%25.pdf"),
      "测试 100%.pdf",
    );
    assert.equal(
      safeDecodeURIComponent("100%_raw_report.pdf"),
      "100%_raw_report.pdf",
    );
    assert.equal(safeDecodeURIComponent(null), "");
    assert.equal(safeDecodeURIComponent(undefined), "");
  });
});
