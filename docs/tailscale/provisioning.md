# TailScale 模块 — 主机接入流程设计

本文档描述**三种主机接入方式**（A/B/C）的详细时序、脚本模板、关键实现细节与异常处理。

---

## 1. 三种方式总览

| 方式 | 代号 | 场景 | 交付途径 | 脚本存放 |
|------|------|------|---------|---------|
| A | `ssh` | 有公网 IP、可 SSH 连接的主机 | admin 通过 SSH 通道远程执行 | admin 后端内存生成，不落远端磁盘 |
| B | `script-public` | admin 已有公网域名，目标机可 `curl` admin | 目标机一行 `curl \| bash` | admin 生成可公网访问的 `install.sh` 端点 |
| C | `script-download` | admin 仅内网 或 目标机无 curl 或 需审阅脚本 | 浏览器下载 `.sh` 文件 → 人工传输到目标机 | admin 生成带签名的 `.sh` 文件供用户手动下载 |

三种方式**共用同一个** `ts_provision_token` 凭证机制，仅 `delivery_method` 字段区分。

---

## 2. 共用凭证机制

### 2.1 Token 生成

```
token      = crypto.randomBytes(32).toString('hex')   // 64 hex chars
expires_at = NOW() + 10 minutes                       // 默认 TTL，可配
```

### 2.2 Auth Key 策略

每次生成 token 时同步创建一次性 Tailscale Auth Key：

| 属性 | 值 | 原因 |
|------|----|------|
| `reusable` | false | 防止重复使用 |
| `ephemeral` | false | 真实设备非临时 |
| `preauthorized` | true | 避免手动批准步骤 |
| `expirySeconds` | 600 | 与 token TTL 一致 |
| `tags` | 用户输入 tags | ACL 控制 |

创建的 Auth Key 明文立即加密存入 `ts_auth_key.raw_key_enc`，用完即撤：
- 方式 A 成功后 admin 主动 `DELETE /tailnet/{t}/keys/{id}`
- 方式 B / C 因是 preauthorized + single-use，设备加入后 TS 侧 key 自动失效；admin 还会主动 delete 以双保险

### 2.3 状态机回顾

```
  pending  ─┬─ 方式 B curl install.sh 命中  ─► delivered
            ├─ 方式 C 首次下载             ─► delivered
            ├─ 方式 A SSH 安装完成         ─► used
            │
            └─ 超时 ──► expired
  delivered ── 设备加入（poller 匹配） ─► used
            └─ 超时 ──► expired
```

### 2.4 设备匹配（poller 逻辑）

`server/tailscale/poller.js` 每 15 秒执行：

```
1. 查询所有 status in ('pending','delivered') 且未过期的 tokens
2. 对每个 token:
   a. 调 Tailscale GET /tailnet/{t}/devices 列出最近 10 分钟新增设备
   b. 逐个匹配：
      - 必须用 token 绑定的 auth_key_id 关联的 key id 加入（Tailscale API 的 device 返回字段含 keyId）
      - 必须 hostname 等于 token.hostname_hint（严格匹配）
   c. 匹配成功：
      - INSERT INTO hosts (name, hostname, tailscale_device_id, tailscale_ip, ...,
                           provisioned_via='provision-script-public' 或 '-download')
      - UPDATE ts_provision_token SET status='used', host_id=?, ts_device_id=?, used_at=NOW()
      - 调 DELETE /tailnet/{t}/keys/{id} 主动撤销 auth key
      - 通过 sse-bus 发 device-joined 事件（前端 ProvisionWaitingCard 监听）
3. 过期：
      UPDATE ts_provision_token SET status='expired' WHERE status IN ('pending','delivered')
        AND expires_at < NOW()
```

**严格匹配说明**（决策 D7）：
- 同时校验 `keyId` 与 `hostname_hint`，防止"Bob 手动跑脚本时正好有 Alice 的新设备接入"的误绑
- 如果 `keyId` 能确认但 `hostname` 不符，记录告警但**不**自动绑定；UI 展示在 Provision 详情中让用户手动确认

---

## 3. 方式 A — SSH 自动接入

### 3.1 时序图（文字）

