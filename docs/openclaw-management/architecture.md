# 架构设计

## 总体架构

OpenClaw 管理模块继承项目现有的三层拓扑(前端 SPA → BFF → 远端),在此之上增加**远端 SSH 执行面**。由于一键部署需要在**目标主机**而不是 Admin 后端本机执行 OpenClaw CLI,所以架构中出现"两个后端":

```
┌─────────────────────┐      ┌──────────────────────────┐
│ Vue SPA (浏览器)    │─SSE/HTTP→│ Admin BFF (Express) │
│ OpenClawInstances   │      │  /api/openclaw-instances │
│ Page / DetailPage   │      │  server/openclaw/*      │
└─────────────────────┘      └───────────┬──────────────┘
                                         │ SSH (ssh2) 走 TailScale IP
                                         ▼
                         ┌────────────────────────────────┐
                         │ 远端主机 (已加入 tailnet)      │
                         │  - install.sh (临时下载执行)   │
                         │  - openclaw CLI (持久)         │
                         │  - systemd/launchd 守护        │
                         │  - Gateway :18789             │
                         └───────────┬────────────────────┘
                                     │ WS (经 TailScale)
                                     ▼
                         ┌────────────────────────────────┐
                         │ Admin BFF 的 OpenClaw Gateway  │
                         │ 客户端(gateway.js, 已有)      │
                         │ ——仅在"设为默认"时激活         │
                         └────────────────────────────────┘
```

数据流分两条主通路:

1. **部署/运维通路(新增)**:`浏览器 → Admin BFF → SSH → 远端 CLI → 远端 systemd/launchd`。SSH stdout/stderr 实时回灌到浏览器 SSE。
2. **应用通路(复用现有)**:`浏览器 → Admin BFF → WS → 远端 Gateway`。仅当某个实例被"设为默认"时启用,用于现有的 Chat/Sessions/Models 等页面。

## 目录与组件划分

### 后端 `server/openclaw/`

新增目录,与 `server/hosts/`、`server/tailscale/` 同层。

```
server/openclaw/
├── index.js              # Express Router;挂 /api/openclaw-instances/*
├── db.js                 # 表定义、连接(复用 server/hosts/db.js 的池)
├── migrate.js            # 建表/升级迁移
├── repository.js         # instances/deployments/events/backups CRUD
├── crypto.js             # gateway_token、API key 加密;优先复用 server/hosts/crypto.js
├── audit.js              # 运维动作审计;写入现有 host_audit_logs 的新 action 类型
│
├── deployer/             # 部署执行层
│   ├── session.js        # Deployment 生命周期状态机
│   ├── ssh-runner.js     # 基于 server/hosts/ssh-manager.js 的单次远程执行
│   ├── env-builder.js    # 根据 instance 配置拼装环境变量 + onboard flags
│   ├── stages.js         # 阶段定义(preflight/download/install/configure/verify)
│   └── install-script.js # 远端执行的安装+onboard shell 模板(inline heredoc)
│
├── ops/                  # 运维动作层
│   ├── gateway-control.js # start/stop/restart/status
│   ├── update.js          # update --channel/--tag
│   ├── uninstall.js       # uninstall --service|--state|--workspace|--all
│   ├── backup.js          # backup create / 下载到 Admin / 列表
│   ├── doctor.js          # doctor --non-interactive [--fix]
│   └── health.js          # 定时轮询 `openclaw health --json`
│
├── sse-bus.js            # 部署/运维事件总线(复用 tailscale/sse-bus.js 的模式)
└── poller.js             # 周期性探测所有 running 实例的健康(10~30s)
```

### 前端 `src/`

```
src/
├── api/openclaw-instances.ts           # HTTP 客户端
├── api/types/openclaw-instance.ts      # TS 接口
├── stores/openclawInstance.ts          # Pinia store
├── composables/useDeploymentStream.ts  # 部署 SSE
├── composables/useOpsStream.ts         # 运维动作 SSE
└── views/openclaw-instances/
    ├── OpenClawInstancesPage.vue       # 列表页
    ├── OpenClawInstanceDetailPage.vue  # 详情页(Tab 容器)
    ├── DeployWizardDrawer.vue          # 部署向导(多步表单)
    ├── InstanceOverviewTab.vue         # 概览
    ├── InstanceConfigTab.vue           # 配置(只读 + 深度修复)
    ├── InstanceOpsTab.vue              # 运维动作(重启/升级/备份/卸载)
    ├── InstanceBackupsTab.vue          # 备份清单
    ├── InstanceLogsTab.vue             # 历史部署/运维日志回放
    └── components/
        ├── InstanceStatusBadge.vue
        ├── ChannelTag.vue
        ├── DeployStageStepper.vue
        ├── OpsConsole.vue              # xterm 风格日志面板,复用 HostTerminalTab 的模式
        └── VersionCompareCard.vue
```

