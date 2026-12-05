export async function generateAuthToken(
  fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
  try {
    const response = await fetchImpl("/api/v1/user/token/generate", {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
      },
    });
    if (response.status !== 200) {
      return null;
    }
    const data = (await response.json()) as { userId?: string };
    return typeof data.userId === "string" && data.userId ? data.userId : null;
  } catch {
    return null;
  }
}

export async function verifyAuthToken(
  token: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true } | { ok: false; message?: string }> {
  try {
    const response = await fetchImpl("/api/v1/user/token/verify", {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
      },
      body: JSON.stringify({ token }),
    });

    if (response.status === 200) {
      return { ok: true };
    }

    try {
      const data = (await response.json()) as { message?: string };
      return { ok: false, message: data.message };
    } catch {
      return { ok: false };
    }
  } catch {
    return { ok: false };
  }
}
