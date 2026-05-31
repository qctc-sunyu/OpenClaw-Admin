/**
 * TailScale 接入脚本模板渲染
 * 生成方式 B（curl | bash）和方式 C（下载文件）的 Shell 脚本
 * auth key 嵌入脚本文本，脚本执行后立即 unset（provisioning.md §4.3）
 */
import { decryptField } from '../hosts/crypto.js'
import pool from './db.js'

/**
 * 从 provision token 获取解密后的 auth key
 * @param {string} authKeyId - ts_auth_key.id (UUID)
 */
async function getDecryptedAuthKey(authKeyId) {
  if (!authKeyId) return null
  const { rows } = await pool.query(
    'SELECT raw_key_enc FROM ts_auth_key WHERE id = $1',
    [authKeyId]
  )
  if (!rows.length || !rows[0].raw_key_enc) return null
  return decryptField(rows[0].raw_key_enc)
}

/**
 * 渲染接入脚本（Linux + macOS 双分支）
 * @param {{token: string, hostnameHint: string, tags: string[], authKeyId: string, adminBaseUrl: string, osHint?: string}} opts
 * @returns {Promise<string>} Shell 脚本文本
 */
export async function renderScript(opts) {
  const { token, hostnameHint, tags, authKeyId, adminBaseUrl, osHint = 'auto' } = opts

  // Tailscale hostname 须为合法 DNS 标签（只含 a-z 0-9 -，不以 - 开头/结尾）
  const safeHostname = (hostnameHint || 'openclaw-host')
    .toLowerCase()
    .replace(/[^a-z0-9\-]/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 63) || 'openclaw-host'
  const authKey = await getDecryptedAuthKey(authKeyId)
  if (!authKey) throw new Error('Auth key 不可用，请重新生成接入脚本')

  const tokenShort = token.slice(0, 8)
  const tagsCsv = (tags || []).join(',')
  const callbackUrl = `${adminBaseUrl}/provision/${token}/callback`

  return `#!/bin/bash
# OpenClaw-Admin TailScale 接入脚本（自动生成）
# Token (short): ${tokenShort}
# Admin:         ${adminBaseUrl}
# Target host:   ${safeHostname}${safeHostname !== hostnameHint ? ` (原始: ${hostnameHint})` : ''}
# Tags:          ${tagsCsv || '(none)'}
#
# ⚠️  本脚本包含一次性 Auth Key，请勿转发，10 分钟内有效。
#
set -euo pipefail

TS_AUTHKEY='${authKey}'
TS_HOSTNAME='${safeHostname}'
TS_TAGS='${tagsCsv}'
TS_ENABLE_SSH='1'
ADMIN_CALLBACK='${callbackUrl}'

ensure_root() {
  if [ "$(id -u)" -ne 0 ]; then
    if command -v sudo >/dev/null 2>&1; then
      exec sudo -E bash "$0" "$@"
    fi
    echo "[error] please run as root"; exit 1
  fi
}

install_tailscale() {
  if command -v tailscale >/dev/null 2>&1; then
    echo "[info] tailscale already installed"
    return
  fi
  echo "[info] installing tailscale..."
  curl -fsSL https://tailscale.com/install.sh | sh
}

start_daemon() {
  command -v systemctl >/dev/null 2>&1 && systemctl enable --now tailscaled 2>/dev/null || true
}

join_tailnet() {
  local args=("--authkey=$TS_AUTHKEY" "--hostname=$TS_HOSTNAME")
  [ -n "$TS_TAGS" ]          && args+=("--advertise-tags=$TS_TAGS")
  [ "$TS_ENABLE_SSH" = "1" ] && args+=("--ssh")
  # 禁止 TailScale 修改 DNS、接受路由、管理 iptables
  # --accept-dns=false: 防止 TailScale 改写 /etc/resolv.conf
  # --netfilter-mode=off: 防止 TailScale 添加 iptables 规则拦截云厂商内网 DNS（如阿里云 100.100.2.136）
  args+=("--accept-dns=false" "--accept-routes=false" "--netfilter-mode=off")
  tailscale up "\${args[@]}"
  unset TS_AUTHKEY
}

callback_admin() {
  local ip
  ip=$(tailscale ip -4 2>/dev/null | head -n1 || echo "")
  curl -fsSL -m 10 -X POST "$ADMIN_CALLBACK" \\
    -H 'Content-Type: application/json' \\
    -d "{\\"status\\":\\"success\\",\\"hostname\\":\\"$(hostname)\\",\\"tailscaleIp\\":\\"$ip\\"}" \\
    || true
}

darwin_install() {
  [ -x "/Applications/Tailscale.app/Contents/MacOS/Tailscale" ] && return 0
  if command -v brew >/dev/null 2>&1; then
    brew install --cask tailscale
  else
    echo "[error] 请先安装：https://tailscale.com/download/mac"; exit 3
  fi
  open -a Tailscale
  echo "完成 System Extension 授权后，请重新执行本脚本。"
  exit 2
}

darwin_join() {
  /Applications/Tailscale.app/Contents/MacOS/Tailscale up \\
    --authkey="$TS_AUTHKEY" \\
    --hostname="$TS_HOSTNAME" \\
    \${TS_TAGS:+--advertise-tags="$TS_TAGS"} \\
    \${TS_ENABLE_SSH:+--ssh}
  unset TS_AUTHKEY
}

main() {
  if [ "$(uname -s)" = "Darwin" ]; then
    darwin_install && darwin_join && callback_admin
    echo "✓ 已加入 Tailnet"; exit 0
  fi
  ensure_root "$@"
  install_tailscale
  start_daemon
  join_tailnet
  callback_admin
  echo "✓ 已加入 Tailnet"
}

main "$@"
`
}

/** 返回方式 C 的下载文件名 */
export function getDownloadFilename(token) {
  return `openclaw-tailscale-install-${token.slice(0, 8)}.sh`
}
