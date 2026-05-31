# 一键部署流程

本文件定义从用户点击"部署"到 OpenClaw 实例进入 `running` 状态的端到端流程。

## 总览

部署分 5 个**顺序**阶段,每个阶段向 SSE 发 `stage.start`/`stage.end` 事件:

```
 preflight ──► download ──► install ──► configure ──► verify ──► done
   (本地)      (远端)      (远端)       (远端)         (远端)
```

任何阶段失败 → 停在该阶段 → deployment.status = `failed` → 实例 status 若为首次部署则 `failed`,否则保持原值。

## 阶段 0:参数收集(UI)

发生在浏览器 `DeployWizardDrawer.vue`。用户走一个 3–4 步表单:

### Step 1 — 选择主机
- 数据源:`GET /api/hosts?tailscaleOnline=true&ssh_reachable=true`(后端在列表时立即 ping 一次)。
- 同一主机已有 `running/deploying` 实例 → 列表置灰,tooltip 提示"该主机已部署"。
- v1 禁止多实例,灰色后不可选;表内预留 `instance_name` + `state_dir` 字段以便后续开放。

### Step 2 — 安装参数
| 字段 | 必填 | 默认 | 对应 CLI/Env |
|------|------|------|--------------|
| 版本通道 | 是 | `stable` | `--channel`(运维阶段用),安装阶段映射到 `--version latest|beta|main` |
| 精确版本 | 否 | 空 | `--version <semver>`;若通道为 `dev` 则强制 `main` |
| 安装方式 | 是 | `npm` | `--install-method npm\|git` |
| 实例名称 | 是 | 自动=`<host.name>-openclaw` | 仅存 Admin,展示用 |

### Step 3 — Gateway 配置
| 字段 | 必填 | 默认 | 对应 CLI |
|------|------|------|---------|
| 端口 | 是 | `18789` | `--gateway-port` |
| 绑定 | 是 | `tailnet`(推荐) / `loopback` | `--gateway-bind` |
| 认证模式 | 是 | `token` | `--gateway-auth` |
| Gateway Token | 否(自动生成) | `crypto.randomBytes(32).toString('hex')` | 由 wrapper 导出 `OPENCLAW_GATEWAY_TOKEN` 后 `--gateway-token-ref-env OPENCLAW_GATEWAY_TOKEN` |
| TailScale 暴露 | 是 | `off`(因为已 `--gateway-bind tailnet`,tailnet 内已可达) | `--tailscale <off\|serve\|funnel>` |
| daemon 运行时 | 是 | `node` | `--daemon-runtime` |
| 安装 daemon | 是 | 勾选 | `--install-daemon` |

> **为何 bind 推荐 `tailnet` 而不是 `loopback`**:既然前置条件是已接入 TailScale,Admin 需要远程调用 RPC(restart/health),走 tailnet bind 比 loopback + SSH 隧道简单一个数量级。`loopback` 仅作为"严格不希望任何远端可见"的选项保留。

### Step 4 — 模型与 Auth
唯一必选,支持任一 provider(下拉切换表单):

| 选项 | 必填字段 | 对应非交互 flag |
|------|---------|----------------|
| Anthropic API Key | `ANTHROPIC_API_KEY` | `--auth-choice apiKey --anthropic-api-key $K` |
| OpenAI API Key | `OPENAI_API_KEY` | `--auth-choice openai-api-key --openai-api-key $K` |
| Gemini | `GEMINI_API_KEY` | `--auth-choice gemini-api-key --gemini-api-key $K` |
| Z.AI | `ZAI_API_KEY`+端点 | `--auth-choice zai-coding-global --zai-api-key $K` |
| Moonshot / Mistral / Synthetic / OpenCode Zen | API Key | 对应 `--auth-choice … --<p>-api-key` |
| Custom(OpenAI 兼容) | baseUrl + modelId + apiKey + compatibility | `--auth-choice custom-api-key --custom-base-url --custom-model-id --custom-api-key --custom-compatibility openai\|anthropic` |
| Skip(先占坑) | — | `--auth-choice skip --accept-risk` |

默认模型:Anthropic → `claude-sonnet-4-6`,OpenAI → `openai/gpt-5.4`,其他走 provider 默认。

