# TailScale 网络管理模块 — 概览

## 功能定位

TailScale 网络管理模块是 OpenClaw-Admin 系统的子模块之一，提供面向 Tailscale
私有网络（Tailnet）的统一管理能力。它与现有主机管理模块深度联动：

1. 对 Tailnet 中的**设备、Auth Key、ACL、DNS、子网路由**进行可视化管理。
2. 在主机管理页面上**展示和关联** TailScale 设备信息（TS IP、在线状态、tags 等）。
3. 为新增主机提供**三种接入方式**：SSH 自动安装、后端公开脚本接入、浏览器下载脚本人工执行。
4. 默认启用 **Tailscale SSH**，后续 OpenClaw 部署、Web Terminal 等均优先走 Tailnet 内网通信。

本模块并入现有 `openclaw` 菜单分组，作为可折叠父菜单 **"TailScale"** 的子菜单呈现。

---

## 为什么接入 TailScale？

**问题背景**：OpenClaw-Admin 当前通过公网 IP + SSH 直接连接被管理主机。存在如下痛点：

- 无公网 IP 的主机（家庭 NAS、内网服务器、云厂商 VPC 内私网节点）无法纳管。
- SSH 端口直接暴露公网扩大攻击面，需额外维护跳板机/堡垒机。
- 多云、多地域主机彼此隔离，OpenClaw 部署需要跨网络操作时带来复杂的路由配置。

**TailScale 的价值**：基于 WireGuard 的 Overlay 网络，所有设备获得稳定的 `100.x.x.x` 内网 IP，
支持 NAT 穿透、内置 SSH、免 SSH Key 托管、ACL 细粒度授权，满足零配置组网需求。

---

## 功能模块规划

| 模块 | 阶段 | 说明 |
|------|------|------|
| 账号配置 + 设备只读浏览 | Phase 1 | Tailnet 接入、设备列表、网络概览 |
| 设备写操作 + Auth Key 完整管理 | Phase 2 | 重命名/打 tag/删除/批准/Auth Key CRUD |
| ACL 编辑 + DNS 配置 | Phase 3 | Monaco 编辑器、validate/preview、历史版本 |
| hosts ↔ TS 关联打通 | Phase 4 | 主机详情 TS Tab、列表状态列、按 TS IP 连接 |
| 方式 A：SSH 自动接入 | Phase 5 | 远程安装 + SSE 流式日志 |
| 方式 B / C：脚本手动接入 | Phase 6 | `curl \| bash`、浏览器下载、QR 码、自动建主机 |
| 打磨 + 文档 + E2E 测试 | Phase 7 | 新手 Tour、Playwright 关键流程 |

---

## 技术选型

| 层次 | 技术 | 说明 |
|------|------|------|
| 前端框架 | Vue 3 + TypeScript | Composition API + `<script setup>` |
| UI 组件 | Naive UI | 与项目现有组件保持一致 |
| 代码编辑器 | Monaco Editor | ACL HuJSON 编辑（带语法高亮 + diff） |
| QR 生成 | `qrcode`（npm） | 方式 B 的接入 URL 二维码 |
| 状态管理 | Pinia | `src/stores/tailscale.ts` |
| 后端框架 | Express.js | 与现有 BFF 统一 |
| 数据库 | PostgreSQL 17.6 | 复用主机管理模块连接池 |
| PG 驱动 | pg（node-postgres） | 直接 `import pool from '../hosts/db.js'` |
| Tailscale 客户端 | **自研薄 HTTP 客户端** | 基于 Node 内置 `fetch`，见下文 |
| 数据加密 | AES-256-GCM | 复用 `server/hosts/crypto.js` |
| SSH 连接 | ssh2 | 复用 `server/hosts/ssh-manager.js` |
| SSE | 自实现（已在 hosts 模块使用） | 推送安装日志 / 新设备接入 |

### 为什么**不**使用第三方 Tailscale SDK？

对 npm 生态的考察结论如下：

1. **官方没有 Node.js SDK**：Tailscale 官方仅维护 Go SDK 与实验性 Python 客户端。
2. **社区包质量堪忧**：`tailscale-client`、`node-tailscale` 等包长期未维护、覆盖不全、
   类型定义缺失、下载量极低（月 < 100），引入风险大于收益。
3. **Tailscale REST API 非常稳定**：Bearer Token + JSON，OpenAPI 规范公开
   （`https://api.tailscale.com/api/v2?outputOpenapiSchema=true`）。
4. **本项目只用约 20 个 endpoint**：手写一层薄封装成本可控，且能与现有
   `http-client.ts` 风格一致，TypeScript 类型可精准对齐实际使用字段。

因此在 `server/tailscale/api-client.js` 自研薄客户端，依赖 Node 18+ 内置 `fetch`。

### 账号类型说明

本项目面向 **Tailscale Personal（免费）账号** 设计。以下能力受限：

| 功能 | Personal | 本项目处理策略 |
|------|:---:|------|
| 设备数上限 | 100 | UI 侧提示容量 |
| Webhook 回调 | ❌ 需 Premium | **仅靠后端轮询**实现新设备检测（方式 B/C） |
| Log Streaming | ❌ 需 Premium | 不实现 |
| Device Posture | ❌ 需 Premium | 不实现 |
| SCIM | ❌ 需 Enterprise | 不实现 |

