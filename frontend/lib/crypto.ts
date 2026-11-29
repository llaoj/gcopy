import { isClipboardType, type ClipboardType } from "./clipboard";

// Binary envelope layout (v1):
//   [0..9]   10-byte ASCII magic + version ("GCOPY_E2E\x01"), passed as GCM AAD
//   [10..25] 16-byte random PBKDF2 salt
//   [26..37] 12-byte random AES-256-GCM IV
//   [38..]   AES-256-GCM ciphertext + 16-byte auth tag over:
//              [0..3]     uint32 big-endian metadata byte length (M)
//              [4..4+M]   UTF-8 JSON { type, mimeType, fileName? }
//              [4+M..]    raw payload bytes
const ENVELOPE_HEADER = new Uint8Array([
  0x47, 0x43, 0x4f, 0x50, 0x59, 0x5f, 0x45, 0x32, 0x45, 0x01,
]);
const SALT_BYTE_LENGTH = 16;
const IV_BYTE_LENGTH = 12;
const GCM_TAG_BYTE_LENGTH = 16;
const PBKDF2_ITERATIONS = 100_000;
const MAX_METADATA_BYTE_LENGTH = 16 * 1024;

const MIN_ENVELOPE_BYTE_LENGTH =
  ENVELOPE_HEADER.byteLength +
  SALT_BYTE_LENGTH +
  IV_BYTE_LENGTH +
  GCM_TAG_BYTE_LENGTH +
  4;

export interface EncryptedClipboardMetadata {
  type: ClipboardType;
  mimeType: string;
  fileName?: string;
}

export class DecryptionError extends Error {
  constructor(message = "Failed to decrypt clipboard payload") {
    super(message);
    this.name = "DecryptionError";
  }
}

function getWebCrypto(): Crypto {
  if (typeof globalThis.crypto !== "undefined" && globalThis.crypto.subtle) {
    return globalThis.crypto;
  }
  throw new Error("Web Crypto API is unavailable in this environment");
}

function hasEnvelopeHeader(bytes: Uint8Array): boolean {
  if (bytes.byteLength < ENVELOPE_HEADER.byteLength) {
    return false;
  }
  for (let i = 0; i < ENVELOPE_HEADER.byteLength; i += 1) {
    if (bytes[i] !== ENVELOPE_HEADER[i]) {
      return false;
    }
  }
  return true;
}

export async function isEncryptedBlob(blob: Blob): Promise<boolean> {
  if (blob.size < MIN_ENVELOPE_BYTE_LENGTH) {
    return false;
  }
  const prefix = new Uint8Array(
    await blob.slice(0, ENVELOPE_HEADER.byteLength).arrayBuffer(),
  );
  return hasEnvelopeHeader(prefix);
}

async function deriveAesGcmKey(
  passphrase: string,
  salt: Uint8Array,
  usage: KeyUsage,
): Promise<CryptoKey> {
  const webCrypto = getWebCrypto();
  const keyMaterial = await webCrypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return webCrypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: salt as BufferSource,
      iterations: PBKDF2_ITERATIONS,
      hash: "SHA-256",
    },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    [usage],
  );
}

export async function encryptClipboardBlob(
  blob: Blob,
  metadata: EncryptedClipboardMetadata,
  passphrase: string,
): Promise<Blob> {
  if (!passphrase) {
    throw new Error("Encryption passphrase cannot be empty");
  }

  const webCrypto = getWebCrypto();
  const salt = webCrypto.getRandomValues(new Uint8Array(SALT_BYTE_LENGTH));
  const iv = webCrypto.getRandomValues(new Uint8Array(IV_BYTE_LENGTH));
  const key = await deriveAesGcmKey(passphrase, salt, "encrypt");

  const metadataBytes = new TextEncoder().encode(
    JSON.stringify({
      type: metadata.type,
      mimeType: metadata.mimeType || blob.type || "application/octet-stream",
      ...(metadata.fileName ? { fileName: metadata.fileName } : {}),
    }),
  );
  const payloadBytes = new Uint8Array(await blob.arrayBuffer());

  const plaintextFrame = new Uint8Array(
    4 + metadataBytes.byteLength + payloadBytes.byteLength,
  );
  new DataView(plaintextFrame.buffer).setUint32(
    0,
    metadataBytes.byteLength,
    false,
  );
  plaintextFrame.set(metadataBytes, 4);
  plaintextFrame.set(payloadBytes, 4 + metadataBytes.byteLength);

  const ciphertextBuffer = await webCrypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv: iv as BufferSource,
      additionalData: ENVELOPE_HEADER as BufferSource,
    },
    key,
    plaintextFrame,
  );

  return new Blob(
    [ENVELOPE_HEADER, salt, iv, new Uint8Array(ciphertextBuffer)],
    { type: "application/octet-stream" },
  );
}

