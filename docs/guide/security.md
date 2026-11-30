# Security & Zero-Knowledge End-to-End Encryption

GCopy combines **ephemeral RAM-only storage** with optional **client-side Zero-Knowledge End-to-End Encryption (E2EE)** so you can synchronize sensitive passwords, screenshots, and documents even over a public or shared instance without trusting the server operator.

## How Zero-Knowledge E2EE Works

```mermaid
sequenceDiagram
    participant A as Device A (Browser)
    participant S as GCopy Server (RAM Wall)
    participant B as Device B (Browser)

    Note over A: Derive 256-bit AES-GCM key locally<br/>from E2EE password (PBKDF2-SHA256)
    Note over A: Encrypt {type, mimeType, fileName} + bytes
    A->>S: POST /api/v1/clipboard<br/>Authorization: Bearer G8K2P9X4<br/>Body: GCOPY_E2E\x01 + salt + iv + ciphertext
    Note over S: Server sees ONLY opaque ciphertext.<br/>No password, no filename, no real MIME type.
    B->>S: GET /api/v1/clipboard<br/>Authorization: Bearer G8K2P9X4
    S-->>B: GCOPY_E2E\x01 + salt + iv + ciphertext
    Note over B: Verify GCM tag & decrypt locally<br/>into original text / screenshot / file
```

1. **Routing vs. Encryption Separation**:
   - Your **8-character token** (`Authorization: Bearer <token>`) acts solely as the mailbox address in the server's in-memory `Wall`. When E2EE is disabled, `curl` and iOS Shortcuts work with plain bytes out of the box.
   - On the **Token Login** card (or anytime via the top-right **Avatar menu → Encryption**), fill in an optional **Encryption password** (or click the generate button) to encrypt all outgoing text, screenshots, and files inside your browser before upload. Leave it empty for plain sync.
2. **Zero Metadata Leakage**:
   - Both the payload bytes **and** its metadata (`type`, `mimeType`, and original `fileName`) are sealed inside the encrypted frame. On the wire, the server only sees `Content-Type: application/octet-stream` and `X-Type: text` with no `X-FileName`.
3. **Zero-Server QR Key Sync (`#key=...`)**:
   - When E2EE is enabled, the login QR code and **Copy link** button in the top-right avatar menu append `#key=<base64url(password)>` as a **URL fragment**.
   - Per RFC 3986 and browser security standards, URL fragments (`#...`) are **never transmitted in HTTP requests** to the server or reverse proxies. Scanning the QR code on your phone pre-fills both the 8-character token and the encryption password automatically.

---

## Cryptographic Envelope Specification (`v1`)

All cryptographic operations use the native W3C **Web Crypto API** (`crypto.subtle`) with zero third-party cryptographic dependencies:

| Parameter | Value |
| :--- | :--- |
| **KDF** | `PBKDF2-HMAC-SHA256`, `100,000` iterations, fresh 16-byte random salt per upload |
| **Cipher** | `AES-256-GCM`, fresh 12-byte random IV per upload, 128-bit (16-byte) authentication tag |
| **Authenticated Header (AAD)** | 10 bytes: ASCII `"GCOPY_E2E"` + `0x01` (`47 43 4f 50 59 5f 45 32 45 01`) |

### Binary Wire Layout

```text
Offset   Length    Description
0        10        Magic + version: "GCOPY_E2E\x01" (authenticated via GCM additionalData)
10       16        Random PBKDF2 salt
26       12        Random AES-256-GCM IV (nonce)
38       N + 16    AES-256-GCM ciphertext + 16-byte tag over Plaintext Frame:
                     [0..3]     uint32 big-endian metadata JSON byte length (M)
                     [4..4+M]   UTF-8 JSON: {"type":"text|screenshot|file","mimeType":"...","fileName":"..."}
                     [4+M..N]   Raw payload bytes
```