### 路由挂载

在 `src/router/routes.ts` 中,紧跟 `tailscale` 折叠父菜单后插入:

```ts
{ path: 'openclaw-instances', name: 'OpenClawInstances', icon: 'CubeOutline', component: ... },
{ path: 'openclaw-instances/:id', name: 'OpenClawInstanceDetail', hidden: true, component: ... },
```

## 核心设计决策

### 决策 1:部署使用 SSH 拉起 `install.sh`,不自研安装脚本

**背景**:历史版本的 `OpenClawInstaller` 试图复刻 OpenClaw 安装逻辑。用户已明确放弃该路线。

**选择**:Admin 通过 SSH 登录远端后,执行官方 `curl -fsSL https://openclaw.ai/install.sh | bash -s -- --no-prompt --no-onboard --version <v>`,然后紧接一条 `openclaw onboard --non-interactive ...`。

**理由**:
- 官方脚本已处理 OS 检测、Node 安装、gum/Homebrew 自举、gateway service 刷新等复杂分支。
- 版本、通道、升级策略全部委托官方,一旦 OpenClaw 变更安装约定,我们跟随即可,不承担移植债。
- 非交互 flag 齐全(见 deployment-flow.md)。

**代价**:
- 强依赖公网能访问 `openclaw.ai`(仅此一次下载脚本)。若远端走内网受限,需提前放通或后续支持离线包。
- 无法"精细控制每一步"——只能整段执行,失败时靠 stderr + exit code 定位。通过阶段化 wrapper(见下)缓解。

### 决策 2:用 "stage-wrapper" 脚本包住 install.sh,获得阶段事件

直接 `ssh "curl ... | bash"` 会把 5–10 分钟的输出糊在一起。我们把远端命令包成一个 Bash wrapper:

```bash
set -euo pipefail
echo "::stage::preflight"
command -v curl || { echo "::error::curl-missing"; exit 10; }
command -v bash || exit 11
echo "::stage::download"
tmp=$(mktemp); curl -fsSL --proto '=https' https://openclaw.ai/install.sh -o "$tmp"
echo "::stage::install"
OPENCLAW_NO_PROMPT=1 OPENCLAW_NO_ONBOARD=1 OPENCLAW_VERSION="$OC_VERSION" bash "$tmp"
echo "::stage::configure"
export OPENCLAW_GATEWAY_TOKEN="$OC_GATEWAY_TOKEN"
export ANTHROPIC_API_KEY="$OC_ANTHROPIC_KEY"
openclaw onboard --non-interactive $OC_ONBOARD_FLAGS
echo "::stage::verify"
openclaw gateway status --require-rpc --json
echo "::stage::done"
```

Admin 后端按行扫描 stdout/stderr,`::stage::<name>` 作为事件边界,`::error::<code>` 作为结构化错误,其余行全部归属上一阶段的日志流。这让 UI 能显示真实的"5 阶段进度条"而不是一个假的 percentage。

### 决策 3:凭据只以进程环境变量形式传到远端,绝不落远端磁盘

**威胁模型**:SSH 登录可能用 root,一旦把 API Key/Gateway Token 写到远端文件,后续同主机其他进程即可读取。

**做法**:
- 不通过 `sftp put` 把凭据文件传上去。
- `ssh2` 的 `exec` 模式有 `env` 选项,但 OpenSSH 服务器通常只允许 `AcceptEnv LANG LC_*`;我们不依赖这个。
- 改为在 wrapper 脚本里用 `export KEY="<value>"`——wrapper **脚本内容**经由 SSH stdin 传入(不写磁盘),在远端 bash 里用 `bash -s` 执行:`ssh target 'bash -s' < wrapper.sh`。这样 wrapper 短暂驻留在远端 bash 进程内存。
- 脚本执行完自动随 shell 退出而蒸发;凭据通过 `openclaw onboard` 内部已经被加密写入 `auth-profiles.json`,满足持久化。
- Admin 数据库里的凭据用 AES-256-GCM 加密(复用 `server/hosts/crypto.js`),列名带 `_cipher` 后缀。

