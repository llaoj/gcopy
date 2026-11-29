const AUTH_TOKEN_STORAGE_KEY = "gcopy:token";
const TOKEN_PATTERN = /^[A-Za-z0-9]{8}$/;

export function isValidTokenFormat(token: string): boolean {
  return TOKEN_PATTERN.test(token);
}

export function loadAuthToken(): string {
  if (typeof window === "undefined") {
    return "";
  }
  try {
    const raw = window.localStorage.getItem(AUTH_TOKEN_STORAGE_KEY);
    if (!raw) {
      return "";
    }
    const trimmed = raw.trim();
    return isValidTokenFormat(trimmed) ? trimmed : "";
  } catch {
    return "";
  }
}

export function saveAuthToken(token: string): void {
  if (typeof window === "undefined" || !isValidTokenFormat(token)) {
    return;
  }
  try {
    window.localStorage.setItem(AUTH_TOKEN_STORAGE_KEY, token);
  } catch {
    // Ignore quota / private-mode storage failures.
  }
}

export function clearAuthToken(): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
  } catch {
    // Ignore storage failures.
  }
}

// Returns an Authorization header when a local token is stored; otherwise
// returns an empty object so reverse-proxy injected Bearer headers (e.g.
// Caddy + Authelia) pass through untouched.
export function getAuthHeaders(): Record<string, string> {
  const token = loadAuthToken();
  if (!token) {
    return {};
  }
  return {
    Authorization: `Bearer ${token}`,
  };
}
