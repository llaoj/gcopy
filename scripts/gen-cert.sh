#!/bin/bash
set -e

CERT_FILE="${1:-cert.pem}"
KEY_FILE="${2:-key.pem}"
LAN_IP="${3:-}"
DEV_MODE="${4:-}"

if [ "$DEV_MODE" != "--dev" ]; then
    echo "error: gen-cert.sh is only used by the development environment." >&2
    echo "For deployments, use a trusted certificate (Let's Encrypt, Caddy, Cloudflare Tunnel, etc.)." >&2
    exit 1
fi

if ! command -v mkcert >/dev/null 2>&1; then
    echo "error: mkcert is required for the dev environment." >&2
    echo "Install it with: brew install mkcert && mkcert -install" >&2
    exit 1
fi

detect_lan_ip() {
    local ip
    if command -v ip >/dev/null 2>&1; then
        ip=$(ip route get 1.1.1.1 2>/dev/null | awk '{for (i = 1; i <= NF; i++) if ($i == "src") {print $(i + 1); exit}}')
        if [ -n "$ip" ]; then
            echo "$ip"
            return
        fi
    fi
    if command -v ipconfig >/dev/null 2>&1; then
        local iface
        iface=$(route -n get default 2>/dev/null | awk '/interface:/{print $2; exit}')
        if [ -n "$iface" ]; then
            ip=$(ipconfig getifaddr "$iface" 2>/dev/null || true)
            if [ -n "$ip" ]; then
                echo "$ip"
                return
            fi
        fi
        for iface in en0 en1; do
            ip=$(ipconfig getifaddr "$iface" 2>/dev/null || true)
            if [ -n "$ip" ]; then
                echo "$ip"
                return
            fi
        done
    fi
    if command -v hostname >/dev/null 2>&1; then
        ip=$(hostname -I 2>/dev/null | tr ' ' '\n' | awk '/^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$/' | head -n1)
        if [ -n "$ip" ]; then
            echo "$ip"
        fi
    fi
}

if [ -z "$LAN_IP" ]; then
    LAN_IP="$(detect_lan_ip)"
fi

HOSTS=(localhost 127.0.0.1 ::1)
if [ -n "$LAN_IP" ]; then
    HOSTS+=("$LAN_IP")
fi

echo "Using mkcert to generate a locally trusted certificate..."
# mkcert -install may need sudo for the system keychain. The CA can also be
# trusted in the login keychain manually; generation still works in that case.
mkcert -install || echo "warning: mkcert could not install its CA automatically; make sure it is trusted." >&2
if ! mkcert -cert-file "$CERT_FILE" -key-file "$KEY_FILE" "${HOSTS[@]}"; then
    echo "error: mkcert failed to generate the dev certificate." >&2
    exit 1
fi
echo "Done: $CERT_FILE, $KEY_FILE"
echo "Restart Chrome to pick up the trusted certificate."
