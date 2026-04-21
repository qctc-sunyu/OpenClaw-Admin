#!/usr/bin/env bash
# 将 OpenClaw-Admin 设备注册到目标 Gateway 的 paired.json（已批准状态）
# 用法:
#   DEVICE_ID=<id> PUBLIC_KEY=<key> bash register-device-on-gateway.sh
#   bash register-device-on-gateway.sh <device-id> <public-key>
set -euo pipefail

DEVICE_ID="${DEVICE_ID:-${1:-}}"
PUBLIC_KEY="${PUBLIC_KEY:-${2:-}}"
PAIRED_JSON="${OPENCLAW_HOME:-$HOME/.openclaw}/devices/paired.json"

if [[ -z "$DEVICE_ID" || -z "$PUBLIC_KEY" ]]; then
  echo "Usage: DEVICE_ID=<id> PUBLIC_KEY=<key> $0" >&2
  echo "  or:  $0 <device-id> <public-key>" >&2
  exit 1
fi

if [[ ! -f "$PAIRED_JSON" ]]; then
  mkdir -p "$(dirname "$PAIRED_JSON")"
  echo '{}' > "$PAIRED_JSON"
fi

node --input-type=module <<EOF
import { randomBytes } from 'crypto'
import { readFileSync, writeFileSync } from 'fs'
const path = '${PAIRED_JSON}'
const data = JSON.parse(readFileSync(path, 'utf-8'))
const now = Date.now()
const token = randomBytes(32).toString('base64url')
data['${DEVICE_ID}'] = {
  deviceId: '${DEVICE_ID}',
  publicKey: '${PUBLIC_KEY}',
  clientId: 'gateway-client',
  clientMode: 'backend',
  roles: ['operator'],
  scopes: ['operator.read', 'operator.write', 'operator.admin'],
  approvedScopes: ['operator.read', 'operator.write', 'operator.admin'],
  tokens: {
    operator: {
      token,
      role: 'operator',
      scopes: ['operator.read', 'operator.write', 'operator.admin'],
      createdAtMs: now,
      rotatedAtMs: now,
    }
  },
  createdAtMs: now,
  approvedAtMs: now
}
writeFileSync(path, JSON.stringify(data, null, 2), 'utf-8')
console.log('Device registered:', '${DEVICE_ID}')
console.log('Gateway paired.json:', path)
EOF
