export class ClipboardPermissionError extends Error {
  constructor() {
    super("Clipboard permission denied");
    this.name = "ClipboardPermissionError";
  }
}

function isPermissionError(err: unknown) {
  return (
    err instanceof DOMException &&
    (err.name === "NotAllowedError" || err.name === "SecurityError")
  );
}

export type ClipboardType = "text" | "screenshot" | "file";

export function isClipboardType(
  value: string | null | undefined,
): value is ClipboardType {
  return value === "text" || value === "screenshot" || value === "file";
}

export interface Clipboard {
  index: number;
  data: Blob;
  blobId?: string;
  type?: ClipboardType;
  fileName?: string;
  clientName?: string;
}

export function clipboardWriteBlob(blob: Blob) {
  return navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })]);
}

// https://w3c.github.io/clipboard-apis/#async-clipboard-api
export function clipboardWriteBlobPromise(blob: Blob) {
  return navigator.clipboard.write([
    new ClipboardItem({ [blob.type]: Promise.resolve(blob) }),
  ]);
}

export async function clipboardRead() {
  try {
    let items = await navigator.clipboard.read();

    if (!items || items.length === 0) {
      return null;
    }

    // 如果 types 数组为空，无法读取
    // 这种情况需要使用 paste 事件（见 sync-clipboard.tsx）
    if (items[0].types.length === 0) {
      return null;
    }

    // 支持的图片类型（按优先级）
    const imageTypes = [
      "image/png",
      "image/jpeg",
      "image/jpg",
      "image/webp",
      "image/bmp",
      "image/gif",
    ];

    // 支持的文本类型（按优先级）
    const textTypes = ["text/plain", "text/html", "text/uri-list"];

    // 优先读取图片
    for (const imageType of imageTypes) {
      for (let i = 0; i < items.length; i++) {
        if (items[i].types.includes(imageType)) {
          try {
            return await items[i].getType(imageType);
          } catch (err) {
            if (isPermissionError(err)) {
              throw new ClipboardPermissionError();
            }
            console.warn(`Failed to read ${imageType}:`, err);
            continue;
          }
        }
      }
    }

    // 然后读取文本
    for (const textType of textTypes) {
      for (let i = 0; i < items.length; i++) {
        if (items[i].types.includes(textType)) {
          try {
            return await items[i].getType(textType);
          } catch (err) {
            if (isPermissionError(err)) {
              throw new ClipboardPermissionError();
            }
            console.warn(`Failed to read ${textType}:`, err);
            continue;
          }
        }
      }
    }

    // Fallback: 尝试读取第一个可用的类型
    for (let i = 0; i < items.length; i++) {
      for (const type of items[i].types) {
        try {
          return await items[i].getType(type);
        } catch (err) {
          if (isPermissionError(err)) {
            throw new ClipboardPermissionError();
          }
          console.warn(`Failed to read type ${type}:`, err);
          continue;
        }
      }
    }

    console.error("All clipboard types failed to read");
    return null;
  } catch (err) {
    if (err instanceof ClipboardPermissionError) {
      throw err;
    }
    if (isPermissionError(err)) {
      throw new ClipboardPermissionError();
    }
    console.error("Failed to read clipboard:", err);
    return null;
  }
}

async function digestHexPrefix(bytes: Uint8Array): Promise<string> {
  const hashBuffer = await crypto.subtle.digest("SHA-256", bytes);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray
    .map((h) => h.toString(16).padStart(2, "0"))
    .join("")
    .substring(0, 16);
}

