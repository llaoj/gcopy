import { isValidTokenFormat } from "./auth-token";
import { parseKeyFromUrlHash } from "./encryption-passphrase";

export interface LoginPayload {
  token: string;
  passphrase: string;
}

// Parses a GCopy login QR code or pasted link into a token and optional
// encryption passphrase. Accepts full login URLs (?token=XXXXXXXX#key=...)
// as well as bare 8-character alphanumeric tokens.
export function parseLoginPayload(raw: string): LoginPayload | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }

  if (isValidTokenFormat(trimmed)) {
    return { token: trimmed, passphrase: "" };
  }

  try {
    const parsed = new URL(trimmed);
    const token = parsed.searchParams.get("token")?.trim() ?? "";
    if (!isValidTokenFormat(token)) {
      return null;
    }
    const passphrase = parseKeyFromUrlHash(parsed.hash);
    return { token, passphrase };
  } catch {
    return null;
  }
}
