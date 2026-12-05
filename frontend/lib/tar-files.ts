import { formatCompactTimestamp } from "./time";

const TAR_BLOCK_BYTES = 512;
const USTAR_NAME_BYTES = 100;
const USTAR_PREFIX_BYTES = 155;
const USTAR_MAX_PATH_BYTES = USTAR_PREFIX_BYTES + 1 + USTAR_NAME_BYTES;
const MAX_OCTAL_VALUE = 2 ** 33 - 1; // Largest value an 11-digit octal field holds: 8 GiB - 1.
const TAR_TYPE_REGULAR_FILE = 0x30; // "0"
const TAR_END_BYTES = TAR_BLOCK_BYTES * 2;

const textEncoder = new TextEncoder();

export interface TarHeaderInput {
  name: string;
  prefix: string;
  size: number;
  mtime: number;
}

function utf8Length(value: string): number {
  return textEncoder.encode(value).length;
}

/**
 * Truncate a UTF-8 string without splitting a multi-byte character.
 */
function truncateUtf8(value: string, maxBytes: number): string {
  if (utf8Length(value) <= maxBytes) {
    return value;
  }

  let result = "";
  let usedBytes = 0;
  let index = 0;
  while (index < value.length) {
    const codePoint = value.codePointAt(index);
    if (codePoint === undefined) {
      break;
    }
    const character = String.fromCodePoint(codePoint);
    const characterBytes = utf8Length(character);
    if (usedBytes + characterBytes > maxBytes) {
      break;
    }
    result += character;
    usedBytes += characterBytes;
    index += character.length;
  }
  return result;
}

/**
 * Normalize a File name into a safe tar member path: strip traversal segments
 * and control characters while keeping nested directories intact.
 */
function normalizeArchivePath(fileName: string): string {
  const segments = fileName
    .replace(/\\/g, "/")
    .split("/")
    .map((segment) => segment.replace(/[\u0000-\u001f\u007f]/g, ""))
    .filter(
      (segment) => segment.length > 0 && segment !== "." && segment !== "..",
    );
  return segments.join("/") || "file";
}

/**
 * Reserve a unique path that fits ustar's name/prefix limits. When the name is
 * too long, the stem is truncated (keeping the extension) before a `_N`
 * suffix is appended, so truncated names remain distinct.
 */
function reserveUniqueArchivePath(
  archivePath: string,
  reserved: Set<string>,
): string {
  const maxBytes = archivePath.includes("/")
    ? USTAR_MAX_PATH_BYTES
    : USTAR_NAME_BYTES;
  const lastSlash = archivePath.lastIndexOf("/");
  const lastDot = archivePath.lastIndexOf(".");
  const hasExtension =
    lastDot > lastSlash + 1 && lastDot < archivePath.length - 1;
  let stem = hasExtension ? archivePath.slice(0, lastDot) : archivePath;
  let extension = hasExtension ? archivePath.slice(lastDot) : "";

  if (utf8Length(extension) > maxBytes / 2) {
    stem = archivePath;
    extension = "";
  }

  let index = 0;
  while (true) {
    const suffix = index === 0 ? "" : `_${index}`;
    const availableBytes =
      maxBytes - utf8Length(suffix) - utf8Length(extension);
    const candidate = `${truncateUtf8(
      stem,
      Math.max(0, availableBytes),
    )}${suffix}${extension}`;
    if (!reserved.has(candidate)) {
      reserved.add(candidate);
      return candidate;
    }
    index += 1;
  }
}

/**
 * Split a path into ustar `prefix` and `name` fields, preferring the last
 * slash so the `name` field stays short. Returns null when no split fits.
 */
function splitUstarPath(
  archivePath: string,
): { name: string; prefix: string } | null {
  if (utf8Length(archivePath) <= USTAR_NAME_BYTES) {
    return { name: archivePath, prefix: "" };
  }

  for (let index = archivePath.length - 1; index > 0; index -= 1) {
    if (archivePath[index] !== "/") {
      continue;
    }
    const prefix = archivePath.slice(0, index);
    const name = archivePath.slice(index + 1);
    if (!name) {
      continue;
    }
    if (utf8Length(name) > USTAR_NAME_BYTES) {
      continue;
    }
    if (utf8Length(prefix) > USTAR_PREFIX_BYTES) {
      continue;
    }
    return { name, prefix };
  }
  return null;
}