export async function decryptClipboardBlob(
  encryptedBlob: Blob,
  passphrase: string,
): Promise<{ blob: Blob; metadata: EncryptedClipboardMetadata }> {
  if (!passphrase) {
    throw new DecryptionError("Missing encryption passphrase");
  }

  const envelopeBytes = new Uint8Array(await encryptedBlob.arrayBuffer());
  if (
    envelopeBytes.byteLength < MIN_ENVELOPE_BYTE_LENGTH ||
    !hasEnvelopeHeader(envelopeBytes)
  ) {
    throw new DecryptionError("Invalid encrypted clipboard envelope");
  }

  const saltStart = ENVELOPE_HEADER.byteLength;
  const ivStart = saltStart + SALT_BYTE_LENGTH;
  const ciphertextStart = ivStart + IV_BYTE_LENGTH;

  const salt = envelopeBytes.subarray(saltStart, ivStart);
  const iv = envelopeBytes.subarray(ivStart, ciphertextStart);
  const ciphertext = envelopeBytes.subarray(ciphertextStart);

  const webCrypto = getWebCrypto();
  let plaintextBuffer: ArrayBuffer;
  try {
    const key = await deriveAesGcmKey(passphrase, salt, "decrypt");
    plaintextBuffer = await webCrypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: iv as BufferSource,
        additionalData: ENVELOPE_HEADER as BufferSource,
      },
      key,
      ciphertext as BufferSource,
    );
  } catch {
    throw new DecryptionError("Wrong encryption passphrase or corrupted data");
  }

  const plaintext = new Uint8Array(plaintextBuffer);
  if (plaintext.byteLength < 4) {
    throw new DecryptionError("Truncated plaintext frame");
  }

  const metadataLength = new DataView(
    plaintext.buffer,
    plaintext.byteOffset,
    plaintext.byteLength,
  ).getUint32(0, false);

  if (
    metadataLength === 0 ||
    metadataLength > MAX_METADATA_BYTE_LENGTH ||
    4 + metadataLength > plaintext.byteLength
  ) {
    throw new DecryptionError("Malformed encrypted metadata length");
  }

  let parsedMetadata: Partial<EncryptedClipboardMetadata>;
  try {
    const metadataJson = new TextDecoder().decode(
      plaintext.subarray(4, 4 + metadataLength),
    );
    parsedMetadata = JSON.parse(
      metadataJson,
    ) as Partial<EncryptedClipboardMetadata>;
  } catch {
    throw new DecryptionError("Malformed encrypted metadata JSON");
  }

  const rawType = parsedMetadata.type ?? null;
  if (
    !isClipboardType(rawType) ||
    typeof parsedMetadata.mimeType !== "string"
  ) {
    throw new DecryptionError("Invalid encrypted clipboard metadata");
  }
  if (
    rawType === "file" &&
    (!parsedMetadata.fileName || typeof parsedMetadata.fileName !== "string")
  ) {
    throw new DecryptionError("Missing encrypted file name");
  }

  const payloadBytes = plaintext.slice(4 + metadataLength);
  return {
    blob: new Blob([payloadBytes], {
      type: parsedMetadata.mimeType || "application/octet-stream",
    }),
    metadata: {
      type: rawType,
      mimeType: parsedMetadata.mimeType || "application/octet-stream",
      ...(parsedMetadata.fileName ? { fileName: parsedMetadata.fileName } : {}),
    },
  };
}
