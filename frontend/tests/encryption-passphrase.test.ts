import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
  buildKeyUrlHash,
  clearEncryptionPassphrase,
  generateEncryptionPassphrase,
  loadEncryptionPassphrase,
  parseKeyFromUrlHash,
  saveEncryptionPassphrase,
} from "../lib/encryption-passphrase";

class MemoryStorage {
  private store = new Map<string, string>();

  getItem(key: string): string | null {
    return this.store.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.store.set(key, value);
  }

  removeItem(key: string): void {
    this.store.delete(key);
  }
}

describe("encryption-passphrase", () => {
  const originalWindow = (globalThis as { window?: unknown }).window;

  beforeEach(() => {
    (globalThis as { window?: unknown }).window = {
      localStorage: new MemoryStorage(),
      dispatchEvent: () => true,
    };
  });

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  });

  it("persists passphrase isolated per userId and clears cleanly", () => {
    assert.equal(loadEncryptionPassphrase("G8K2P9X4"), "");

    saveEncryptionPassphrase("G8K2P9X4", "secret-alpha");
    saveEncryptionPassphrase("M3T7V2N9", "secret-beta");

    assert.equal(loadEncryptionPassphrase("G8K2P9X4"), "secret-alpha");
    assert.equal(loadEncryptionPassphrase("M3T7V2N9"), "secret-beta");

    clearEncryptionPassphrase("G8K2P9X4");
    assert.equal(loadEncryptionPassphrase("G8K2P9X4"), "");
    assert.equal(loadEncryptionPassphrase("M3T7V2N9"), "secret-beta");
  });

  it("encodes and decodes Unicode and symbol passphrases safely in URL #key fragment", () => {
    assert.equal(buildKeyUrlHash(""), "");
    assert.equal(parseKeyFromUrlHash(""), "");

    for (const sample of [
      "xiaomao",
      "小猫#100% & 空格!",
      "correct horse battery staple 🔐",
    ]) {
      const hash = buildKeyUrlHash(sample);
      assert.match(hash, /^#key=[A-Za-z0-9\-_]+$/);
      assert.equal(parseKeyFromUrlHash(hash), sample);
      assert.equal(parseKeyFromUrlHash(hash.slice(1)), sample);
    }

    assert.equal(parseKeyFromUrlHash("#key=not!base64url"), "");
  });

  it("generates unbiased 8-character alphanumeric random passphrases", () => {
    const first = generateEncryptionPassphrase();
    const second = generateEncryptionPassphrase();
    assert.match(first, /^[A-Za-z0-9]{8}$/);
    assert.match(second, /^[A-Za-z0-9]{8}$/);
    assert.notEqual(first, second);
  });
});