### Step 5 — 确认
- 显示所有最终参数(API Key 只显示前 4 + 后 4);
- 选中"提交并部署" → POST 到 `/api/openclaw-instances/deploy`;
- 后端返回 `{ instanceId, deploymentId, sseSession }`,UI 立即跳转到 `OpenClawInstanceDetailPage.vue` 并在顶部打开 `DeployStageStepper` + `OpsConsole`。

## 阶段 1:preflight(本地)

**在 Admin 后端跑**,不触发 SSH。

1. 查 `hosts` 表,校验 `tailscaleOnline=true`、`tailscaleIp` 非空;
2. 解密 SSH 凭据,尝试 `nc -zw 2` 式探测 TailScale IP:`sshPort`;
3. 查本实例表:`SELECT 1 WHERE host_id=$1 AND status IN ('pending','deploying','running')`——若存在且非同一 deployment,拒绝;
4. 使用 `ssh2` 开会话,跑三条命令:`command -v curl`、`command -v bash`、`uname -m`;结果写 SSE `meta.preflight`;
5. 将最终参数写入 `openclaw_instances`(status=`deploying`)和 `openclaw_deployments`(status=`running`, stage=`preflight`)。

失败模式:
- TailScale 不在线 → `409 conflict`,不创建任何记录。
- SSH 握手失败 → 创建 instance(`failed`) + deployment(`failed`),原因 `ssh-handshake`。

## 阶段 2:download(远端)

通过 SSH `exec` 执行:

```bash
mkdir -p /tmp/openclaw-install
tmp=/tmp/openclaw-install/install.sh
curl -fsSL --proto '=https' --tlsv1.2 --retry 3 --retry-delay 1 \
  https://openclaw.ai/install.sh -o "$tmp"
test -s "$tmp" || exit 20
head -n1 "$tmp" | grep -q '^#!/bin/bash' || exit 21
chmod +x "$tmp"
```

失败模式:
- 退出 20 → 脚本下载失败(网络被拦) → 建议用户联系网络管理员或后续启用离线包功能;
- 退出 21 → 下载到了 HTML 错误页 → 检查 `openclaw.ai` 状态。

## 阶段 3:install(远端)

通过 `ssh2` 的 `exec` 执行 wrapper 脚本(通过 stdin 注入):

```bash
set -euo pipefail
trap 'echo "::error::signal::$?"' ERR

echo "::stage::install"
export SHARP_IGNORE_GLOBAL_LIBVIPS=1
export OPENCLAW_NO_PROMPT=1
export OPENCLAW_NO_ONBOARD=1
export OPENCLAW_INSTALL_METHOD="${OC_INSTALL_METHOD}"
export OPENCLAW_VERSION="${OC_VERSION}"
bash /tmp/openclaw-install/install.sh

# 验证 CLI 可用
command -v openclaw >/dev/null || {
  # 处理 PATH 未更新的场景:直接尝试常见安装位置
  for p in "$HOME/.npm-global/bin/openclaw" "$(npm prefix -g 2>/dev/null)/bin/openclaw" "$HOME/.local/bin/openclaw"; do
    [ -x "$p" ] && export PATH="$(dirname "$p"):$PATH" && break
  done
  command -v openclaw >/dev/null || { echo "::error::openclaw-not-in-path"; exit 30; }
}
openclaw --version
```

**关键细节**:
- `OPENCLAW_VERSION` 取值规则:`stable` 通道 → `latest`;`beta` 通道 → `beta`;`dev` 通道 → `main`;指定版本 → 原样。
- 若用户选 git 方式,额外 `OPENCLAW_GIT_DIR="$HOME/openclaw"`。
- `install.sh` 默认会在安装成功后"refresh 已加载的 gateway service",对首次安装是无操作。
- 若已存在 Admin 登记外的 OpenClaw 安装,`install.sh` 会升级它——通过预检查 `openclaw --version` 记录"pre-existing version",后续 `openclaw_deployments.meta` 里存,审计可见。

失败模式:
- 退出码 2 → install.sh flag 不合法,回滚前端参数校验;
- 退出 30 → PATH 未包含 npm global bin,触发后自动补救;补救失败再报。

## 阶段 4:configure(远端)

继 wrapper 之后执行:

