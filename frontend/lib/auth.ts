import useSWR, { useSWRConfig } from "swr";
import {
  clearAuthToken,
  getAuthHeaders,
  loadAuthToken,
  saveAuthToken,
} from "@/lib/auth-token";
import { clearEncryptionPassphrase } from "@/lib/encryption-passphrase";

interface User {
  userId?: string;
  loggedIn: boolean;
}

const defaultUser: User = {
  userId: "",
  loggedIn: false,
};

const userApiRoute = "/api/v1/user";

function getLocalFallbackUser(): User {
  const token = loadAuthToken();
  if (token) {
    return { userId: token, loggedIn: true };
  }
  return defaultUser;
}

async function fetcher<JSON>(url: string): Promise<JSON> {
  try {
    const response = await fetch(url, {
      cache: "no-store",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        ...getAuthHeaders(),
      },
    });
    if (!response.ok) {
      return getLocalFallbackUser() as JSON;
    }
    return response.json();
  } catch (error) {
    // iOS Safari may block requests during downloads or heavy network activity.
    // Preserve local token auth state instead of kicking the user back to Sign in.
    console.warn(
      "Auth fetch blocked, likely due to iOS Safari network policy:",
      error,
    );
    return getLocalFallbackUser() as JSON;
  }
}

export default function useAuth() {
  const { data, isLoading } = useSWR(userApiRoute, fetcher<User>, {
    fallbackData: defaultUser,
    revalidateOnFocus: false, // Reduce unnecessary revalidation on iOS Safari
    revalidateOnReconnect: false, // Reduce network requests
    shouldRetryOnError: false, // Don't retry on iOS Safari network blocks
  });
  const userId = data.userId;
  const loggedIn = data.loggedIn;
  const { mutate } = useSWRConfig();

  const login = async (token: string) => {
    saveAuthToken(token);
    await mutate(
      userApiRoute,
      { userId: token, loggedIn: true },
      { revalidate: false },
    );
  };

  const logout = async () => {
    clearEncryptionPassphrase(userId);
    clearAuthToken();
    await mutate(userApiRoute, defaultUser, { revalidate: false });
  };

  return { isLoading, userId, loggedIn, login, logout };
}