// Hash decoded RGBA pixels plus dimensions so PNG container re-encoding by OS
// clipboards (zlib level, filter bytes, metadata chunks) does not change the
// fingerprint. Fully transparent pixels have RGB zeroed to stay invariant under
// premultiplied-alpha roundtrips.
export async function hashImagePixels(
  width: number,
  height: number,
  pixels: Uint8ClampedArray,
): Promise<string> {
  const payload = new Uint8Array(8 + pixels.length);
  const view = new DataView(payload.buffer);
  view.setUint32(0, width, false);
  view.setUint32(4, height, false);

  for (let i = 0; i < pixels.length; i += 4) {
    const alpha = pixels[i + 3];
    if (alpha === 0) {
      payload[8 + i] = 0;
      payload[8 + i + 1] = 0;
      payload[8 + i + 2] = 0;
      payload[8 + i + 3] = 0;
    } else {
      payload[8 + i] = pixels[i];
      payload[8 + i + 1] = pixels[i + 1];
      payload[8 + i + 2] = pixels[i + 2];
      payload[8 + i + 3] = alpha;
    }
  }

  return digestHexPrefix(payload);
}

async function decodeImagePixels(
  blob: Blob,
): Promise<{ width: number; height: number; data: Uint8ClampedArray } | null> {
  if (typeof document === "undefined") {
    return null;
  }

  if (typeof createImageBitmap === "function") {
    let bitmap: ImageBitmap | null = null;
    try {
      bitmap = await createImageBitmap(blob);
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        return null;
      }
      ctx.drawImage(bitmap, 0, 0);
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      return {
        width: imageData.width,
        height: imageData.height,
        data: imageData.data,
      };
    } catch {
      return null;
    } finally {
      bitmap?.close();
    }
  }

  return new Promise((resolve) => {
    const img = new Image();
    const url = URL.createObjectURL(blob);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        resolve(null);
        return;
      }
      ctx.drawImage(img, 0, 0);
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      resolve({
        width: imageData.width,
        height: imageData.height,
        data: imageData.data,
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    img.src = url;
  });
}

export async function hashBlob(blob: Blob): Promise<string> {
  if (blob.type.startsWith("text/")) {
    const normalized = (await blob.text()).replace(/\r\n?/g, "\n");
    return digestHexPrefix(new TextEncoder().encode(normalized));
  }

  if (blob.type.startsWith("image/")) {
    const decoded = await decodeImagePixels(blob);
    if (decoded) {
      return hashImagePixels(decoded.width, decoded.height, decoded.data);
    }
  }

  return digestHexPrefix(new Uint8Array(await blob.arrayBuffer()));
}

export function toTextBlob(blob: Blob) {
  if (blob.type == "text/plain") {
    return blob;
  }
  return blob.text().then((text) => {
    return new Blob([text], { type: "text/plain" });
  });
}

// Convert image to PNG format for clipboard compatibility
export async function toPngBlob(blob: Blob): Promise<Blob> {
  if (blob.type === "image/png") {
    return blob;
  }

  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(blob);

    img.onload = () => {
      URL.revokeObjectURL(url);

      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;

      const ctx = canvas.getContext("2d");
      if (!ctx) {
        reject(new Error("Failed to get canvas context"));
        return;
      }

      ctx.drawImage(img, 0, 0);

      canvas.toBlob((pngBlob) => {
        if (pngBlob) {
          resolve(pngBlob);
        } else {
          reject(new Error("Failed to convert image to PNG"));
        }
      }, "image/png");
    };

    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Failed to load image"));
    };

    img.src = url;
  });
}

export function isValidURL(str: string): boolean {
  try {
    const url = new URL(str);
    return ["http:", "https:", "ftp:"].includes(url.protocol);
  } catch (_) {
    return false;
  }
}

export async function normalizeClipboardBlob(
  blob: Blob,
): Promise<{ type: "text" | "screenshot"; blob: Blob } | null> {
  if (blob.type.startsWith("image/")) {
    const pngBlob = blob.type === "image/png" ? blob : await toPngBlob(blob);
    return { type: "screenshot", blob: pngBlob };
  }
  if (blob.type.startsWith("text/")) {
    const textBlob = await toTextBlob(blob);
    return { type: "text", blob: textBlob };
  }
  return null;
}
