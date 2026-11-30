import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseLoginPayload } from "../lib/login-payload";
import { buildKeyUrlHash } from "../lib/encryption-passphrase";

describe("parseLoginPayload", () => {
  it("parses a full GCopy login URL with #key encryption fragment", () => {
    const hash = buildKeyUrlHash("P@ss-中文-42");
    const url = `https://gcopy.link/user/token?token=Ab12Cd34${hash}`;

    assert.deepEqual(parseLoginPayload(url), {
      token: "Ab12Cd34",
      passphrase: "P@ss-中文-42",
    });
  });

  it("parses a GCopy login URL without an encryption fragment", () => {
    assert.deepEqual(
      parseLoginPayload("https://gcopy.link/user/token?token=Ab12Cd34"),
      {
        token: "Ab12Cd34",
        passphrase: "",
      },
    );
  });

  it("accepts a bare 8-character alphanumeric token", () => {
    assert.deepEqual(parseLoginPayload("  Xy98Za76 \n"), {
      token: "Xy98Za76",
      passphrase: "",
    });
  });

  it("rejects empty strings, invalid tokens, and unrelated URLs", () => {
    assert.equal(parseLoginPayload(""), null);
    assert.equal(parseLoginPayload("https://example.com"), null);
    assert.equal(
      parseLoginPayload("https://gcopy.link/user/token?token=short"),
      null,
    );
    assert.equal(parseLoginPayload("not-a-token"), null);
  });
});
