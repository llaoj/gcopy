import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  unpackClipboardPayload,
  uploadClipboardPayload,
} from "../lib/clipboard-transfer";
import { generateAuthToken, verifyAuthToken } from "../lib/token-api";

describe("clipboard-transfer and token-api", () => {
  it("encrypts payload when passphrase is set and unpacks back to original metadata", async () => {
    let sentType = "";
    let sentFileName = "";
    let sentBlob: Blob | null = null;

    const uploadResult = await uploadClipboardPayload({
      blob: new Blob(["secret file bytes"], { type: "text/plain" }),
      type: "file",
      fileName: "机密 100%.txt",
      blobId: "abcdef0123456789",
      passphrase: "my-secret-passphrase",
      inlineContentLimitMB: 10,
      authHeaders: { Authorization: "Bearer G8K2P9X4" },
      uploadImpl: async ({ blob, headers }) => {
        sentBlob = blob;
        sentType = headers["X-Type"];
        sentFileName = headers["X-FileName"];
        return {
          status: 200,
          headers: new Headers({ "X-Index": "1733100000123" }),
          body: "",
        };
      },
    });

    assert.deepEqual(uploadResult, {
      outcome: "uploaded",
      index: 1733100000123,
      blobId: "abcdef0123456789",
      encrypted: true,
    });
    assert.equal(sentType, "text");
    assert.equal(sentFileName, "");
    assert.ok(sentBlob);

    const needKey = await unpackClipboardPayload({
      blob: sentBlob!,
      rawType: "text",
      rawFileNameHeader: "",
      passphrase: "",
    });
    assert.deepEqual(needKey, { outcome: "need_key" });

    const wrongKey = await unpackClipboardPayload({
      blob: sentBlob!,
      rawType: "text",
      rawFileNameHeader: "",
      passphrase: "wrong",
    });
    assert.deepEqual(wrongKey, { outcome: "decrypt_failed" });

    const unpacked = await unpackClipboardPayload({
      blob: sentBlob!,
      rawType: "text",
      rawFileNameHeader: "",
      passphrase: "my-secret-passphrase",
    });
    assert.equal(unpacked.outcome, "ok");
    if (unpacked.outcome === "ok") {
      assert.equal(unpacked.type, "file");
      assert.equal(unpacked.fileName, "机密 100%.txt");
      assert.equal(unpacked.encrypted, true);
      assert.equal(await unpacked.blob.text(), "secret file bytes");
    }
  });

  it("rejects non-file payloads over the inline limit before uploading", async () => {
    let uploaded = false;
    const result = await uploadClipboardPayload({
      blob: new Blob([new Uint8Array(2048)], { type: "text/plain" }),
      type: "text",
      fileName: "",
      blobId: "abcdef0123456789",
      passphrase: "",
      inlineContentLimitMB: 0.001, // 1 KiB
      authHeaders: {},
      uploadImpl: async () => {
        uploaded = true;
        return {
          status: 200,
          headers: new Headers({ "X-Index": "1" }),
          body: "",
        };
      },
    });

    assert.equal(uploaded, false);
    assert.equal(result.outcome, "too_large");
    if (result.outcome === "too_large") {
      assert.equal(result.limitMB, 0.001);
    }
  });

  it("does not reject encrypted files that exceed the inline limit", async () => {
    const uploaded: { blob: Blob | null } = { blob: null };
    const result = await uploadClipboardPayload({
      blob: new Blob(["small file"]),
      type: "file",
      fileName: "small.bin",
      blobId: "abcdef0123456789",
      passphrase: "my-secret-passphrase",
      // Any encrypted envelope is larger than zero; the server margin covers it.
      inlineContentLimitMB: 0,
      authHeaders: {},
      uploadImpl: async ({ blob }) => {
        uploaded.blob = blob;
        return {
          status: 200,
          headers: new Headers({ "X-Index": "2" }),
          body: "",
        };
      },
    });

    assert.equal(result.outcome, "uploaded");
    assert.ok(uploaded.blob);
    assert.ok(uploaded.blob.size > 0);
  });

  it("maps server 413 responses to too_large with the default limit", async () => {
    const result = await uploadClipboardPayload({
      blob: new Blob([new Uint8Array(1024 * 1024 + 1)]),
      type: "file",
      fileName: "large.bin",
      blobId: "abcdef0123456789",
      passphrase: "",
      authHeaders: {},
      uploadImpl: async () => ({
        status: 413,
        headers: new Headers(),
        body: "",
      }),
    });

    assert.equal(result.outcome, "too_large");
    if (result.outcome === "too_large") {
      assert.equal(result.sizeMB, "1.00");
      assert.equal(result.limitMB, 10);
    }
  });

  it("handles generateAuthToken and verifyAuthToken responses cleanly", async () => {
    const generated = await generateAuthToken(
      async () =>
        new Response(JSON.stringify({ userId: "A1B2C3D4" }), { status: 200 }),
    );
    assert.equal(generated, "A1B2C3D4");

    const valid = await verifyAuthToken(
      "A1B2C3D4",
      async () => new Response("{}", { status: 200 }),
    );
    assert.deepEqual(valid, { ok: true });

    const invalid = await verifyAuthToken(
      "BADTOKEN",
      async () =>
        new Response(JSON.stringify({ message: "Invalid token" }), {
          status: 401,
        }),
    );
    assert.deepEqual(invalid, { ok: false, message: "Invalid token" });
  });
});
