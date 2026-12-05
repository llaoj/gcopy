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

> You can also use a valid certificate or a reverse proxy for HTTPS. See [Automatic HTTPS with Caddy](#automatic-https-with-caddy), [Cloudflare Tunnel](#cloudflare-tunnel-no-public-ip-home-nas), or [TLS Configuration](#tls-built-in-https) below.

## Automatic HTTPS with Caddy

If you have a server with a public IP and a domain name, use [`deploy/docker-compose.caddy.yml`](https://github.com/llaoj/gcopy/blob/main/deploy/docker-compose.caddy.yml) to run GCopy behind Caddy with automatic Let's Encrypt HTTPS certificate issuance and renewal — no manual certificate setup or `Caddyfile` needed.

1. Point your domain's DNS `A` / `AAAA` record (for example `copy.example.com`) to your server and open ports `80` and `443`.
2. Download the Compose template, write your domain to `.env`, and start both containers:

```bash
curl -fsSLO https://raw.githubusercontent.com/llaoj/gcopy/main/deploy/docker-compose.caddy.yml
echo "GCOPY_DOMAIN=copy.example.com" > .env
docker compose -f docker-compose.caddy.yml up -d
```

Visit `https://copy.example.com` — Caddy obtains a trusted HTTPS certificate automatically, so browser Clipboard API, camera QR scanning, and PWA installation work out of the box with no security warnings.

## Cloudflare Tunnel (No Public IP / Home NAS)

Ideal for home NAS devices (Synology, Unraid, TrueNAS), Raspberry Pi, or servers behind NAT with no public IP or open firewall ports. Cloudflare terminates HTTPS automatically and routes traffic over an outbound tunnel.

1. In [Cloudflare Zero Trust](https://one.dash.cloudflare.com/), open **Networks > Tunnels** and click **Create a tunnel** (choose **Cloudflared**).
2. Name the tunnel (e.g. `gcopy`) and copy the generated **Tunnel Token** (`eyJ...`).
3. Under the tunnel's **Public Hostname** tab, add a hostname (e.g. `copy.example.com`) pointing to:
   - **Service Type**: `HTTP`
   - **URL**: `gcopy:3375`
4. Download [`deploy/docker-compose.cloudflared.yml`](https://github.com/llaoj/gcopy/blob/main/deploy/docker-compose.cloudflared.yml), save your token to `.env`, and start the stack:

```bash
curl -fsSLO https://raw.githubusercontent.com/llaoj/gcopy/main/deploy/docker-compose.cloudflared.yml
echo "CLOUDFLARE_TUNNEL_TOKEN=eyJ..." > .env
docker compose -f docker-compose.cloudflared.yml up -d
```

Visit `https://copy.example.com` from any device. No ports need to be exposed on your router, and you can optionally layer Cloudflare WAF rate limiting or Cloudflare Access on top of the hostname.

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
| `GCOPY_INLINE_CONTENT_LIMIT_MB` | Inline clipboard size limit (MiB); larger files are streamed | `10` | No |
| `GCOPY_MAX_MEMORY` | Total RAM cap with LRU eviction (MiB, `0` = unlimited) | `512` | No |
| `GCOPY_DEBUG` | Debug mode | `false` | No |
