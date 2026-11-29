# Deploy by Docker

GCopy provides a single container image with frontend embedded in the Go binary. 

## Quick Start

The browser Clipboard API requires HTTPS. The following example uses a self-signed certificate:

```bash
# 1. Generate a self-signed certificate
curl -sSL https://raw.githubusercontent.com/llaoj/gcopy/main/scripts/gen-cert.sh | bash

# 2. Start the container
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

Visit `https://<host>:3375`. The browser will warn about the self-signed certificate — proceed to continue.

> You can also use a valid certificate or a reverse proxy for HTTPS. See [TLS Configuration](#tls-built-in-https) below.

## Configuration

All configuration is done via environment variables with the `GCOPY_` prefix.

> **Rate limiting:** GCopy has no built-in rate limiting — traffic control belongs at the edge gateway (Cloudflare WAF, nginx, Caddy, Istio, ...), especially for `POST /api/v1/user/token/generate`, `POST /api/v1/user/token/verify` and `POST /api/v1/clipboard`. In-memory clipboard storage itself is bounded by `GCOPY_MAX_MEMORY` (LRU eviction).

### Token Authentication

Users authenticate with an 8-character token via `Authorization: Bearer <token>` — no server-side secret key or session database is required.

### TLS (Built-in HTTPS)

GCopy can load certificates to serve HTTPS directly, no reverse proxy needed:

```yaml
-e GCOPY_TLS_CERT_FILE=/path/to/cert.pem
-e GCOPY_TLS_KEY_FILE=/path/to/key.pem
# Mount the certificate files into the container
-v /path/to/cert.pem:/path/to/cert.pem:ro
-v /path/to/key.pem:/path/to/key.pem:ro
```

Both `GCOPY_TLS_CERT_FILE` and `GCOPY_TLS_KEY_FILE` must be set to enable TLS.

### Reverse Proxy

Run GCopy with HTTP and let a reverse proxy (Nginx, Caddy, etc.) handle TLS:

```yaml
-e GCOPY_LISTEN=127.0.0.1:3375
# No TLS environment variables needed
```

Configure the reverse proxy to forward HTTPS traffic to port 3375.

> **Auto-login behind SSO / Basic Auth:** If your reverse proxy already authenticates users (e.g. Caddy + Authelia, Authentik, or HTTP Basic Auth), you can inject `Authorization: Bearer <8-char-token>` upstream (e.g. Caddy `header_up Authorization "Bearer G8K2P9X4"`) so browsers log in automatically without entering a token.

### Environment Variables Reference

| Variable | Description | Default | Required |
|----------|-------------|---------|----------|
| `GCOPY_LISTEN` | Listen address | `:3375` | No |
| `GCOPY_TLS_CERT_FILE` | TLS certificate file path | - | No |
| `GCOPY_TLS_KEY_FILE` | TLS key file path | - | No |
| `GCOPY_MAX_CONTENT_LENGTH` | Max clipboard size (MiB) | `10` | No |
| `GCOPY_MAX_MEMORY` | Total RAM cap with LRU eviction (MiB, `0` = unlimited) | `512` | No |
| `GCOPY_DEBUG` | Debug mode | `false` | No |
