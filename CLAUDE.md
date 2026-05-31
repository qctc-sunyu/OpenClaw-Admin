# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 项目定位

本项目（OpenClaw-Admin）是 **OpenClaw 远程管理系统**的 Web 管理界面，面向系统运维人员，提供对 OpenClaw 实例及其宿主环境的统一管控能力。

功能模块规划如下：

| 模块 | 状态 | 说明 |
|------|------|------|
| OpenClaw 管理 | ✅ 已实现 | 连接 OpenClaw Gateway，管理 AI 模型、插件、配置及实时事件等核心功能 |
| 主机管理 | 🔄 进行中 | 主机 CRUD、SSH 连接测试、系统信息、Web Terminal、审计日志已实现；TailScale Tab（SSH 自动安装/手动绑定/连接偏好）已完成；HostFormDrawer TailScale 集成区已完成；Bug fix：删除主机时审计日志 FK 约束已修复 |
| TailScale 网络管理 | 🔄 进行中 | Phase 1–7 代码全部实现；Device ID 在设备列表和详情页可见并支持一键复制；方式 A（SSH）在新建主机和已有主机详情 TailScale Tab 均有入口；待完成：验收测试（5.3/6.5）、限流（7.2.3）、QR 码（6.1.5）、E2E 测试（7.4） |
| 一键部署 | 🚧 待实现 | 通过 Shell 脚本在远程目标服务器上自动化部署 OpenClaw 实例 |

## 命令

```bash
# 同时启动前端（DEV_PORT，默认 3001）和后端（PORT，默认 3000）
npm run dev:all

# 仅启动前端开发服务器
npm run dev

# 仅启动后端服务
npm run dev:server

# 类型检查 + 生产构建
npm run build

# 预览构建产物
npm run preview
```

初次使用需复制环境变量文件：
```bash
cp .env.example .env
```

## 架构概览

本项目是一个**全栈单体应用**，分为两层：

### 前端（`src/`）
Vue 3 + TypeScript SPA，使用 Vite 构建。
- **状态管理**：Pinia（`src/stores/`），每个业务域一个 store
- **路由**：Vue Router（`src/router/routes.ts`）
- **API 层**（`src/api/`）：
  - `http-client.ts` — 核心通信类 `ApiClient`，**通过 SSE（EventSource）** 与后端建立持久连接，监听 Gateway 推送的事件
  - `websocket.ts` — `OpenClawWebSocket`，封装 `ApiClient` 并提供事件监听接口
  - `rpc-client.ts` — `RPCClient`，基于 WebSocket 层实现 JSON-RPC 调用（通过 `ws` store 的 `rpc` 实例调用）
  - `connect.ts` — 构造 Gateway 连接参数，包含 Ed25519 设备签名（兼容旧版回退）

### 后端（`server/`）
Express.js BFF（Backend for Frontend），扮演前端和 OpenClaw Gateway 之间的代理角色。
- `index.js` — 服务入口：提供 `/api/*` REST 端点、SSE 流、终端 PTY、远程桌面、文件操作等
- `gateway.js` — `OpenClawGateway` 类，通过 **WebSocket** 连接远程 Gateway，实现 JSON-RPC 调用和事件转发
- `database.js` — SQLite（better-sqlite3），用于存储备份记录等本地数据

### 数据流
```
前端 (SSE/HTTP) → 后端 Express → WebSocket RPC → OpenClaw Gateway
```
前端通过 SSE 接收来自 Gateway 的实时事件，通过 HTTP POST 触发 RPC 调用。Vite dev server 将 `/api` 代理到后端端口（`PORT`）。

## 代码规范

- 使用 Vue 3 Composition API + `<script setup lang="ts">`
- 缩进：2 空格，单引号，尾随逗号，无分号
- 路径别名：`@/` 映射到 `src/`
- 组件文件名：`PascalCase.vue`；路由页面：`*Page.vue`；Store：`camelCase.ts`；Composable：`use*.ts`

## ⚠️ 前端 API 请求鉴权规范（必读，违反必导致 401）

后端使用 **Bearer Token** 鉴权（非 Cookie）。登录后 token 存储在 Pinia `auth` store 中。
所有需要鉴权的前端请求，**必须**遵守以下规则：

### 规则 1：普通 HTTP 请求（fetch）

必须在 Header 中携带 `Authorization: Bearer <token>`：

```ts
import { useAuthStore } from '@/stores/auth'

function authHeaders() {
  const token = useAuthStore().getToken()
  return token ? { Authorization: `Bearer ${token}` } : {}
}

const res = await fetch('/api/xxx', {
  headers: { 'Content-Type': 'application/json', ...authHeaders() },
})
```

参考实现：`src/api/hosts.ts`、`src/api/openclaw-instances.ts`

### 规则 2：SSE / EventSource

浏览器 `EventSource` **不支持自定义 Header**，必须把 token 作为 URL 查询参数传递：

```ts
import { useAuthStore } from '@/stores/auth'

const token = useAuthStore().getToken()
const tokenParam = token ? `&token=${encodeURIComponent(token)}` : ''
const es = new EventSource(`/api/xxx/stream?session=${session}${tokenParam}`)
```

后端 `checkAuth()` 已支持读取 `req.query.token`（`server/index.js:294`），无需修改后端。

参考实现：`src/composables/useDeploymentStream.ts`、`src/composables/useOpsStream.ts`、`src/stores/openclawInstance.ts`（`subscribeGlobalEvents`）、`src/composables/useHostTerminal.ts`

