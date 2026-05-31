/**
 * 远端执行的部署 wrapper 脚本模板
 * 生成在目标主机上运行的 bash 脚本，负责下载、安装、配置 OpenClaw
 *
 * @param {string} envBlock - 环境变量声明块（export KEY=VALUE 行）
 * @param {string} onboardFlags - openclaw onboard 命令的 CLI 参数
 * @param {string|null} preloadedInstallScript - Admin 后端预先下载的 install.sh 内容；
 *   不为 null 时通过 base64 内嵌到脚本中，远程服务器无需访问 openclaw.ai
 * @returns {string} 完整的 bash 脚本内容
 */
export function buildInstallScript(envBlock, onboardFlags, preloadedInstallScript = null) {
  // 若后端已预下载脚本，将其 base64 编码后内嵌，远端通过 heredoc 解码写文件
  // 否则回退到在远程服务器上用 curl 下载（要求远程能访问 openclaw.ai）
  let downloadSection
  if (preloadedInstallScript) {
    const b64 = Buffer.from(preloadedInstallScript, 'utf8').toString('base64')
    const b64Lines = b64.match(/.{1,76}/g).join('\n')
    downloadSection = `echo "::meta::install-script-source::backend-preloaded"
echo "::meta::install-script-size::${preloadedInstallScript.length}"
base64 -d << 'OC_INSTALL_B64' > "$TMP_SCRIPT"
${b64Lines}
OC_INSTALL_B64`
  } else {
    downloadSection = `echo "::meta::install-script-source::remote-curl"
curl -fsSL --proto '=https' --tlsv1.2 --retry 3 --retry-delay 2 \\
  https://openclaw.ai/install.sh -o "$TMP_SCRIPT" || { echo "::error::download-failed"; exit 20; }`
  }

  return `#!/bin/bash
set -euo pipefail

${envBlock}

echo "::meta::wrapper-pid::$$"
echo "::meta::node-version::$(node --version 2>/dev/null || echo unknown)"

echo "::stage::preflight"
command -v curl >/dev/null 2>&1 || { echo "::error::curl-missing"; exit 10; }
command -v bash >/dev/null 2>&1 || { echo "::error::bash-missing"; exit 11; }
ARCH=$(uname -m 2>/dev/null || echo unknown)
echo "::meta::arch::$ARCH"

if ! command -v sudo >/dev/null 2>&1; then
  echo "::meta::sudo::unavailable"
elif sudo -n true 2>/dev/null; then
  echo "::meta::sudo::nopasswd"
else
  echo "::meta::sudo::requires-password"
fi

if command -v openclaw >/dev/null 2>&1; then
  PRE_VER=$(openclaw --version 2>/dev/null | head -n1 || echo '')
  echo "::meta::pre-existing-version::$PRE_VER"
fi

echo "::stage::network-probe"
# 探测所有可能用到的外部地址，结果存入变量供后续阶段决策
_net_check() { curl --connect-timeout 5 -sf "$1" -o /dev/null 2>/dev/null && echo 1 || echo 0; }
_NET_NODESOURCE=$(_net_check https://deb.nodesource.com)
_NET_NPMMIRROR=$(_net_check https://registry.npmmirror.com)
_NET_NPMREG=$(_net_check https://registry.npmjs.org)
_NET_NODEJSORG=$(_net_check https://nodejs.org)
echo "::meta::net-probe::nodesource=$_NET_NODESOURCE npmmirror=$_NET_NPMMIRROR npmreg=$_NET_NPMREG nodejsorg=$_NET_NODEJSORG"

echo "::stage::apt-fix"
if command -v apt-get >/dev/null 2>&1; then
  _SUDO=""
  [ "$(id -u)" != "0" ] && sudo -n true 2>/dev/null && _SUDO="sudo"
  if [ "$(id -u)" = "0" ] || [ -n "$_SUDO" ]; then
    # 替换阿里云内网镜像为公网镜像
    if [ -f /etc/apt/sources.list ] && grep -q 'mirrors.cloud.aliyuncs.com' /etc/apt/sources.list 2>/dev/null; then
      $_SUDO cp /etc/apt/sources.list /etc/apt/sources.list.oc-bak
      $_SUDO sed -i 's|http://mirrors.cloud.aliyuncs.com/ubuntu|https://mirrors.aliyun.com/ubuntu/|g' /etc/apt/sources.list
      echo "::meta::apt-mirror-fix::aliyun-cloud->aliyun-public"
    fi
    # NodeSource 不可达时禁用其 apt 源条目，防止 apt-get 安装时长时间超时
    if [ "$_NET_NODESOURCE" = "0" ]; then
      for _f in /etc/apt/sources.list /etc/apt/sources.list.d/*.list; do
        [ -f "$_f" ] && grep -q 'nodesource\.com' "$_f" 2>/dev/null && \
          $_SUDO sed -i 's|^deb.*nodesource\.com|# &|' "$_f" && \
          echo "::meta::apt-nodesource-disabled::$_f" || true
      done
    fi
    # 修完源后立即刷新包列表（供 node-setup 回退安装及 install.sh 自身依赖安装使用）
    $_SUDO apt-get update 2>&1 | tail -5 || true
  fi
fi

echo "::stage::node-setup"
# 确保 Node.js >= 22 可用，安装策略根据 network-probe 结果选择
_NODE_OK=0
_NODE_MIN=22
_NODE_INST_VER="22.14.0"
case "$ARCH" in
  x86_64)        _NODE_ARCH="x64"    ;;
  aarch64|arm64) _NODE_ARCH="arm64"  ;;
  armv7l)        _NODE_ARCH="armv7l" ;;
  *)             _NODE_ARCH="x64"    ;;
esac
_node_maj() { node -e 'process.stdout.write(process.versions.node.split(".")[0])' 2>/dev/null || echo 0; }

if command -v node >/dev/null 2>&1 && [ "$(_node_maj)" -ge "$_NODE_MIN" ] 2>/dev/null; then
  _NODE_OK=1
  echo "::meta::node-precheck::$(node --version)"
fi

if [ "$_NODE_OK" = "0" ]; then
  echo "::meta::node-precheck::not-found-or-old"
  _SUDO=""
  [ "$(id -u)" != "0" ] && sudo -n true 2>/dev/null && _SUDO="sudo"

  if [ "$_NET_NPMMIRROR" = "1" ]; then
    # 优先：淘宝镜像二进制包（中国大陆最可靠，无需访问 NodeSource/nodejs.org）
    echo "::meta::node-install-method::npmmirror-binary"
    _NODE_URL="https://registry.npmmirror.com/-/binary/node/v$_NODE_INST_VER/node-v$_NODE_INST_VER-linux-$_NODE_ARCH.tar.gz"
    mkdir -p /tmp/oc-node
    (curl -fsSL --retry 2 "$_NODE_URL" | tar -xz -C /tmp/oc-node/ && \
      $_SUDO cp -rn /tmp/oc-node/node-v$_NODE_INST_VER-linux-$_NODE_ARCH/. /usr/local/ && \
      hash -r) 2>&1 | tail -5 || true

  elif [ "$_NET_NODESOURCE" = "1" ] && command -v apt-get >/dev/null 2>&1; then
    # NodeSource 可达：使用官方安装脚本（此分支仅在淘宝镜像不可用时触发）
    echo "::meta::node-install-method::nodesource"
    (curl -fsSL https://deb.nodesource.com/setup_22.x | $_SUDO bash - && \
      $_SUDO apt-get install -y nodejs) 2>&1 | tail -5 || true

  elif [ "$_NET_NODEJSORG" = "1" ]; then
    # nodejs.org 直接下载二进制
    echo "::meta::node-install-method::nodejs-org-binary"
    _NODE_URL="https://nodejs.org/dist/v$_NODE_INST_VER/node-v$_NODE_INST_VER-linux-$_NODE_ARCH.tar.gz"
    mkdir -p /tmp/oc-node
    (curl -fsSL --retry 2 "$_NODE_URL" | tar -xz -C /tmp/oc-node/ && \
      $_SUDO cp -rn /tmp/oc-node/node-v$_NODE_INST_VER-linux-$_NODE_ARCH/. /usr/local/ && \
      hash -r) 2>&1 | tail -5 || true

  else
    # 兜底：系统包管理器（版本可能低于 22，后续可能失败）
    echo "::meta::node-install-method::system-pkg-fallback"
    if command -v apt-get >/dev/null 2>&1; then
      $_SUDO apt-get install -y nodejs npm 2>&1 | tail -3 || true
    elif command -v dnf >/dev/null 2>&1; then
      $_SUDO dnf install -y nodejs npm 2>&1 | tail -3 || true
    elif command -v yum >/dev/null 2>&1; then
      $_SUDO yum install -y nodejs npm 2>&1 | tail -3 || true
    fi
  fi

  export PATH="$PATH:/usr/local/bin"
  hash -r 2>/dev/null || true
  if command -v node >/dev/null 2>&1 && [ "$(_node_maj)" -ge "$_NODE_MIN" ] 2>/dev/null; then
    _NODE_OK=1
  fi
  [ "$_NODE_OK" = "1" ] && echo "::meta::node-setup::$(node --version)" || echo "::meta::node-setup::warn-still-missing"
fi

# npm 镜像：npmjs.org 不可达且淘宝镜像可达时自动切换
if [ "$_NET_NPMREG" = "0" ] && [ "$_NET_NPMMIRROR" = "1" ]; then
  export NPM_CONFIG_REGISTRY="https://registry.npmmirror.com"
  echo "::meta::npm-registry::npmmirror"
fi

echo "::stage::download"
mkdir -p /tmp/openclaw-install
TMP_SCRIPT=/tmp/openclaw-install/install.sh
${downloadSection}
test -s "$TMP_SCRIPT" || { echo "::error::empty-script"; exit 21; }
head -n1 "$TMP_SCRIPT" | grep -q '^#!/' || { echo "::error::invalid-script-header"; exit 22; }
chmod +x "$TMP_SCRIPT"
echo "::meta::script-size::$(wc -c < "$TMP_SCRIPT")"

echo "::stage::install"
export SHARP_IGNORE_GLOBAL_LIBVIPS=1
export OPENCLAW_NO_PROMPT=1
export OPENCLAW_NO_ONBOARD=1
export OPENCLAW_INSTALL_METHOD="$OC_INSTALL_METHOD"
export OPENCLAW_VERSION="$OC_VERSION"
bash "$TMP_SCRIPT" 2>&1

if ! command -v openclaw >/dev/null 2>&1; then
  for p in "$HOME/.npm-global/bin" "$HOME/.local/bin" "$(npm prefix -g 2>/dev/null)/bin"; do
    [ -x "$p/openclaw" ] && export PATH="$p:$PATH" && break
  done
fi
command -v openclaw >/dev/null 2>&1 || { echo "::error::openclaw-not-in-path"; exit 30; }
INSTALLED_VER=$(openclaw --version 2>/dev/null | head -n1 || echo '')
echo "::meta::installed-version::$INSTALLED_VER"

echo "::stage::configure"
# 确保 systemd --user 环境变量存在（SSH 非交互 shell 中可能缺失）
export XDG_RUNTIME_DIR="\${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
mkdir -p "$XDG_RUNTIME_DIR" 2>/dev/null && chmod 700 "$XDG_RUNTIME_DIR" 2>/dev/null || true

# 预写 controlUi 配置到 openclaw.json，使 onboard 内置健康检查能通过
# non-interactive 路径不会自动写这两个字段，onboard 会以此为 baseConfig 合并
_OC_HOME="\${OPENCLAW_HOME:-$HOME/.openclaw}"
mkdir -p "$_OC_HOME"
_OC_CONFIG="$_OC_HOME/openclaw.json"
if [ -f "$_OC_CONFIG" ]; then
  # 已有配置：用 node 合并，保留已有字段
  OC_CONFIG="$_OC_CONFIG" node --input-type=module << 'PREWRITE_EOF' 2>/dev/null || true
import { readFileSync, writeFileSync } from 'fs'
const p = process.env.OC_CONFIG
const cfg = JSON.parse(readFileSync(p, 'utf8'))
cfg.gateway = cfg.gateway || {}
cfg.gateway.controlUi = cfg.gateway.controlUi || {}
cfg.gateway.controlUi.allowInsecureAuth = true
cfg.gateway.controlUi.dangerouslyDisableDeviceAuth = true
if (!cfg.gateway.controlUi.allowedOrigins) cfg.gateway.controlUi.allowedOrigins = ['*']
writeFileSync(p, JSON.stringify(cfg, null, 2), 'utf8')
PREWRITE_EOF
else
  # 全新安装：写最小 controlUi 配置，onboard 会追加其余字段
  printf '{\n  "gateway": {\n    "controlUi": {\n      "allowInsecureAuth": true,\n      "dangerouslyDisableDeviceAuth": true,\n      "allowedOrigins": ["*"]\n    }\n  }\n}\n' > "$_OC_CONFIG"
fi

# onboard 内置健康检查会用 ws:// 连接 gateway；当 bind=tailnet 时 IP 为非 loopback，
# 需设置此变量才能允许明文连接，否则安全检查会直接拒绝导致 onboard 报 gateway-health 失败
export OPENCLAW_ALLOW_INSECURE_PRIVATE_WS=1
openclaw onboard --non-interactive --mode local --flow quickstart \\
  ${onboardFlags} 2>&1 | tee /tmp/openclaw-install/onboard-output.txt
grep -o '^{.*}$' /tmp/openclaw-install/onboard-output.txt | tail -1 > /tmp/openclaw-install/onboard-summary.json 2>/dev/null || true

# non-interactive onboard 不会自动写 controlUi 安全字段，手动补全：
# allowInsecureAuth: admin 后端通过 ws:// 连接 loopback gateway 需要允许非 TLS 鉴权
# dangerouslyDisableDeviceAuth: admin 后端以设备签名连接，此字段允许在设备未注册时回退
openclaw config set gateway.controlUi.allowInsecureAuth true 2>&1 || true
openclaw config set gateway.controlUi.dangerouslyDisableDeviceAuth true 2>&1 || true

echo "::stage::register"
# 将 admin 后端设备注册到 gateway 的 paired.json，使其能以 Ed25519 设备签名连接
if [ -n "$OC_ADMIN_DEVICE_ID" ] && [ -n "$OC_ADMIN_DEVICE_PUBLIC_KEY" ]; then
  OPENCLAW_HOME="\${OPENCLAW_HOME:-$HOME/.openclaw}"
  PAIRED_JSON="$OPENCLAW_HOME/devices/paired.json"
  mkdir -p "$(dirname "$PAIRED_JSON")"
  [ -f "$PAIRED_JSON" ] || echo '{}' > "$PAIRED_JSON"
  if PAIRED_JSON="$PAIRED_JSON" node --input-type=module <<'REGISTER_EOF' 2>&1
import { randomBytes } from 'crypto'
import { readFileSync, writeFileSync } from 'fs'
const path = process.env.PAIRED_JSON
const deviceId = process.env.OC_ADMIN_DEVICE_ID
const publicKey = process.env.OC_ADMIN_DEVICE_PUBLIC_KEY
const data = JSON.parse(readFileSync(path, 'utf-8'))
const now = Date.now()
const token = randomBytes(32).toString('base64url')
data[deviceId] = {
  deviceId,
  publicKey,
  clientId: 'openclaw-admin',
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
  approvedAtMs: now,
}
writeFileSync(path, JSON.stringify(data, null, 2), 'utf-8')
console.log('admin device registered:', deviceId)
REGISTER_EOF
  then
    echo "::meta::device-register::ok"
    # 重启 gateway 服务使 paired.json 变更生效
    if systemctl --user is-active openclaw-gateway >/dev/null 2>&1; then
      systemctl --user restart openclaw-gateway 2>&1 || true
      echo "::meta::device-register::gateway-restarted"
    elif systemctl is-active openclaw-gateway >/dev/null 2>&1; then
      systemctl restart openclaw-gateway 2>&1 || true
      echo "::meta::device-register::gateway-restarted-system"
    fi
    sleep 3
  else
    echo "::meta::device-register::failed"
  fi
else
  echo "::meta::device-register::skipped"
fi

echo "::stage::verify"
# 等待 gateway WebSocket 端口就绪（最多 60 秒，每 3 秒探一次）
_GATEWAY_READY=0
_WAIT_SECS=0
while [ "$_WAIT_SECS" -lt 60 ]; do
  if openclaw health --json --timeout 3000 2>/dev/null; then
    _GATEWAY_READY=1
    break
  fi
  sleep 3
  _WAIT_SECS=$((_WAIT_SECS + 3))
done
if [ "$_GATEWAY_READY" = "1" ]; then
  echo "::meta::gateway-ready-secs::$_WAIT_SECS"
else
  echo "::meta::gateway-ready-secs::timeout"
fi
openclaw gateway status --require-rpc --timeout 15000 --json 2>&1 || true
openclaw health --json --timeout 10000 2>&1 || true
cat /tmp/openclaw-install/onboard-summary.json 2>/dev/null || true
FINAL_VER=$(openclaw --version 2>/dev/null | head -n1 || echo '')
echo "::meta::final-version::$FINAL_VER"
TS_IP=$(tailscale ip -4 2>/dev/null | head -n1 || echo '')
echo "::meta::tailscale-ip::$TS_IP"

echo "::stage::done"
`
}