function assignTarEntryPath(
  fileName: string,
  reserved: Set<string>,
): { name: string; prefix: string } {
  const archivePath = reserveUniqueArchivePath(
    normalizeArchivePath(fileName),
    reserved,
  );
  const split = splitUstarPath(archivePath);
  if (split) {
    return split;
  }

  // Cases that even a ustar prefix split cannot express (for example a single
  // path component longer than 100 bytes): fall back to the last component and
  // truncate it to the `name` field.
  const lastSlash = archivePath.lastIndexOf("/");
  const truncated = reserveUniqueArchivePath(
    archivePath.slice(lastSlash + 1),
    reserved,
  );
  const fallback = splitUstarPath(truncated);
  if (!fallback) {
    throw new Error("Unable to encode tar entry name");
  }
  return fallback;
}

function writeText(
  block: Uint8Array,
  offset: number,
  value: string,
  length: number,
): void {
  block.set(textEncoder.encode(value).subarray(0, length), offset);
}

function writeOctal(
  block: Uint8Array,
  offset: number,
  length: number,
  value: number,
): void {
  const text = Math.max(0, Math.floor(value))
    .toString(8)
    .padStart(length - 1, "0");
  writeText(block, offset, text, length - 1);
  block[offset + length - 1] = 0;
}

/**
 * Write a numeric header field, switching to GNU base-256 encoding when the
 * value no longer fits in the octal field (sizes above 8 GiB).
 */
function writeNumber(
  block: Uint8Array,
  offset: number,
  length: number,
  value: number,
): void {
  if (value <= MAX_OCTAL_VALUE) {
    writeOctal(block, offset, length, value);
    return;
  }
  block[offset] = 0x80;
  let remaining = value;
  for (let index = offset + length - 1; index > offset; index -= 1) {
    block[index] = remaining % 256;
    remaining = Math.floor(remaining / 256);
  }
}

function tarTimestamp(milliseconds: number): number {
  if (!Number.isFinite(milliseconds)) {
    return 0;
  }
  return Math.max(0, Math.floor(milliseconds / 1000));
}

export function buildTarHeader({
  name,
  prefix,
  size,
  mtime,
}: TarHeaderInput): Uint8Array {
  const block = new Uint8Array(TAR_BLOCK_BYTES);
  writeText(block, 0, name, USTAR_NAME_BYTES);
  writeOctal(block, 100, 8, 0o644);
  writeOctal(block, 108, 8, 0);
  writeOctal(block, 116, 8, 0);
  writeNumber(block, 124, 12, size);
  writeNumber(block, 136, 12, mtime);
  block.fill(0x20, 148, 156); // Checksum is computed with this field as spaces.
  block[156] = TAR_TYPE_REGULAR_FILE;
  writeText(block, 257, "ustar", 6);
  writeText(block, 263, "00", 2);
  writeText(block, 345, prefix, USTAR_PREFIX_BYTES);

  let checksum = 0;
  for (let index = 0; index < block.length; index += 1) {
    checksum += block[index];
  }
  writeText(block, 148, checksum.toString(8).padStart(6, "0"), 6);
  block[154] = 0;
  block[155] = 0x20;
  return block;
}

function tarPadding(size: number): number {
  return (TAR_BLOCK_BYTES - (size % TAR_BLOCK_BYTES)) % TAR_BLOCK_BYTES;
}

/**
 * Pack files into an uncompressed ustar archive without reading their bytes.
 *
 * The returned File references the original File objects as Blob parts, so its
 * size is exact and `slice()` reads only the requested range. This keeps memory
 * flat when the archive is streamed to the server.
 */
export function createTarFile(files: File[]): File {
  if (files.length === 0) {
    throw new Error("createTarFile requires at least one file");
  }

  const parts: BlobPart[] = [];
  const reservedPaths = new Set<string>();

  for (const file of files) {
    const size = Math.max(0, Math.floor(file.size));
    const { name, prefix } = assignTarEntryPath(
      file.name || "file",
      reservedPaths,
    );
    parts.push(
      buildTarHeader({
        name,
        prefix,
        size,
        mtime: tarTimestamp(file.lastModified),
      }),
    );
    parts.push(file);
    const padding = tarPadding(size);
    if (padding > 0) {
      parts.push(new Uint8Array(padding));
    }
  }

  parts.push(new Uint8Array(TAR_END_BYTES));

  return new File(parts, `gcopy-files-${formatCompactTimestamp()}.tar`, {
    type: "application/x-tar",
  });
}