```
用户
  │ 1. 在 HostFormDrawer 填 IP + SSH 凭证
  │ 2. 勾选"自动加入 Tailnet"、选 tags、选 sudo 策略
  │ 3. 点击"保存并安装"
  ▼
前端
  │ 4. POST /api/hosts  创建主机记录
  │ 5. POST /api/tailscale/provision/ssh {hostId, tags, sudoStrategy, sudoPassword?}
  │ 6. 获得 streamUrl，打开 EventSource
  ▼
后端 provision.js
  │ 7. 创建 ts_provision_token(delivery_method='ssh')
  │ 8. 创建 ts_auth_key(purpose='provision-ssh'), 绑定 token
  │ 9. 建立 SSH 连接（ssh2）→ SSE emit {phase:'connecting'}
  │10. 探测 OS：cat /etc/os-release（Linux）或 uname -s（macOS/其他）
  │    - Linux → 继续
  │    - Darwin → 走 macOS 分支（§5）
  │    - 其他   → SSE emit error 'unsupported-os', END
  │11. SSE emit {phase:'installing'}
  │12. 远程执行（根据 sudo 策略分支，见 §3.2）
  │13. 读取 tailscale ip -4 → 拿到 100.x.x.x
  │14. 调 TS API 确认 device 已加入，拿 device_id
  │15. UPDATE hosts SET tailscale_device_id=?, tailscale_ip=?, ...
  │    UPDATE ts_provision_token SET status='used'
  │    DELETE auth key
  │16. SSE emit {phase:'done', deviceId, ip}
  ▼
前端 ProvisionSshDrawer
  │17. 实时渲染 log 行；phase=done 时展示成功 Result
  │18. 关闭抽屉 → refresh 主机列表
```

### 3.2 Sudo 策略（决策 D2 = abc 三种都支持）

**策略 a — root 用户**：
- SSH 用户就是 root
- 命令直接执行，无 sudo 前缀

**策略 b — NOPASSWD sudo**：
- 用户在目标机已配置过 `%wheel ALL=(ALL) NOPASSWD: ALL`
- 命令加 `sudo` 前缀，不需要交互

**策略 c — 运行时输入 sudo 密码**：
- 前端字段 `sudoPassword` 只在本次请求存在，不写 DB、不写日志
- 后端执行命令用 `sudo -S` 通过 stdin 传密码：
  ```
  echo "$SUDO_PASSWORD" | sudo -S -p '' <command>
  ```
- 整个执行过程中，密码仅存在于后端 Node 进程内存（变量），请求结束立即 GC
- 失败时不回显密码错误（仅返回"sudo 鉴权失败"）

### 3.3 Auth Key 传输防泄漏

**错误做法**（会被 shell history 和 ps 看到）：

```bash
sudo tailscale up --authkey=tskey-auth-xxxxxxx --ssh
```

**正确做法**（env + HEREDOC + `-` 作为 authkey 让 stdin 读取）：

```bash
cat <<'EOF' | ssh user@host bash
set -euo pipefail
# 从远端 stdin 读入 authkey（一行）
read -r TS_AUTHKEY
export TS_AUTHKEY
sudo -E tailscale up --authkey="$TS_AUTHKEY" --ssh --hostname="$TS_HOSTNAME" --advertise-tags="$TS_TAGS"
unset TS_AUTHKEY
EOF
```

实际后端用 ssh2 执行时，打开 `exec channel`，先 `channel.write(authkey + '\n')` 再传后续命令。

### 3.4 安装脚本（Linux，方式 A 远程执行）

```bash
#!/bin/bash
set -euo pipefail

# 外部注入：TS_AUTHKEY, TS_HOSTNAME, TS_TAGS, TS_ENABLE_SSH(0/1)

# 1. 探测是否已安装
if command -v tailscale >/dev/null 2>&1; then
  echo "[info] tailscale already installed: $(tailscale version | head -n1)"
else
  echo "[info] installing tailscale..."
  curl -fsSL https://tailscale.com/install.sh | sh
fi

# 2. 启动服务（systemd）
if command -v systemctl >/dev/null 2>&1; then
  systemctl enable --now tailscaled
fi

# 3. 加入 tailnet
TS_UP_ARGS=(
  "--authkey=$TS_AUTHKEY"
  "--hostname=$TS_HOSTNAME"
)
[[ -n "${TS_TAGS:-}" ]]    && TS_UP_ARGS+=("--advertise-tags=$TS_TAGS")
[[ "${TS_ENABLE_SSH:-1}" = "1" ]] && TS_UP_ARGS+=("--ssh")

tailscale up "${TS_UP_ARGS[@]}"

# 4. 输出 IP（后端从 stdout 解析）
TS_IP=$(tailscale ip -4 | head -n1)
echo "[done] tailscale_ip=$TS_IP"
```

