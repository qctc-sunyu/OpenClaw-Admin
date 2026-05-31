# 主机管理模块 — 概览

## 功能定位

主机管理模块（Host Management）是 OpenClaw-Admin 系统中独立的远程服务器运维子系统。
它允许用户通过 Web 界面统一管理多台 Linux/Unix 服务器，涵盖配置存储、实时状态监控、
Web SSH 终端操作和完整的操作审计。

该模块与现有 OpenClaw / Hermes 两个网关模块并列，并为后续"一键部署 OpenClaw"与
"TailScale 网络管理"两个规划模块奠定基础。

---

## 功能模块规划

| 模块 | 阶段 | 说明 |
|------|------|------|
| 主机 CRUD + 连接测试 | Phase 1 | 增删改查、SSH 连接校验 |
| 系统信息采集 | Phase 1 | uname、发行版、运行时间、CPU/内存概览 |
| Web SSH 终端 | Phase 1 | 浏览器内直接操控远程主机 |
| 审计日志 | Phase 1 | 记录所有操作行为，合规要求 |
| 实时资源监控 | Phase 2 | CPU/内存/磁盘/负载时序图（ECharts）|
| 进程管理 | Phase 2 | 进程列表、排序、强制结束 |
| SFTP 文件浏览 | Phase 3 | 浏览、上传、下载远程文件 |
| 脚本库 + 批量执行 | Phase 3 | 常用运维脚本一键分发 |
| 告警阈值 | Phase 3 | CPU/磁盘超阈值前端通知 |
| 导入 / 导出 | Phase 4 | CSV/JSON 批量迁移主机清单 |
| 与 OpenClaw 实例绑定 | Phase 4 | 打通一键部署模块 |
| 跳板机（ProxyJump）| Phase 4 | 内网主机经堡垒机连接 |

---

## 技术选型

| 层次 | 技术 | 说明 |
|------|------|------|
| 前端框架 | Vue 3 + TypeScript | Composition API + `<script setup>` |
| UI 组件 | Naive UI | 与项目现有组件保持一致 |
| 图表库 | ECharts 5 | 监控图表（Phase 2 引入） |
| 状态管理 | Pinia | `src/stores/host.ts` |
| 后端框架 | Express.js | 与现有 BFF 统一 |
| 数据库 | PostgreSQL 17.6 | 独立于现有 SQLite（向后兼容）|
| PG 驱动 | pg（node-postgres）| 异步 API，连接池 |
| SSH 连接 | ssh2 | 项目已有依赖，直接复用 |
| 数据加密 | Node.js `crypto` AES-256-GCM | 密码/私钥字段级加密 |

### 为什么新模块使用 PostgreSQL？

- 现有 SQLite 表（scenarios、tasks、backup_records）**保持不变**，不影响已有功能。
- 主机管理对并发写入（多主机同时上报指标）的需求 SQLite WAL 模式难以胜任。
- PostgreSQL 的 JSONB、分区表、强约束有利于后续扩展（指标历史、审计归档）。

### 关于凭证加密（问题 4 的解释）

SSH 密码和私钥属于高度敏感数据。如果明文写入数据库，任何能访问数据库的人都能看到。
方案：在写入前用 **AES-256-GCM** 算法加密，密钥存放在 `.env` 的 `HOST_ENCRYPTION_KEY`
变量中（32 字节，Base64 编码）。

- 如果 `.env` 中未配置此变量，服务启动时**自动生成**并写入 `.env`，同时在日志中提示备份。
- 每条记录使用独立随机 IV，避免相同密码产生相同密文。
- 前端 API 返回时，密码/私钥字段**永远不回传**，仅返回 `hasPassword: true` 等布尔占位。

---

## 文档索引

| 文档 | 说明 |
|------|------|
| [implementation-plan.md](./implementation-plan.md) | 各阶段实现计划（带进度标记）|
| [database.md](./database.md) | PostgreSQL 表结构与索引设计 |
| [api.md](./api.md) | 后端 REST API 接口参考 |
| [frontend.md](./frontend.md) | 前端页面与组件设计 |

---

## 快速开始（开发环境）

```bash
# 1. 确认 PostgreSQL 容器运行
docker ps --filter name=postgres-17.6

# 2. 配置环境变量（参照 .env.example 中新增的 PG 相关变量）
cp .env.example .env
# 编辑 .env，填写 PG_HOST / PG_PORT / PG_USER / PG_PASSWORD / PG_DATABASE

# 3. 启动服务（首次启动自动执行数据库迁移）
npm run dev:all
```