```bash
echo "::stage::configure"

# Gateway Token(ref mode,避免持久到 service metadata)
export OPENCLAW_GATEWAY_TOKEN="${OC_GATEWAY_TOKEN}"
# Provider 凭据
${OC_AUTH_ENV_EXPORT}        # 例:export ANTHROPIC_API_KEY="sk-ant-..."

openclaw onboard --non-interactive \
  --mode local \
  --flow quickstart \
  --auth-choice "${OC_AUTH_CHOICE}" \
  ${OC_AUTH_KEY_FLAG}         # 例:--anthropic-api-key "$ANTHROPIC_API_KEY"
  --gateway-port "${OC_GATEWAY_PORT}" \
  --gateway-bind "${OC_GATEWAY_BIND}" \
  --gateway-auth "${OC_GATEWAY_AUTH_MODE}" \
  --gateway-token-ref-env OPENCLAW_GATEWAY_TOKEN \
  --tailscale "${OC_TAILSCALE_EXPOSE}" \
  --install-daemon \
  --daemon-runtime "${OC_DAEMON_RUNTIME}" \
  --skip-skills \
  --accept-risk \
  --json
```

**环境变量 → CLI flag 的映射矩阵**:Admin 的 `env-builder.js` 根据 `openclaw_instances` 行构造 `OC_*` 的导出段和 `OC_AUTH_*` 的 flag 段。示例见附录 A。

**关键细节**:
- `--flow quickstart` 会自动生成 Gateway token;我们用 `--gateway-token-ref-env` 覆盖,让 Admin 掌控 token 值(便于后续通过 RPC 验证)。
- `--skip-skills`:首次部署跳过技能安装以缩短时间;运维 Tab 内提供"安装推荐技能"按钮(调 `openclaw configure --section skills`)。
- `--json`:onboard 最后一行是 JSON summary,wrapper 把它 tee 到单独一个文件 `/tmp/openclaw-install/onboard-summary.json`,Admin 通过 SSH 再 `cat` 回来做解析。
- 敏感值永远通过 `export KEY=...` 在 wrapper 内部下发,绝不出现在 `ssh` 命令行参数里(`ps` 会看到)。

失败模式:
- `ref` 模式下 env var 为空 → onboard 快速失败 → 我们的 env-builder 事先断言,防止发生。
- `--install-daemon` 被拒(systemd linger/launchctl 权限)→ wrapper 继续执行 `openclaw gateway install --force` 重试一次;仍失败标记 `daemon-install-denied` 并提示手动处理。

## 阶段 5:verify(远端)

```bash
echo "::stage::verify"
# 1) service 级健康
openclaw gateway status --require-rpc --timeout 15000 --json

# 2) RPC 级健康(连 loopback 或 tailnet)
target_url="ws://127.0.0.1:${OC_GATEWAY_PORT}"
[ "${OC_GATEWAY_BIND}" = "tailnet" ] && target_url="ws://$(tailscale ip -4 2>/dev/null | head -n1):${OC_GATEWAY_PORT}"
openclaw health --json --timeout 10000

# 3) dump onboard summary
cat /tmp/openclaw-install/onboard-summary.json 2>/dev/null || true

echo "::stage::done"
```

Admin 后端收到 `::stage::done` 后:
1. 从 wrapper 输出中解析 `onboard-summary.json`(如存在),抽取 `workspace`、`stateDir`、`installedPlugins`、`version`;
2. 更新 `openclaw_instances`:`status=running`, `version=<CLI output>`, `workspace_path=...`, `state_dir=...`, `last_health_at=NOW()`;
3. 更新 `openclaw_deployments`:`status=success`, `finished_at=NOW()`, `exit_code=0`;
4. 清理 `/tmp/openclaw-install/`(单独一条 SSH 命令);
5. SSE 广播 `deployment.succeeded`。

## 失败处理与重试

### 重试策略
- **同一实例**:保留行,允许用户在详情页点"重试部署"→ 创建新的 `openclaw_deployments` 行,instance.status → `deploying`。
- **不做自动重试**:自动重试掩盖配置问题,让用户看到错误更有价值。
- **幂等性**:`install.sh` 重跑无副作用;`onboard` 若配置已存在会提示 keep/modify/reset——非交互模式默认 keep(不会擦掉)。我们的 wrapper 显式传 `--flow quickstart`,不传 `--reset`,保证幂等。

