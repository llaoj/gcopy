# 使用 Docker 部署

GCopy 提供单一容器镜像，前端已嵌入 Go 二进制中。

## 快速开始

浏览器剪贴板 API 要求 HTTPS。以下示例使用自签名证书快速启动：

```bash
# 1. 生成自签名证书
curl -sSL https://raw.githubusercontent.com/llaoj/gcopy/main/scripts/gen-cert.sh | bash

# 2. 启动容器
docker run -d \
  --name gcopy \
  --restart unless-stopped \
  -p 3375:3375 \
  -v $(pwd)/cert.pem:/cert.pem:ro \
  -v $(pwd)/key.pem:/key.pem:ro \
  -e GCOPY_TLS_CERT_FILE=/cert.pem \
  -e GCOPY_TLS_KEY_FILE=/key.pem \
  llaoj/gcopy:latest
```

访问 `https://<host>:3375`，浏览器会提示证书不受信任，选择继续即可。

> 也可以使用正式证书或反向代理提供 HTTPS，参见下方 [TLS 配置](#tls内置-https)。

## 配置

所有配置通过 `GCOPY_` 前缀的环境变量完成。

> **限流与内存上限：** GCopy 不内置流量控制（限流属于边缘网关职责，公网部署请在 Cloudflare WAF、nginx、Caddy、Istio 等边缘层针对 `POST /api/v1/user/token/generate`、`POST /api/v1/user/token/verify` 和 `POST /api/v1/clipboard` 配置限流）。进程自身的剪贴板内存占用由 `GCOPY_MAX_MEMORY`（LRU 自动淘汰）保护。

### 令牌认证

用户使用 8 位字符令牌通过 `Authorization: Bearer <token>` 无状态认证，无需在服务端配置密钥或数据库。

### TLS（内置 HTTPS）

GCopy 可以直接加载证书提供 HTTPS 服务，无需反向代理：

```yaml
-e GCOPY_TLS_CERT_FILE=/path/to/cert.pem
-e GCOPY_TLS_KEY_FILE=/path/to/key.pem
# 将证书文件挂载到容器中
-v /path/to/cert.pem:/path/to/cert.pem:ro
-v /path/to/key.pem:/path/to/key.pem:ro
```

`GCOPY_TLS_CERT_FILE` 和 `GCOPY_TLS_KEY_FILE` 必须同时设置才能启用 TLS。

### 反向代理

GCopy 以 HTTP 启动，由反向代理（Nginx、Caddy 等）处理 TLS：

```yaml
-e GCOPY_LISTEN=127.0.0.1:3375
# 不需要配置 TLS 环境变量
```

反向代理将 HTTPS 流量转发到 3375 端口即可。

> **配合网关 SSO / Basic Auth 免输令牌登录：** 如果你在反向代理层已经启用了身份认证（如 Caddy + Authelia、Authentik 或 HTTP Basic Auth），可以在转发时向上游注入 `Authorization: Bearer <8位令牌>`（例如 Caddy 配置 `header_up Authorization "Bearer G8K2P9X4"`），浏览器打开即自动进入该剪贴板空间，无需再次输入令牌。

### 环境变量说明

| 变量 | 说明 | 默认值 | 必需 |
|------|------|--------|------|
| `GCOPY_LISTEN` | 监听地址 | `:3375` | 否 |
| `GCOPY_TLS_CERT_FILE` | TLS 证书文件路径 | - | 否 |
| `GCOPY_TLS_KEY_FILE` | TLS 密钥文件路径 | - | 否 |
| `GCOPY_MAX_CONTENT_LENGTH` | 最大剪切板大小（MiB） | `10` | 否 |
| `GCOPY_MAX_MEMORY` | 全局内存上限（LRU 自动淘汰，MiB，`0` 为不限） | `512` | 否 |
| `GCOPY_DEBUG` | 调试模式 | `false` | 否 |
