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

> 也可以使用正式证书或免手动配置证书的一键模板，参见下方 [Caddy 自动 HTTPS 一键部署](#caddy-自动-https-一键部署)、[Cloudflare Tunnel（无公网 IP / 家庭 NAS）](#cloudflare-tunnel-无公网-ip-家庭-nas) 或 [TLS 配置](#tls-内置-https)。

## Caddy 自动 HTTPS 一键部署

如果你有带公网 IP 的服务器和自有域名，可以直接使用仓库内置的 [`deploy/docker-compose.caddy.yml`](https://github.com/llaoj/gcopy/blob/main/deploy/docker-compose.caddy.yml)——由 Caddy 自动申请并续期 Let's Encrypt 证书，无需手写 `Caddyfile` 或手动签证书：

1. 将域名（例如 `copy.example.com`）的 DNS `A` / `AAAA` 记录解析到服务器，并放行防火墙 `80` 和 `443` 端口。
2. 下载模板、将域名写入 `.env` 并启动：

```bash
curl -fsSLO https://raw.githubusercontent.com/llaoj/gcopy/main/deploy/docker-compose.caddy.yml
echo "GCOPY_DOMAIN=copy.example.com" > .env
docker compose -f docker-compose.caddy.yml up -d
```

打开 `https://copy.example.com` 即可使用受信任的 HTTPS 证书，浏览器剪贴板 API、应用内扫码登录和主屏幕 PWA 安装全部开箱即用，不再弹出自签名告警。

## Cloudflare Tunnel（无公网 IP / 家庭 NAS）

非常适合群晖 / 威联通 / Unraid / 飞牛等家庭 NAS、树莓派或内网机器——**无需公网 IP、无需路由器端口映射、无需申请证书**，通过出站隧道即可在全球任意设备用 HTTPS 访问自己的 GCopy。

1. 打开 [Cloudflare Zero Trust](https://one.dash.cloudflare.com/)，进入 **Networks > Tunnels**，点击 **Create a tunnel**（类型选 **Cloudflared**）。
2. 为隧道命名（例如 `gcopy`），复制页面给出的 **Tunnel Token**（以 `eyJ...` 开头）。
3. 切换到该隧道的 **Public Hostname** 标签页，添加访问域名（例如 `copy.example.com`）：
   - **Service Type**：`HTTP`
   - **URL**：`gcopy:3375`
4. 在 NAS 或宿主机上下载 [`deploy/docker-compose.cloudflared.yml`](https://github.com/llaoj/gcopy/blob/main/deploy/docker-compose.cloudflared.yml)、将 Token 写入 `.env` 并启动：

```bash
curl -fsSLO https://raw.githubusercontent.com/llaoj/gcopy/main/deploy/docker-compose.cloudflared.yml
echo "CLOUDFLARE_TUNNEL_TOKEN=eyJ..." > .env
docker compose -f docker-compose.cloudflared.yml up -d
```

启动后直接访问 `https://copy.example.com` 即可。宿主机无需对外暴露任何端口，还可以顺便在 Cloudflare 控制台叠加 WAF 限流或 Cloudflare Access 访问控制。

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
| `GCOPY_INLINE_CONTENT_LIMIT_MB` | 内联剪切板大小上限（MiB），超过后自动流式传输 | `10` | 否 |
| `GCOPY_MAX_MEMORY` | 全局内存上限（LRU 自动淘汰，MiB，`0` 为不限） | `512` | 否 |
| `GCOPY_DEBUG` | 调试模式 | `false` | 否 |