### 清理策略
- 部署 `failed` 后**不自动回滚**,因为部分资源(已装 Node)对后续重试有价值。
- 提供"完全清理"专用按钮:调 `uninstall --all --yes --non-interactive` + `rm -rf ~/.openclaw/`(后者由 uninstall 负责)。

### 取消策略
用户在部署中途点"取消":
1. Admin 对 SSH 通道发 `kill -TERM $WRAPPER_PID`(wrapper 启动时 `echo "::meta::wrapper-pid::$$"`,Admin 记下);
2. 5 秒后若未退出发 `kill -KILL`;
3. `openclaw_deployments.status=cancelled`,instance.status 回退到上一个稳定值(新建实例 → `failed`,升级 → 原 `running`)。

## 环境变量完整清单(Admin → 远端 wrapper)

| 变量 | 示例 | 说明 |
|------|------|------|
| `OC_INSTALL_METHOD` | `npm` | 对应 `--install-method` |
| `OC_VERSION` | `latest` / `beta` / `main` / `1.12.3` | 对应 `--version` |
| `OC_GATEWAY_PORT` | `18789` | |
| `OC_GATEWAY_BIND` | `tailnet` | |
| `OC_GATEWAY_AUTH_MODE` | `token` | |
| `OC_GATEWAY_TOKEN` | 64 位 hex | 作为 ref 的值,wrapper 用 `export OPENCLAW_GATEWAY_TOKEN=` |
| `OC_TAILSCALE_EXPOSE` | `off` | |
| `OC_DAEMON_RUNTIME` | `node` | |
| `OC_AUTH_CHOICE` | `apiKey` / `openai-api-key` / `custom-api-key` | |
| `OC_AUTH_ENV_EXPORT` | `export ANTHROPIC_API_KEY="sk-..."` | 多行时由 env-builder 拼接 |
| `OC_AUTH_KEY_FLAG` | `--anthropic-api-key "$ANTHROPIC_API_KEY"` | flag 片段,直接拼 onboard |
| `OC_CUSTOM_BASE_URL` | 仅 custom 时设 | |
| `OC_CUSTOM_MODEL_ID` | 仅 custom 时设 | |
| `OC_CUSTOM_COMPATIBILITY` | `openai`/`anthropic` | |

## 附录 A:env-builder 样本

```js
// server/openclaw/deployer/env-builder.js(伪代码)
export function buildDeploymentEnv(instance, decrypted) {
  const lines = []
  const push = (k, v) => lines.push(`export ${k}=${shellQuote(v)}`)

  push('OC_VERSION', instance.version || channelToVersion(instance.channel))
  push('OC_INSTALL_METHOD', instance.install_method)
  push('OC_GATEWAY_PORT', String(instance.gateway_port))
  push('OC_GATEWAY_BIND', instance.gateway_bind)
  push('OC_GATEWAY_AUTH_MODE', instance.gateway_auth_mode)
  push('OC_GATEWAY_TOKEN', decrypted.gateway_token)
  push('OC_TAILSCALE_EXPOSE', instance.tailscale_serve)
  push('OC_DAEMON_RUNTIME', instance.daemon_runtime)
  push('OC_AUTH_CHOICE', instance.auth_choice)

  const { envExports, flag } = buildAuthSnippets(instance.auth_choice, decrypted)
  push('OC_AUTH_ENV_EXPORT', envExports)
  push('OC_AUTH_KEY_FLAG', flag)
  return lines.join('\n') + '\n'
}
```

## 附录 B:阶段事件流样本

```
event: meta
data: {"wrapperPid":28451,"nodeVersion":"v24.2.0"}

event: stage.start
data: {"stage":"preflight","at":"2026-04-22T10:30:01Z"}

event: log
data: {"stage":"preflight","stream":"stdout","line":"curl 7.81.0"}

event: stage.end
data: {"stage":"preflight","status":"ok","durationMs":420}

event: stage.start
data: {"stage":"download","at":"2026-04-22T10:30:02Z"}
...
event: deployment.succeeded
data: {"instanceId":"9f...","version":"1.12.3","gatewayUrl":"ws://100.90.1.5:18789"}
```
