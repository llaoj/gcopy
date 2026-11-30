# 安全架构与零知识端到端加密（E2EE）

GCopy 在**纯内存瞬时存储（无数据库、24 小时自动销毁）**的基础上，提供可选的**客户端零知识端到端加密（Zero-Knowledge E2EE）**——即使使用公共实例或经过多层反向代理，服务器管理员也无法看到你同步的文字、截图或文件内容与文件名。

## 零知识加密工作原理

```mermaid
sequenceDiagram
    participant A as 设备 A（浏览器）
    participant S as GCopy 服务端（内存 Wall）
    participant B as 设备 B（浏览器）

    Note over A: 本地通过 PBKDF2-SHA256 从加密密码<br/>派生 256 位 AES-GCM 密钥
    Note over A: 将 {type, mimeType, fileName} 与原始字节整体加密
    A->>S: POST /api/v1/clipboard<br/>Authorization: Bearer G8K2P9X4<br/>Body: GCOPY_E2E\x01 + salt + iv + 密文
    Note over S: 服务端仅见二进制密文<br/>不知晓加密密码、真实类型与文件名
    B->>S: GET /api/v1/clipboard<br/>Authorization: Bearer G8K2P9X4
    S-->>B: GCOPY_E2E\x01 + salt + iv + 密文
    Note over B: 本地校验 GCM 认证标签并解密<br/>还原文字 / 截图 / 原始文件名下载
```

1. **路由令牌与加密密钥完全分离**：
   - **8 位令牌**（`Authorization: Bearer <8位令牌>`）仅作为服务端内存 `Wall` 的“房间号”；未开启加密时，`curl` 与 iOS 快捷指令零门槛直连明文传输。
   - 在 **令牌登录** 卡片下方（或随时点击右上角 **头像菜单 → 端到端加密**）填写可选的**加密口令**（也可点右侧按钮随机生成），所有上传的文字、截图、文件都会先在浏览器本地完成 `AES-256-GCM` 加密再发送；留空或清空保存则为不加密。加密口令**绝不发送给服务器**。
2. **零元数据泄露**：
   - 不仅剪贴板正文被加密，连数据的真实类型（`text` / `screenshot` / `file`）、MIME 类型以及**原始文件名**也一并封装在加密帧内部；网络传输层统一表现为 `Content-Type: application/octet-stream`，服务端无法获知你传的是密码还是某份具体文档。
3. **扫码免输密且不经服务端（`#key=...` 锚点同步）**：
   - 开启端到端加密后，点击右上角头像展开的**登录二维码**和**复制链接**会自动在末尾附带 `#key=<base64url(加密密码)>`。
   - 根据浏览器与 HTTP 标准（RFC 3986），URL 中 `#` 号后面的锚点（Fragment）**永远不会在网络请求中发送给服务端或反向代理**。手机扫码打开登录页后会自动填好 8 位令牌与加密口令，点击开始使用即可完成配置。

---

## 加密信封二进制规范（`v1`）

客户端完全基于浏览器原生 **Web Crypto API**（`crypto.subtle`）实现，零第三方加密库依赖：

| 参数项 | 规格 |
| :--- | :--- |
| **密钥派生（KDF）** | `PBKDF2-HMAC-SHA256`，迭代 `100,000` 次，每次上传随机生成 16 字节 `Salt` |
| **对称认证加密** | `AES-256-GCM`，每次上传随机生成 12 字节 `IV`，附带 128 位（16 字节）完整性认证标签 |
| **附加认证数据（AAD）** | 10 字节固定魔数与版本号：`"GCOPY_E2E\x01"`（十六进制 `47 43 4f 50 59 5f 45 32 45 01`） |

### 字节布局

```text
偏移量   长度      说明
0        10        魔数头 + 版本号："GCOPY_E2E\x01"（作为 GCM additionalData 参与防篡改校验）
10       16        随机 PBKDF2 Salt
26       12        随机 AES-256-GCM IV
38       N + 16    AES-256-GCM 密文 + 16 字节认证标签，解密后的明文帧结构为：
                     [0..3]     uint32 大端序：元数据 JSON 字节长度（M）
                     [4..4+M]   UTF-8 JSON：{"type":"text|screenshot|file","mimeType":"...","fileName":"..."}
                     [4+M..N]   原始数据字节
```

任何对魔数头、Salt、IV、元数据或密文的篡改，或密码不匹配，都会直接触发 GCM 认证失败并拒绝写入剪贴板。

---

## 命令行 `curl` 协同说明

- **明文 `curl` 完全兼容**：即使浏览器开启了端到端加密，依然可以正常拉取远程服务器通过普通 `curl` 推送过来的明文内容。
- **命令行端到端加密推送（零依赖，使用 Node.js 20+ 内置 Web Crypto）**：如果你希望从远程 SSH 服务器推送的内容在传输与服务端内存中同样全程加密，可直接运行：

```bash
export GCOPY_URL="https://gcopy.link"
export GCOPY_TOKEN="G8K2P9X4"
export GCOPY_PASS="你的加密密码"

# 在终端本地加密标准输入并推送密文
echo "绝密配置内容" | node -e '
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

- **命令行拉取并解密**：将服务端返回的密文在本地校验并解密（若是明文则原样输出；文本输出到标准输出，截图保存为 `screenshot.png`，文件按原始文件名保存到当前目录）：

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