所有 `403 Feature not available` 的 API 错误在后端统一捕获，前端 UI 以友好文案提示
"此功能需升级 Tailscale 账号"，避免误导。

---

## 三种主机接入方式对比

| 方式 | 适用场景 | 接入条件 | 用户操作 |
|------|---------|---------|---------|
| **A：SSH 自动接入** | 有公网 IP、可 SSH 连接的机器 | SSH 凭证（root / NOPASSWD sudo / 输入 sudo 密码） | 在 HostFormDrawer 勾选"自动加入 Tailnet" |
| **B：`curl \| bash` 公开端点** | admin 已部署到公网、目标机在内网但可访问 admin | 目标机可访问 admin 的 HTTPS | 复制单行命令到目标机执行 |
| **C：浏览器下载脚本文件** | admin 在内网或目标机无 curl、或出于安全策略要求审阅脚本 | 人工把脚本文件拷贝到目标机 | 浏览器下载 `.sh` 文件 → scp/U 盘/剪贴板传输 → 手动执行 |

三种方式**共用同一套** `ts_provision_token` 凭证机制（32B random hex + 一次性 auth key
+ 10 分钟 TTL），安全属性一致，仅分发途径不同。详见 [provisioning.md](./provisioning.md)。

---

## 支持的目标操作系统

初版仅支持 **Linux** 与 **macOS**，不支持 Windows Server。

| OS 类别 | 发行版 / 版本 | 安装方式 |
|---------|-------------|---------|
| Linux | Ubuntu 20.04+ / Debian 11+ / CentOS 7+ / RHEL 8+ / Fedora 36+ / Alpine 3.16+ | `curl -fsSL https://tailscale.com/install.sh \| sh` |
| macOS | macOS 12+ (Monterey+) | 引导用户到官方 `.pkg` 或通过 Homebrew `brew install --cask tailscale` |

macOS 的安装与 Linux 存在差异，脚本会在检测到 `Darwin` 时分支：
- 检查是否已装 `/Applications/Tailscale.app`；未装则提示用户前往官网下载或通过 Homebrew 安装。
- 通过 `open -a Tailscale` 启动 GUI，再用 `tailscale up --authkey=... --ssh --hostname=...`
  完成加入。GUI 必须至少运行一次（首次触发 System Extension 授权）。
- 对纯 headless 的 macOS（如 CI runner），建议改用 `/Applications/Tailscale.app/Contents/MacOS/Tailscale`
  CLI 直连。详细实现策略见 [provisioning.md](./provisioning.md)。

---

## 关键设计决策（已确认）

| 编号 | 决策 | 结论 |
|------|------|------|
| D1 | 侧栏菜单组织 | **(b)** 折叠父菜单 "TailScale"（在 `openclaw` 分组下），子项：概览/设备/Auth Keys/ACL/DNS/设置 |
| D2 | 方式 A 的 sudo 策略 | **a/b/c 三种全部支持**：root 用户 / NOPASSWD sudo / 运行时输入 sudo 密码（不落盘） |
| D3 | admin 部署场景 | 内网/公网双模式 + **新增方式 C**：浏览器下载脚本文件（人工传输） |
| D4 | Tailnet 名称 | 支持 `-`（默认）与全名（如 `user@github`），首次引导中提示用户如何查询 |
| D5 | Auth Key 明文策略 | 创建后仅一次性展示；关闭模态框即清空 DB 中的 `raw_key_enc` 字段 |
| D6 | ACL 编辑器 | Monaco Editor（HuJSON 走 JSONC 模式 + 自定义 lint） |
| D7 | 设备自动关联 | 严格走 `provision token` 匹配；不支持按 hostname 模糊匹配（防误绑） |
| D8 | 脚本支持 OS | Linux + macOS；不支持 Windows Server |
| D9 | TS SSH 连接模式 | `ssh2` 直连 Tailscale IP；admin 机**不**要求自身加入 Tailnet |

---

## 文档索引

| 文档 | 说明 |
|------|------|
| [concepts.md](./concepts.md) | TailScale 核心概念扫盲（面向新手） |
| [implementation-plan.md](./implementation-plan.md) | 分 7 期的实现计划（带进度标记） |
| [database.md](./database.md) | PostgreSQL 表结构与索引设计 |
| [api.md](./api.md) | 后端 REST API 接口参考 |
| [frontend.md](./frontend.md) | 前端页面与组件设计 |
| [provisioning.md](./provisioning.md) | 三种接入方式详细时序与脚本模板 |
| [security.md](./security.md) | 安全风险、凭证管理、审计策略 |

---

## 快速开始（开发准备）

```bash
# 1. 获取 Tailscale API Key
# 访问 https://login.tailscale.com/admin/settings/keys 生成一个 API access token
# Personal 账号支持生成 90 天有效期的 access token

# 2. 查询 Tailnet 名称
# 访问 https://login.tailscale.com/admin/settings/general
# 记下 "Tailnet name" 字段，Personal 账号通常为 user@github / user@gmail.com

# 3. 在 admin 后端的 .env 中新增
#    （API Key 不放 .env，首次启动后由 admin 前端 Settings 页输入并加密入库）
ADMIN_PUBLIC_BASE_URL=https://admin.example.com
# 若内网开发留空，方式 B 的 install.sh URL 会自动退化为内网 IP

# 4. 首次启动 admin，进入 TailScale → 设置，输入 tailnet + API Key 并验证
```
