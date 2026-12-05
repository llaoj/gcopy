# Deploy from Source

GCopy is a single Go binary with the frontend embedded — no separate frontend deployment needed.

## Get the Binary

### Build from Source

Prerequisites: Go 1.20+, Node.js 18.17+, git

```bash
git clone https://github.com/llaoj/gcopy.git
cd gcopy
make bin/gcopy
```

Build process: compile Next.js frontend to static files → embed via `go:embed` → produce `bin/gcopy`

### Download from Release

Download the prebuilt archive for your platform (`linux`, `darwin`, or `windows` on `amd64` / `arm64`) from [GitHub Releases](https://github.com/llaoj/gcopy/releases) and extract `gcopy` (`gcopy.exe` on Windows).

## Quick Start

The browser Clipboard API requires HTTPS. Use a certificate that clients already trust (for example Let's Encrypt), or terminate HTTPS with Caddy / Cloudflare Tunnel:

```bash
# cert.pem and key.pem must be trusted by clients
./gcopy -tls-cert-file=/path/to/fullchain.pem -tls-key-file=/path/to/privkey.pem
```

Visit `https://<host>:3375`.

> Self-signed certificates are not suitable for deployment: browsers may open the page after a warning, but they block file downloads over untrusted HTTPS. See [HTTPS Configuration](#https-configuration) below.

## Authentication

All configuration can be done via command-line flags or environment variables (with `GCOPY_` prefix). Users authenticate with an 8-character token.

## Rate Limiting & Memory Cap

- **Rate Limiting**: GCopy has **no built-in rate limiting** — it focuses strictly on clipboard sync logic. If exposed to untrusted clients, apply traffic control at the edge gateway (Cloudflare WAF, nginx `limit_req`, Istio, a sidecar, etc.), especially for `POST /api/v1/user/token/generate`, `POST /api/v1/user/token/verify` and `POST /api/v1/clipboard`.
- **Memory Cap (LRU)**: Total in-memory clipboard usage is bounded by `-max-memory` (`GCOPY_MAX_MEMORY`, default `512` MiB). When exceeded, least-recently-used clipboards are evicted automatically.

## HTTPS Configuration

The browser Clipboard API requires HTTPS. Configure GCopy with a certificate that clients trust, or place it behind a reverse proxy with automatic HTTPS.

Self-signed certificates are not supported for deployment because browsers block file downloads over untrusted HTTPS. Use a domain certificate or a reverse proxy / tunnel instead.

### Domain Certificate

```bash
...
-tls-cert-file=/path/to/cert.pem \
-tls-key-file=/path/to/key.pem
```

With a certificate configured, GCopy serves HTTPS directly — no reverse proxy needed.

### Reverse Proxy

Run GCopy with HTTP and let a reverse proxy (Nginx, Caddy, etc.) handle TLS:

```bash
...
-listen=127.0.0.1:3375
```

Configure the reverse proxy to forward HTTPS traffic to port 3375.

> **Auto-login behind SSO / Basic Auth:** If your reverse proxy already authenticates users (e.g. Caddy + Authelia, Authentik, or HTTP Basic Auth), you can inject `Authorization: Bearer <8-char-token>` upstream (e.g. Caddy `header_up Authorization "Bearer G8K2P9X4"`) so browsers log in automatically without entering a token.

## Configuration Reference

| Flag | Environment Variable | Default | Description |
|------|---------------------|---------|-------------|
| `-listen` | `GCOPY_LISTEN` | `:3375` | Listen address |
| `-tls-cert-file` | `GCOPY_TLS_CERT_FILE` | - | TLS certificate file |
| `-tls-key-file` | `GCOPY_TLS_KEY_FILE` | - | TLS key file |
| `-inline-content-limit-mb` | `GCOPY_INLINE_CONTENT_LIMIT_MB` | `10` | Inline clipboard size limit (MiB); larger files are streamed |
| `-max-memory` | `GCOPY_MAX_MEMORY` | `512` | Total RAM cap with LRU eviction (MiB, `0` = unlimited) |
| `-debug` | `GCOPY_DEBUG` | `false` | Debug mode |
| `-version` | - | `false` | Print version |

## Development

For development with hot-reload, use `scripts/dev.sh` which starts the frontend and backend as separate processes:

```bash
brew install mkcert
mkcert -install
./scripts/dev.sh
```

`mkcert` is required for the dev environment. Chrome rejects file downloads over an untrusted self-signed certificate, so the dev script generates a locally trusted certificate covering `localhost`, `127.0.0.1`, `::1`, and the current LAN IP.

- Frontend: `https://localhost:3375` (Next.js dev server with HTTPS)
- Backend: `http://localhost:3376` (Go server)
