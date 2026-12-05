export const DEFAULT_INLINE_CONTENT_LIMIT_MB = 10;

export interface SystemInfo {
  time: string;
  // Threshold between inline upload and live streaming, in MiB.
  inlineContentLimitMB: number;
}

let systemInfoPromise: Promise<SystemInfo | null> | null = null;

export async function getSystemInfo(): Promise<SystemInfo | null> {
  if (systemInfoPromise) {
    return systemInfoPromise;
  }

  systemInfoPromise = fetch("/api/v1/systeminfo")
    .then((response) => {
      if (response.ok) {
        return response.json() as Promise<SystemInfo>;
      }
      return null;
    })
    .catch((error) => {
      console.error("Failed to get system info:", error);
      // Reset so next call retries
      systemInfoPromise = null;
      return null;
    });

  return systemInfoPromise;
}