### 3.5 异常处理

| 异常 | 处理 |
|------|------|
| SSH 连接超时 | SSE emit error 'ssh-timeout'，token status 置为 failed |
| OS 不支持 | SSE emit error 'unsupported-os'，不创建 auth key |
| `curl` / `systemctl` 不存在 | 尝试 `service tailscaled start`，失败则 error |
| `tailscale up` 返回非零 | 尝试读 `tailscale status --json` 分析；常见如 `--ssh` 需更新 tailscale 版本时建议用户升级 |
| 获取 IP 失败（`tailscale ip` 返回空） | 最多重试 3 次（间隔 2s）；仍失败则 error |

---

## 4. 方式 B / C — 脚本手动接入

### 4.1 生成流程

```
用户
  │ 1. HostsPage 下拉选"通过脚本接入"或"下载接入脚本"
  │ 2. 弹出 ProvisionScriptModal 表单：
  │    - hostname 提示（必填）
  │    - tags（多选 chip）
  │    - OS（方式 C 才展示：Linux / macOS / auto）
  │    - 有效期（默认 10 min）
  │ 3. 点击"生成"
  ▼
前端
  │ 4. POST /api/tailscale/provision/script {hostnameHint, tags, osHint, deliveryMethod, expiresIn}
  │    deliveryMethod ∈ {'script-public','script-download'}
  ▼
后端
  │ 5. 创建 auth key + token（同 §2）
  │ 6. 渲染脚本文本（见 §4.3 / §4.4 / §5）
  │ 7. 方式 B：返回 installCommand + scriptPreview + qrCodeDataUrl
  │    方式 C：返回 downloadUrl + scriptPreview + downloadFilename
  ▼
前端弹窗
  │ 8. 方式 B：展示 curl 命令、QR 码、倒计时、SSE 等待区
  │    方式 C：展示下载按钮、OS 选择（再次确认）、脚本预览、SSE 等待区
```

### 4.2 公开端点差异

**方式 B — `GET /provision/:token/install.sh`**：
- `Content-Type: text/x-shellscript`
- 首次访问：token 状态 `pending → delivered`，发 SSE `delivered` 事件
- 重复访问（delivered 状态）：仍返回脚本，但不重复计 delivery
- 过期 / used / revoked：返回 `410 Gone` + 人类可读错误消息

**方式 C — `GET /provision/:token/download`**：
- `Content-Type: application/x-sh`
- `Content-Disposition: attachment; filename="openclaw-tailscale-install-<token[:8]>.sh"`
- 首次下载：`pending → delivered`
- 允许重复下载（便于用户重传）；超过 10 次记审计告警
- 过期 / used / revoked：返回 `410 Gone`

### 4.3 Linux 脚本模板（方式 B / C 共用）

```bash
#!/bin/bash
# OpenClaw-Admin TailScale 接入脚本（自动生成）
# Token (short):     {TOKEN_SHORT}
# Admin endpoint:    {ADMIN_BASE_URL}
# Generated at:      {TIMESTAMP}
# Expires at:        {EXPIRES_AT}
# Target hostname:   {HOSTNAME_HINT}
# Tags:              {TAGS}
#
# 提示：脚本包含一次性 Auth Key，请勿转发。脚本 10 分钟内有效。
#
set -euo pipefail

TS_AUTHKEY='{TS_AUTHKEY}'              # 一次性 key；脚本执行成功后立即作废
TS_HOSTNAME='{HOSTNAME_HINT}'
TS_TAGS='{TAGS_CSV}'                   # 例如 'tag:server,tag:openclaw-admin'
TS_ENABLE_SSH='{ENABLE_SSH}'           # '1' 或 '0'
ADMIN_CALLBACK='{ADMIN_BASE_URL}/provision/{TOKEN}/callback'

ensure_root() {
  if [ "$(id -u)" -ne 0 ]; then
    if command -v sudo >/dev/null 2>&1; then
      echo "[info] re-exec with sudo"
      exec sudo -E bash "$0" "$@"
    fi
    echo "[error] please run as root"; exit 1
  fi
}

detect_os() {
  if [ -f /etc/os-release ]; then
    . /etc/os-release
    echo "${ID_LIKE:-$ID}"
  else
    uname -s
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
  if command -v systemctl >/dev/null 2>&1; then
    systemctl enable --now tailscaled
  fi
}

join_tailnet() {
  local args=(
    "--authkey=$TS_AUTHKEY"
    "--hostname=$TS_HOSTNAME"
  )
  [ -n "$TS_TAGS" ]       && args+=("--advertise-tags=$TS_TAGS")
  [ "$TS_ENABLE_SSH" = "1" ] && args+=("--ssh")
  tailscale up "${args[@]}"
  unset TS_AUTHKEY
}

callback_admin() {
  local ip
  ip=$(tailscale ip -4 | head -n1 || echo "")
  curl -fsSL -m 10 -X POST "$ADMIN_CALLBACK" \
    -H 'Content-Type: application/json' \
    -d "{\"status\":\"success\",\"hostname\":\"$(hostname)\",\"tailscaleIp\":\"$ip\"}" \
    || true
}

main() {
  ensure_root "$@"
  detect_os
  install_tailscale
  start_daemon
  join_tailnet
  callback_admin
  echo "✓ 已加入 Tailnet"
}

main "$@"
```

