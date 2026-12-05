#!/bin/bash

set -e

# Project root directory
ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"

# Resolve the LAN address used by the default route.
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

LAN_IP="$(detect_lan_ip)"

CERT_FILE="$ROOT_DIR/.dev/127.0.0.1.pem"
KEY_FILE="$ROOT_DIR/.dev/127.0.0.1-key.pem"

mkdir -p "$ROOT_DIR/.dev"
"$ROOT_DIR/scripts/gen-cert.sh" "$CERT_FILE" "$KEY_FILE" "$LAN_IP" --dev

# Start backend in background
echo "Starting backend..."
cd "$ROOT_DIR"
go run cmd/gcopy.go \
    -listen=:3376 \
    -debug &
BACKEND_PID=$!

# Start frontend in background
echo "Starting frontend..."
cd "$ROOT_DIR/frontend"
export SERVER_URL=http://localhost:3376
npx next dev -p 3375 \
    --experimental-https \
    --experimental-https-key="$KEY_FILE" \
    --experimental-https-cert="$CERT_FILE" &
FRONTEND_PID=$!

cleanup() {
    echo "Shutting down..."
    kill $BACKEND_PID $FRONTEND_PID 2>/dev/null
    wait $BACKEND_PID $FRONTEND_PID 2>/dev/null
}
trap cleanup EXIT INT TERM

echo ""
echo "GCopy dev environment started!"
echo "  Frontend:       https://localhost:3375"
if [ -n "$LAN_IP" ]; then
    echo "  Frontend (LAN): https://$LAN_IP:3375"
fi
echo "  Backend:        http://localhost:3376"
echo ""

wait
