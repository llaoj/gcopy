/**
 * Validate if a blob's size is within the allowed limit.
 * @param blob The blob to validate
 * @param limitMB Maximum allowed size in MiB
 * @returns { valid: boolean, message?: string }
 */
export function validateFileSize(
  blob: Blob,
  limitMB: number,
): { valid: boolean; message?: string } {
  const fileSizeMB = blob.size / (1024 * 1024);

  if (fileSizeMB > limitMB) {
    return {
      valid: false,
      message: `File size (${fileSizeMB.toFixed(
        2,
      )} MiB) exceeds the maximum limit (${limitMB} MiB)`,
    };
  }

  return { valid: true };
}

/**
 * Decode a URL-encoded file name safely, returning the raw input when it
 * contains unencoded '%' characters (e.g. from CLI callers or already-decoded
 * history entries).
 */
export function safeDecodeURIComponent(
  value: string | null | undefined,
): string {
  if (!value) {
    return "";
  }
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Trigger a browser download for a Blob using a temporary anchor element.
 */
export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