### 4.4 文件名（方式 C）

`openclaw-tailscale-install-{token[:8]}.sh`（8 位短 token，便于用户区分多次生成）

---

## 5. macOS 接入细节（决策 D8）

macOS 的 Tailscale 客户端与 Linux 存在本质差异：

- **没有官方 `install.sh`**，需要用户自行从官网或 Mac App Store / Homebrew 安装
- 客户端是 GUI 应用 `/Applications/Tailscale.app`
- 首次启动必须触发 **System Extension** 授权（只能 GUI 交互完成）
- 之后才能用 CLI：`/Applications/Tailscale.app/Contents/MacOS/Tailscale`

本项目对 macOS 采用**半自动**策略：

### 5.1 方式 A（macOS 目标机，SSH 可达）

- 前提：**用户已手动预装 Tailscale.app 并至少启动过一次**（完成 System Extension 授权）
- 脚本检测：
  ```bash
  if [ ! -x "/Applications/Tailscale.app/Contents/MacOS/Tailscale" ]; then
    echo "[error] Tailscale.app not installed. Please install from https://tailscale.com/download/mac" >&2
    exit 3
  fi
  ```
- 执行加入：
  ```bash
  /Applications/Tailscale.app/Contents/MacOS/Tailscale up \
    --authkey="$TS_AUTHKEY" \
    --hostname="$TS_HOSTNAME" \
    --advertise-tags="$TS_TAGS" \
    --ssh
  ```
- 前端在 HostFormDrawer 里检测到目标机 OS=Darwin 时，展示黄色提示卡：
  "macOS 需先手动安装 Tailscale.app 并启动一次，然后本工具才能完成加入"

### 5.2 方式 B / C（macOS 目标机）

- 脚本开头检测 `uname` → `Darwin` 走 macOS 分支
- 若 Tailscale.app 未装：
  - 引导用户下载：`open https://tailscale.com/download/mac`
  - 或自动用 Homebrew：
    ```bash
    if command -v brew >/dev/null 2>&1; then
      brew install --cask tailscale
      echo "请启动一次 /Applications/Tailscale.app 以授权 System Extension，然后重新运行本脚本"
      exit 2
    fi
    ```
- 安装后启动一次（触发授权）：`open -a Tailscale`
- 等待用户完成授权后（脚本提示），再次运行脚本完成 `tailscale up`

### 5.3 macOS 脚本模板片段

```bash
darwin_install() {
  if [ -x "/Applications/Tailscale.app/Contents/MacOS/Tailscale" ]; then
    return 0
  fi
  if command -v brew >/dev/null 2>&1; then
    brew install --cask tailscale
  else
    echo "[error] 请先手动安装：https://tailscale.com/download/mac"
    exit 3
  fi
  echo "[info] 首次运行 Tailscale 以授权 System Extension..."
  open -a Tailscale
  echo "完成授权后，请重新执行本脚本。"
  exit 2
}

darwin_join() {
  /Applications/Tailscale.app/Contents/MacOS/Tailscale up \
    --authkey="$TS_AUTHKEY" \
    --hostname="$TS_HOSTNAME" \
    ${TS_TAGS:+--advertise-tags="$TS_TAGS"} \
    ${TS_ENABLE_SSH:+--ssh}
}

if [ "$(uname -s)" = "Darwin" ]; then
  darwin_install
  darwin_join
  callback_admin
  exit 0
fi
```

---

