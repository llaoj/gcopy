import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
  clearAuthToken,
  getAuthHeaders,
  isValidTokenFormat,
  loadAuthToken,
  saveAuthToken,
} from "../lib/auth-token";

class MemoryStorage {
  private store = new Map<string, string>();
  throwOnSet = false;

  getItem(key: string): string | null {
    return this.store.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    if (this.throwOnSet) {
      throw new Error("QuotaExceededError");
    }
    this.store.set(key, value);
  }

  removeItem(key: string): void {
    this.store.delete(key);
  }
}

describe("auth-token", () => {
  const originalWindow = (globalThis as { window?: unknown }).window;
  let storage: MemoryStorage;

  beforeEach(() => {
    storage = new MemoryStorage();
    (globalThis as { window?: unknown }).window = {
      localStorage: storage,
    };
  });

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  });

  it("validates 8-character alphanumeric tokens", () => {
    assert.equal(isValidTokenFormat("G8K2P9X4"), true);
    assert.equal(isValidTokenFormat("a1B2c3D4"), true);
    assert.equal(isValidTokenFormat("short"), false);
    assert.equal(isValidTokenFormat("toolong12"), false);
    assert.equal(isValidTokenFormat("bad-char"), false);
  });

  it("saves, loads, builds Authorization header, and clears token", () => {
    assert.equal(loadAuthToken(), "");
    assert.deepEqual(getAuthHeaders(), {});

    saveAuthToken("G8K2P9X4");
    assert.equal(loadAuthToken(), "G8K2P9X4");
    assert.deepEqual(getAuthHeaders(), {
      Authorization: "Bearer G8K2P9X4",
    });

    clearAuthToken();
    assert.equal(loadAuthToken(), "");
    assert.deepEqual(getAuthHeaders(), {});
  });

  it("ignores invalid stored values and swallows storage write errors", () => {
    storage.setItem("gcopy:token", "not-valid");
    assert.equal(loadAuthToken(), "");
    assert.deepEqual(getAuthHeaders(), {});

    saveAuthToken("invalid!");
    assert.equal(loadAuthToken(), "");

    storage.throwOnSet = true;
    assert.doesNotThrow(() => saveAuthToken("G8K2P9X4"));
  });
});
