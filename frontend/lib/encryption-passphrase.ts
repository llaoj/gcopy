// Per-user E2EE passphrase persisted in localStorage (`gcopy:e2ee:<userId>`).
// Never sent in HTTP requests or URL query parameters; when shared across
// devices via QR / login link, it is encoded inside the URL `#key=...`
// fragment, which browsers never transmit over the network.
const STORAGE_PREFIX = "gcopy:e2ee";
const FRAGMENT_PARAM = "key";
const PASSPHRASE_CHARSET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const DEFAULT_GENERATED_LENGTH = 8;

export const ENCRYPTION_PASSPHRASE_CHANGE_EVENT = "gcopy:e2ee-change";

export function generateEncryptionPassphrase(
  length = DEFAULT_GENERATED_LENGTH,
): string {
  const charsetLength = PASSPHRASE_CHARSET.length;
  const maxUnbiased = Math.floor(256 / charsetLength) * charsetLength;
  const chars: string[] = [];
  const randomBytes = new Uint8Array(length * 2);

  while (chars.length < length) {
    globalThis.crypto.getRandomValues(randomBytes);
    for (let i = 0; i < randomBytes.length && chars.length < length; i += 1) {
      if (randomBytes[i] < maxUnbiased) {
        chars.push(PASSPHRASE_CHARSET[randomBytes[i] % charsetLength]);
      }
    }
  }

  return chars.join("");
}

function notifyPassphraseChange(): void {
  if (
    typeof window === "undefined" ||
    typeof window.dispatchEvent !== "function"
  ) {
    return;
  }
  try {
    window.dispatchEvent(new Event(ENCRYPTION_PASSPHRASE_CHANGE_EVENT));
  } catch {
    // Ignore environments without DOM Event constructor support.
  }
}

export function loadEncryptionPassphrase(userId?: string): string {
  if (!userId || typeof window === "undefined") {
    return "";
  }
  try {
    return window.localStorage.getItem(`${STORAGE_PREFIX}:${userId}`) ?? "";
  } catch {
    return "";
  }
}

export function saveEncryptionPassphrase(
  userId: string | undefined,
  passphrase: string,
): void {
  if (!userId || typeof window === "undefined") {
    return;
  }
  if (!passphrase) {
    clearEncryptionPassphrase(userId);
    return;
  }
  try {
    window.localStorage.setItem(`${STORAGE_PREFIX}:${userId}`, passphrase);
  } catch {
    // Ignore quota / private-mode storage failures.
  }
  notifyPassphraseChange();
}

export function clearEncryptionPassphrase(userId?: string): void {
  if (!userId || typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.removeItem(`${STORAGE_PREFIX}:${userId}`);
  } catch {
    // Ignore storage failures.
  }
  notifyPassphraseChange();
}

function encodeBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function decodeBase64Url(encoded: string): string {
  if (!/^[A-Za-z0-9\-_]+$/.test(encoded)) {
    return "";
  }
  const base64 = encoded.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return "";
  }
}

export function buildKeyUrlHash(passphrase: string): string {
  if (!passphrase) {
    return "";
  }
  return `#${FRAGMENT_PARAM}=${encodeBase64Url(passphrase)}`;
}

export function parseKeyFromUrlHash(hash: string): string {
  const trimmed = hash.startsWith("#") ? hash.slice(1) : hash;
  if (!trimmed) {
    return "";
  }
  const params = new URLSearchParams(trimmed);
  const encoded = params.get(FRAGMENT_PARAM);
  if (!encoded) {
    return "";
  }
  return decodeBase64Url(encoded);
}