## 6. 安全检查清单

在实现 provisioning 时必须遵守：

- [ ] `token` 使用 `crypto.randomBytes(32)` 生成
- [ ] auth key 明文**不**写入日志、不写入 admin 文件系统
- [ ] 脚本模板中的 auth key 只出现在文本块中，渲染时从内存读取
- [ ] 方式 A：ssh2 执行命令时，auth key 通过 env / stdin 传递，不拼接到命令行
- [ ] 公开端点命中后立即推进状态；超时 / 失败 / 撤销 后返回 410
- [ ] 限流：`/provision/*` 按 IP + token 双维度限流（api.md §11）
- [ ] 失败流程不泄漏原因细节（例如不回显 sudo 密码错误；只说"sudo 鉴权失败"）
- [ ] 审计日志 `ts_audit_log` 记录：token 创建、下载、回调、绑定、撤销
- [ ] 所有明文 key 展示仅限创建后一次；`raw_key_enc` 展示后立即 NULL
- [ ] 生产部署的 admin 必须启用 HTTPS（HTTP 下公开端点禁用，启动时报错）

---

## 7. 典型场景演练

### 场景 1：开发者内网一台 Debian VM（方式 C）

1. admin 在内网开发服运行；暂无公网域名
2. 用户选"下载接入脚本"，填 hostname=`dev-vm-01`、tags=`tag:server`、OS=`Linux`
3. 浏览器下载 `openclaw-tailscale-install-2f9daabb.sh`
4. 用 `scp` 或剪贴板把脚本传到 VM，`chmod +x` 后 `sudo ./openclaw-...sh`
5. 脚本安装 tailscale → `tailscale up --authkey=... --ssh --hostname=dev-vm-01 --advertise-tags=tag:server`
6. poller 30s 内检测到新设备（keyId 匹配 + hostname 匹配）→ 自动建主机记录
7. 前端 ProvisionWaitingCard 收到 `device-joined` 事件 → 弹 Toast → 跳详情页

### 场景 2：家庭 NAS（方式 B，已上公网）

1. admin 已部署到 `https://admin.example.com`
2. 用户在电脑上点"通过脚本接入"，填 hostname=`home-nas`
3. 前端弹窗给出一行 `curl -fsSL https://admin.example.com/provision/2f9d.../install.sh | sudo bash`
4. 把命令用微信传到手机，再 SSH 到 NAS 粘贴执行
5. 脚本成功运行后自动通过 TailScale 加入
6. 同场景 1 的自动入库流程

### 场景 3：云厂商一台 Ubuntu 公网 VM（方式 A）

1. 用户在 HostsPage → 新增主机（SSH 接入）
2. 填公网 IP + SSH 密码 + 勾"自动加入 Tailnet"、tags=`tag:server`、sudo=`输入密码`
3. admin 通过 SSH 执行安装脚本，SSE 回传日志：
   ```
   [connecting] 10.0.0.5:22
   [detect-os] Ubuntu 22.04
   [installing] tailscale ...
   [joining] tailnet ...
   [ok] tailscale_ip=100.64.1.12
   ```
4. 完成后抽屉自动关闭，主机列表立即显示 `TS 在线 100.64.1.12`
5. 用户可选择切换连接偏好为 TailScale IP

### 场景 4：macOS 开发者笔记本（方式 C + macOS）

1. 用户选"下载接入脚本"，填 hostname=`macbook-pro`、OS=`macOS`
2. 下载 `openclaw-tailscale-install-xxxxxxxx.sh`
3. 用户双击或 `bash openclaw-...sh`
4. 首次脚本检测到 Tailscale.app 未装 → 自动 `brew install --cask tailscale`，提示启动一次 App 完成授权
5. 用户启动 App → 授权 → 再次执行脚本
6. 脚本调 `/Applications/Tailscale.app/Contents/MacOS/Tailscale up ...` 完成加入
7. poller 匹配后自动建主机记录

---

## 8. 开发者实现顺序建议

1. **先做 Phase 4**（hosts 关联）打通数据模型
2. **Phase 5 方式 A**：SSH 通道 + OS 检测 + 实时 SSE 是最复杂的
3. **Phase 6 方式 B**（公开端点）：相对简单，主要是 token 与 poller
4. **Phase 6 方式 C**（下载）：在 B 的基础上加一个不同 `Content-Disposition` 的端点
5. **Phase 6 macOS**：最后，依赖前面的 Linux 代码框架