Any modification to the header, salt, IV, metadata, or ciphertext fails GCM authentication and is rejected before touching your clipboard.

---

## CLI Compatibility (`curl` & Node.js)

- **Plaintext `curl` remains 100% compatible**: Even when your browser has E2EE enabled, pulling an unencrypted payload pushed by `curl` still works seamlessly.
- **Encrypted CLI push/pull (zero npm packages)**: Using Node.js 20+ built-in Web Crypto, you can push or pull E2EE payloads directly from headless servers:

```bash
export GCOPY_URL="https://gcopy.link"
export GCOPY_TOKEN="G8K2P9X4"
export GCOPY_PASS="your-e2ee-password"

# Encrypt stdin text locally and push ciphertext via curl
echo "top-secret token" | node -e '
const fs = require("node:fs");
const { webcrypto: crypto } = require("node:crypto");
(async () => {
  const data = fs.readFileSync(0);
  const header = Buffer.from("47434f50595f45324501", "hex");
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const meta = Buffer.from(JSON.stringify({ type: "text", mimeType: "text/plain" }));
  const frame = Buffer.alloc(4 + meta.length + data.length);
  frame.writeUInt32BE(meta.length, 0);
  meta.copy(frame, 4);
  data.copy(frame, 4 + meta.length);
  const baseKey = await crypto.subtle.importKey("raw", Buffer.from(process.env.GCOPY_PASS), "PBKDF2", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations: 100000, hash: "SHA-256" }, baseKey, { name: "AES-GCM", length: 256 }, false, ["encrypt"]);
  const ct = Buffer.from(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: header }, key, frame));
  process.stdout.write(Buffer.concat([header, Buffer.from(salt), Buffer.from(iv), ct]));
})();
' | curl -fsSL "$GCOPY_URL/api/v1/clipboard" \
  -H "Authorization: Bearer $GCOPY_TOKEN" \
  -H "Content-Type: application/octet-stream" \
  -H "X-Type: text" \
  --data-binary @- >/dev/null
```

- **Encrypted CLI pull & decrypt**: Fetch the ciphertext and decrypt it locally (plaintext passes through untouched; text goes to `stdout`, screenshots are saved as `screenshot.png`, and files are saved using their original filename):

```bash
curl -fsSL "$GCOPY_URL/api/v1/clipboard" \
  -H "Authorization: Bearer $GCOPY_TOKEN" | node -e '
const fs = require("node:fs");
const path = require("node:path");
const { webcrypto: crypto } = require("node:crypto");
(async () => {
  const buf = fs.readFileSync(0);
  const header = Buffer.from("47434f50595f45324501", "hex");
  if (buf.length < 58 || !buf.subarray(0, 10).equals(header)) {
    process.stdout.write(buf);
    return;
  }
  const salt = buf.subarray(10, 26);
  const iv = buf.subarray(26, 38);
  const ct = buf.subarray(38);
  const baseKey = await crypto.subtle.importKey("raw", Buffer.from(process.env.GCOPY_PASS), "PBKDF2", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations: 100000, hash: "SHA-256" }, baseKey, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
  const plain = Buffer.from(await crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData: header }, key, ct));
  const metaLen = plain.readUInt32BE(0);
  const meta = JSON.parse(plain.subarray(4, 4 + metaLen).toString("utf8"));
  const data = plain.subarray(4 + metaLen);
  if (meta.type === "file" && meta.fileName) {
    const out = path.basename(meta.fileName);
    fs.writeFileSync(out, data);
    console.error(`Saved ${out} (${data.length} bytes)`);
  } else if (meta.type === "screenshot") {
    const ext = (meta.mimeType || "image/png").split("/")[1]?.split(";")[0] || "png";
    const out = `screenshot.${ext}`;
    fs.writeFileSync(out, data);
    console.error(`Saved ${out} (${data.length} bytes)`);
  } else {
    process.stdout.write(data);
  }
})();
'
```