### 决策 4:健康轮询 + 按需探测,不强制常驻 WS

Admin 不为每个实例维持一个 Gateway WS 连接(只有被"设为默认"的实例才连)。其他实例:
- 默认每 30s 走 SSH 调 `openclaw health --json --timeout 3000` 批量探活,更新 `last_health_at`。
- 详情页打开时改为 5s 一轮,关闭后回 30s。
- 轮询结果写 `openclaw_instances.status` 与 `last_health_at`,前端列表通过 SSE `instance.health` 事件即时刷新。

**为什么不用 Gateway 的 Bonjour 发现?** 该机制依赖 mDNS/DNS-SD,跨 tailnet 不可靠。SSH 直连更稳。

### 决策 5:一次只允许一个活跃 deployment per instance

并发部署同一实例会互相踩踏(`~/.openclaw/openclaw.json` 写入冲突、systemd unit race)。通过 `openclaw_deployments` 加 `instance_id + status IN ('pending','running')` 的唯一约束强制串行化。但**不同实例之间**完全并发。

### 决策 6:Admin 不代持 Gateway Token 的明文

Gateway Token 在部署时由 Admin 生成(`crypto.randomBytes(32)`),写入 Admin DB(AES-GCM 加密)并通过环境变量在远端 `onboard` 调用时落地到 `openclaw.json`。**往后运维动作都需要 Token**(因为要调 RPC 验证健康),所以必须能解密取出。这是明知的妥协:
- 加密密钥放 `.env` 的 `HOST_CRED_ENC_KEY`(已有,复用)。
- 生产建议:后续接入外部 KMS/Vault,接口预留在 `crypto.js`。
- UI 永远只回显前后 4 位。

## 与现有 `server/hosts/` 的复用点

| 复用 | 说明 |
|------|------|
| `ssh-manager.js` | 一字不改,直接用来建 SSH 会话;连接偏好走 `host.preferredConnectIp='tailscale'` |
| `crypto.js` | 用同一个 `HOST_CRED_ENC_KEY` 加密 openclaw 凭据 |
| `audit.js` + `host_audit_logs` 表 | 追加新的 `action` 常量(`deploy_openclaw`、`openclaw_restart`、`openclaw_update` 等);instances 本身的关键动作也写这张表,避免再建审计表 |
| `server/index.js` 中的 SSE 片段 | 模式复用,`/api/openclaw-instances/deploy/stream` 走同一套 EventSource 鉴权逻辑 |

## 错误处理与退化

| 场景 | 行为 |
|------|------|
| 主机 TailScale 离线 | 禁止进入部署向导;列表页已有的 TailScale tag 会标红;后端 API 直接 `409 conflict` |
| SSH 拒绝或超时 | deployment 停在 `preflight`,event 记录 `ssh-unreachable`;UI 建议先跑"主机详情 → 测试连接" |
| `install.sh` 退出非 0 | deployment 进入 `failed`,stage 定位到最后一个 `::stage::` 事件;UI 提供"重试部署"按钮(新建 deployment,不改实例 ID) |
| `onboard` 超时(默认 1200s) | 杀远端进程(SSH 发 `kill -TERM` 给 wrapper PID);deployment `cancelled`;Admin 下发 `openclaw doctor --non-interactive --fix` 清理半成品 |
| Gateway 健康轮询连续 3 次失败 | 实例 `status=stopped`;SSE 广播 `instance.unhealthy`;列表页 badge 变橙 |
| Admin 重启 | 未结束的 deployment 标记为 `cancelled`(重启无法恢复远端进程树);实例本身保持原状态 |

## 安全边界

- 所有 `/api/openclaw-instances/*` 端点走现有 `authMiddleware`(同 hosts/tailscale)。
- 部署表单的 `anthropic_api_key`/`openai_api_key` 等明文字段**只接受 POST body**,绝不出现在 URL query 或 audit 日志 content 中;日志里统一打 `***redacted***`。
- SSE 流的鉴权同现有 `/api/tailscale/provision/stream` 模式:一次性 `session` token 从 POST 响应拿到,绑定调用 IP 与 15 分钟 TTL。
- 对远端主机只使用现有录入的 SSH 凭据,不在部署期间临时修改主机配置。
