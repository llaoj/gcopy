# 使用源代码部署

GCopy 是一个内嵌前端的单一 Go 二进制文件，无需单独部署前端。

## 获取二进制文件

### 从源码构建

前置条件：Go 1.20+、Node.js 18.17+、git

```bash
git clone https://github.com/llaoj/gcopy.git
cd gcopy
make bin/gcopy
```

构建过程：编译 Next.js 前端为静态文件 → 通过 `go:embed` 嵌入 Go 二进制 → 生成 `bin/gcopy`

### 从 Release 下载

从 [GitHub Releases](https://github.com/llaoj/gcopy/releases) 下载对应平台（支持 `linux`、`darwin`、`windows` 的 `amd64` 与 `arm64` 架构）的压缩包，解压即可获得单文件 `gcopy`（Windows 为 `gcopy.exe`）。

## 快速开始

浏览器剪贴板 API 要求 HTTPS。请使用客户端已信任的证书（例如 Let's Encrypt），或通过 Caddy / Cloudflare Tunnel 终止 HTTPS：

```bash
# cert.pem 和 key.pem 必须是客户端信任的证书
./gcopy -tls-cert-file=/path/to/fullchain.pem -tls-key-file=/path/to/privkey.pem
```

访问 `https://<host>:3375`。

> 不建议使用自签名证书部署：浏览器在手动继续后可以打开页面，但会拦截不受信任 HTTPS 上的文件下载。参见下方 [HTTPS 配置](#https-配置)。

## 认证

所有配置可通过命令行参数或环境变量（`GCOPY_` 前缀）完成。用户使用 8 位字符令牌认证。

## 限流与内存上限

- **流量控制**：GCopy **不内置限流**，专注核心同步逻辑；若暴露给不可信客户端，请在边缘网关（Cloudflare WAF、nginx `limit_req`、Istio、sidecar 等）做流量控制，尤其是 `POST /api/v1/user/token/generate`、`POST /api/v1/user/token/verify` 和 `POST /api/v1/clipboard`。
- **内存上限（LRU 淘汰）**：通过 `-max-memory`（`GCOPY_MAX_MEMORY`，默认 `512` MiB）限制剪贴板占用的总内存；超出水位时自动按最久未使用（LRU）淘汰旧数据。

## HTTPS 配置

浏览器剪贴板 API 要求 HTTPS。请使用客户端信任的证书，或通过带自动 HTTPS 的反向代理部署。

不建议使用自签名证书部署：浏览器会拦截不受信任 HTTPS 上的文件下载。请使用正式域名证书或反向代理 / Tunnel。

### 配置域名证书

```bash
...
-tls-cert-file=/path/to/cert.pem \
-tls-key-file=/path/to/key.pem
```

配置证书后 GCopy 可直接提供 HTTPS 服务，无需反向代理。

### 使用反向代理

GCopy 以 HTTP 启动，由反向代理（Nginx、Caddy 等）处理 TLS：

```bash
...
-listen=127.0.0.1:3375
```

反向代理将 HTTPS 流量转发到 3375 端口即可。

> **配合网关 SSO / Basic Auth 免输令牌登录：** 如果你在反向代理层已经启用了身份认证（如 Caddy + Authelia、Authentik 或 HTTP Basic Auth），可以在转发时向上游注入 `Authorization: Bearer <8位令牌>`（例如 Caddy 配置 `header_up Authorization "Bearer G8K2P9X4"`），浏览器打开即自动进入该剪贴板空间，无需再次输入令牌。

## 配置参考

| 参数 | 环境变量 | 默认值 | 说明 |
|------|---------|--------|------|
| `-listen` | `GCOPY_LISTEN` | `:3375` | 监听地址 |
| `-tls-cert-file` | `GCOPY_TLS_CERT_FILE` | - | TLS 证书文件 |
| `-tls-key-file` | `GCOPY_TLS_KEY_FILE` | - | TLS 密钥文件 |
| `-inline-content-limit-mb` | `GCOPY_INLINE_CONTENT_LIMIT_MB` | `10` | 内联剪切板大小上限（MiB），超过后自动流式传输 |
| `-max-memory` | `GCOPY_MAX_MEMORY` | `512` | 全局内存上限（LRU 自动淘汰，MiB，`0` 为不限） |
| `-debug` | `GCOPY_DEBUG` | `false` | 调试模式 |
| `-version` | - | `false` | 打印版本 |

## 开发环境

使用 `scripts/dev.sh` 启动开发环境，前后端作为独立进程运行并支持热更新：

```bash
brew install mkcert
mkcert -install
./scripts/dev.sh
```

开发环境需要 `mkcert`。Chrome 会拒绝从不受信任的自签 HTTPS 证书下载文件，所以脚本会生成受本地信任的证书，覆盖 `localhost`、`127.0.0.1`、`::1` 和当前局域网 IP。

- 前端：`https://localhost:3375`（Next.js 开发服务器，HTTPS）
- 后端：`http://localhost:3376`（Go 服务器）