### 规则 3：禁止使用 `credentials: 'include'`

本项目不使用 Cookie 鉴权，`credentials: 'include'` 对本项目无效，会导致 401。

### 新增 API 调用前检查清单

- [ ] 普通 fetch → 加了 `Authorization: Bearer <token>` 头（来自 `useAuthStore().getToken()`）？
- [ ] EventSource → URL 里加了 `?token=<token>` 或 `&token=<token>`？
- [ ] 没有使用 `credentials: 'include'`？

## 环境变量

| 变量 | 说明 |
|------|------|
| `PORT` | 后端监听端口（默认 3000） |
| `DEV_PORT` | 前端 dev server 端口（默认 3001） |
| `OPENCLAW_WS_URL` | Gateway WebSocket 地址（默认 `ws://localhost:18789`） |
| `OPENCLAW_AUTH_TOKEN` | Gateway 认证 Token |
| `OPENCLAW_AUTH_PASSWORD` | Gateway 密码（与 Token 二选一） |
| `AUTH_USERNAME` / `AUTH_PASSWORD` | Admin 登录凭证 |
| `LOG_LEVEL` | `INFO` 或 `DEBUG` |

## 注意事项

- 凭证字段（API Key、Token 等）使用脱敏显示，编辑时空值表示"保持原值不变"
- Gateway 协议版本 `v2026.2.14+` 起要求设备签名（Ed25519），旧版回退为 legacy connect 但 scopes 会被清空
- 前端不直接连接 Gateway WebSocket，所有通信均经过后端 BFF 中转

## GateGuard Fact-Forcing Gate 规则

项目启用了 ECC 插件的 **GateGuard PreToolUse Hook**，每次调用 Edit/Write/Bash 前必须在**同一条回复的文本**中先声明所需事实，否则 hook 会拒绝操作。

### 关键行为（实测总结）

- **每条回复都要重新声明**：声明不跨回复累积，上一条回复里声明过、这一条回复里没声明 → 还是会被拦截
- **声明必须在工具调用的同一条回复里**：先单独发 Bash 检查、然后下一条回复再 Edit/Write → 可以；但同一条回复里 Bash + Write 并行发出时，Write 可能被拦截（并行时 hook 看不到 Bash 的结果）
- **Write 首次尝试可能失败**：hook 使用 LLM 判断，非确定性；被拦截后，下一条回复用完全相同的声明重试往往能通过
- **CLAUDE.md 本身每次编辑都需要声明**："session 内只需声明一次"的说法**不正确**——每条回复都需要声明

### Edit（每次编辑，每条回复都要声明）

在调用 Edit 前，同一回复内声明：
1. 所有导入/引用此文件的文件（先用 Grep 查找；若为文档则写"纯文档，无代码导入"）
2. 受影响的公共函数/类/接口名（若为文档则写"无"）
3. 若此文件读写数据文件，列出字段名、结构和日期格式（用脱敏值）
4. 逐字引用用户当前指令

**CLAUDE.md 的固定回答**：
- 事实 1：`CLAUDE.md 是纯文档，无任何代码文件 import/require 它，由 Claude Code 在会话启动时自动加载`
- 事实 2：`无（纯文档变更）`
- 事实 3：`不读写数据文件`
- 事实 4：逐字引用用户当前指令

### Write（新建文件，每次都要声明）

在调用 Write 前，同一回复内声明：
1. 哪些文件会调用/引用此新文件
2. 确认无现有文件承担相同职责（先用 Bash `test -e` 或 Glob 检查，结果写进声明）
3. 若此文件读写数据文件，列出字段名、结构和日期格式
4. 逐字引用用户当前指令

### Bash（session 内第一条非只读命令）
在调用 Bash 前，同一回复内逐字引用用户当前指令，然后执行。

### Bash（破坏性命令：`rm -rf`、`git reset --hard`、`git clean -f`、`DROP TABLE`、`DELETE FROM`、`TRUNCATE`、`git push --force`、`dd if=`）
在调用前，同一回复内声明：
1. 此命令将修改或删除的所有文件/数据
2. 一句话回滚方案
3. 逐字引用用户当前指令

### 豁免情形（无需声明，直接调用）
- 只读 git 命令：`git status --porcelain/--short/--branch`、`git diff --name-only/--name-status`、`git log --oneline [--max-count=N]`、`git show <ref>`、`git branch --show-current`、`git rev-parse --abbrev-ref HEAD`
- `test -e`、`ls`、`find`、`grep`、`cat` 等只读 shell 命令

## 参考项目

开发过程中，以下本地仓库可作为重要参考资料：

### OpenClaw 源码

路径：`/Users/sunyu/Documents/Projects/Study/openclaw`

当需要理解 Gateway 通信协议、RPC 接口语义、插件机制或内部数据结构时，应查阅此仓库。核心关注点：
- `src/commands/` — 命令层，了解各 RPC 调用的参数与返回值语义
- `src/infra/` — 基础设施层，了解连接管理、事件分发等底层机制
- `src/telegram/`、`src/discord/` 等 — 各消息渠道实现，了解 Gateway 事件格式

### OpenClaw 部署脚本

路径：`/Users/sunyu/Documents/Projects/Study/OpenClawInstaller`

一键部署模块的实现须以 Shell 脚本方式在远程目标服务器上执行。此仓库提供了面向多平台的交互式 OpenClaw 安装脚本（`install.sh`、`quick-install.sh`）及 Docker 部署配置，可作为一键部署功能的脚本逻辑基础与行为参考。
