import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DecryptionError,
  decryptClipboardBlob,
  encryptClipboardBlob,
  isEncryptedBlob,
} from "../lib/crypto";

describe("crypto (AES-256-GCM zero-knowledge envelope)", () => {
  it("encrypts and decrypts text, screenshot, and UTF-8 named files without leaking plaintext", async () => {
    const secretText = "super-secret-database-password-123!";
    const plainBlob = new Blob([secretText], { type: "text/plain" });

    assert.equal(await isEncryptedBlob(plainBlob), false);

    const encrypted = await encryptClipboardBlob(
      plainBlob,
      { type: "text", mimeType: "text/plain" },
      "xiaomao-passphrase",
    );

    assert.equal(await isEncryptedBlob(encrypted), true);
    assert.equal(encrypted.type, "application/octet-stream");

    // Verify raw wire bytes contain neither plaintext content nor metadata JSON.
    const rawWireText = new TextDecoder("utf-8", { fatal: false }).decode(
      await encrypted.arrayBuffer(),
    );
    assert.equal(rawWireText.includes(secretText), false);
    assert.equal(rawWireText.includes("text/plain"), false);

    const decrypted = await decryptClipboardBlob(
      encrypted,
      "xiaomao-passphrase",
    );
    assert.equal(decrypted.metadata.type, "text");
    assert.equal(decrypted.metadata.mimeType, "text/plain");
    assert.equal(await decrypted.blob.text(), secretText);

    // File with Unicode & spaces in fileName: fileName is encrypted inside the envelope too.
    const fileBytes = new Uint8Array([0, 255, 16, 32, 64, 128]);
    const fileBlob = new Blob([fileBytes], { type: "application/pdf" });
    const secretFileName = "2026 薪资明细 100%.pdf";

    const encryptedFile = await encryptClipboardBlob(
      fileBlob,
      {
        type: "file",
        mimeType: "application/pdf",
        fileName: secretFileName,
      },
      "中文口令🔑",
    );

    const rawFileWire = new TextDecoder("utf-8", { fatal: false }).decode(
      await encryptedFile.arrayBuffer(),
    );
    assert.equal(rawFileWire.includes("薪资"), false);
    assert.equal(rawFileWire.includes(".pdf"), false);

    const decryptedFile = await decryptClipboardBlob(
      encryptedFile,
      "中文口令🔑",
    );
    assert.equal(decryptedFile.metadata.type, "file");
    assert.equal(decryptedFile.metadata.mimeType, "application/pdf");
    assert.equal(decryptedFile.metadata.fileName, secretFileName);
    assert.deepEqual(
      new Uint8Array(await decryptedFile.blob.arrayBuffer()),
      fileBytes,
    );
  });

  it("produces distinct ciphertexts on repeated encryptions of identical data", async () => {
    const blob = new Blob(["repeatable"]);
    const first = new Uint8Array(
      await (
        await encryptClipboardBlob(
          blob,
          { type: "text", mimeType: "text/plain" },
          "same-key",
        )
      ).arrayBuffer(),
    );
    const second = new Uint8Array(
      await (
        await encryptClipboardBlob(
          blob,
          { type: "text", mimeType: "text/plain" },
          "same-key",
        )
      ).arrayBuffer(),
    );
    assert.notDeepEqual(first, second);
  });

  it("rejects wrong passphrase and tampered header or ciphertext with DecryptionError", async () => {
    const encrypted = await encryptClipboardBlob(
      new Blob(["confidential"], { type: "text/plain" }),
      { type: "text", mimeType: "text/plain" },
      "correct-passphrase",
    );

    await assert.rejects(
      () => decryptClipboardBlob(encrypted, "wrong-passphrase"),
      DecryptionError,
    );

    // Flip a single bit in the ciphertext payload.
    const tamperedBytes = new Uint8Array(await encrypted.arrayBuffer());
    tamperedBytes[tamperedBytes.length - 5] ^= 0x01;
    await assert.rejects(
      () =>
        decryptClipboardBlob(new Blob([tamperedBytes]), "correct-passphrase"),
      DecryptionError,
    );

    // Flip version byte in header (authenticated via GCM AAD).
    const tamperedHeader = new Uint8Array(await encrypted.arrayBuffer());
    tamperedHeader[9] = 0x02;
    await assert.rejects(
      () =>
        decryptClipboardBlob(new Blob([tamperedHeader]), "correct-passphrase"),
      DecryptionError,
    );
  });
});
