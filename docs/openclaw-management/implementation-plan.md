# 实施计划

本文件列出分阶段任务清单、依赖关系、验收标准与风险登记。开发按 Phase 顺序推进,每个 Phase 完成后先验收再进入下一个。

## 里程碑概览

| Phase | 主题 | 主要产出 | 预计 | 依赖 |
|-------|------|---------|------|------|
| P1 | 数据与 API 骨架 | 4 张表 + 迁移 + CRUD + 鉴权 | 1 天 | 无 |
| P2 | 部署执行层 | ssh-runner、wrapper、env-builder、stages 解析 | 2 天 | P1 |
| P3 | SSE 部署流 | sse-bus、`/deploy/stream`、前端日志面板 | 1 天 | P2 |
| P4 | 部署向导 UI | 列表页、向导抽屉、详情页骨架 | 2 天 | P1/P3 |
| P5 | 运维动作 | restart/update/uninstall/backup/doctor/health | 2 天 | P2/P4 |
| P6 | 健康轮询 & 状态同步 | poller、SSE `instance.health` 广播 | 1 天 | P5 |
| P7 | 审计与日志回放 | 审计扩展、`InstanceLogsTab` | 0.5 天 | P5 |
| P8 | 验收测试 + 文档收尾 | E2E、文档对齐代码、更新 CLAUDE.md | 1 天 | 全部 |

总计约 10–11 人天。

## Phase 1 — 数据与 API 骨架

### 任务

- [ ] P1.1 新建 `server/openclaw/migrate.js`,创建 4 张表(`openclaw_instances` / `openclaw_deployments` / `openclaw_deployment_events` / `openclaw_backups`);复用 `server/hosts/db.js` 的 pg 连接池。
- [ ] P1.2 新建 `server/openclaw/repository.js`,实现 instances CRUD + deployments 生命周期方法;所有时间用 `timestamptz`,字符串日期用 `toISOString()`。
- [ ] P1.3 新建 `server/openclaw/crypto.js`(薄封装,直接复用 `server/hosts/crypto.js` 的 `encrypt`/`decrypt`)。
- [ ] P1.4 新建 `server/openclaw/audit.js`,追加 action 常量(`openclaw_deploy_start`、`openclaw_deploy_succeed`、`openclaw_deploy_fail`、`openclaw_restart`、`openclaw_update`、`openclaw_uninstall`、`openclaw_backup`),审计写入 `host_audit_logs`(复用)。
- [ ] P1.5 新建 `server/openclaw/index.js`,挂载 Express Router,实现 `/api/openclaw-instances` 的 7 个只读端点(list/get/config/deployments/deployments/:id/events/backups)。
- [ ] P1.6 在 `server/index.js` 里 `app.use('/api/openclaw-instances', openclawRouter)`。
- [ ] P1.7 前端:`src/api/types/openclaw-instance.ts`(TS 接口)+ `src/api/openclaw-instances.ts`(HTTP client)+ `src/stores/openclawInstance.ts`(Pinia store,只读方法齐全)。

### 验收

- `curl -H 'Cookie: admin=...' http://localhost:3000/api/openclaw-instances` 返回 `{items:[], total:0}`。
- PgAdmin/psql 看到 4 张新表 + 索引。
- 重启 Admin,迁移幂等(不报重复建表)。
- TypeScript `npm run build` 通过。

## Phase 2 — 部署执行层

### 任务

- [ ] P2.1 新建 `server/openclaw/deployer/ssh-runner.js`:基于 `hosts/ssh-manager.js` 暴露 `execStream(hostId, { script, env, timeoutMs })`,返回 `{ pid, stdout$, stderr$, exit$ }`。
- [ ] P2.2 新建 `server/openclaw/deployer/env-builder.js`:根据 instance 行与解密凭据生成 wrapper 所需的 `export` 语句块和 onboard flag 片段;包含 shell 安全引用 (`shell-quote` 或手写 `'…'` 转义);单测覆盖 7 种 provider。
- [ ] P2.3 新建 `server/openclaw/deployer/install-script.js`:wrapper 模板,作为字符串常量(heredoc 注释块),接受占位符并用 `Function('return \`…\`')` 或简单 `String.prototype.replace` 替换。
- [ ] P2.4 新建 `server/openclaw/deployer/stages.js`:行解析器,识别 `::stage::<name>`、`::error::<code>`、`::meta::<key>::<val>`,输出结构化事件。单测覆盖多行粘连/部分读、非 ASCII、空行。
- [ ] P2.5 新建 `server/openclaw/deployer/session.js`:Deployment 状态机,驱动 preflight → download → install → configure → verify 序列;负责超时、取消、清理。
- [ ] P2.6 新增 `/api/openclaw-instances/deploy` POST 端点(非流式),返回 `{instanceId, deploymentId, sseSession}`。

### 验收

- 单测:env-builder 的 7 条金样本全部通过。
- 集成测试:用 `docker-compose` 起一个 `ubuntu:22.04` + openssh,从一台本机 Admin 发起部署,最终远端装出 openclaw 且 `openclaw --version` 可执行。
- 取消能力:部署进行中 kill 信号下发后 5s 内远端进程树清理。

### 风险

| 风险 | 缓解 |
|------|------|
| OpenSSH 默认不转发 `LC_*` 以外的 env | 全部通过 wrapper stdin 传导,不依赖 SSH env 转发 |
| `install.sh` 内部使用 `gum` 交互 | 我们显式 `OPENCLAW_NO_PROMPT=1` 且 stdin 不是 TTY,脚本自动非交互 |
| apt/dnf 需要 sudo | 官方脚本在需要时会触发 sudo;若 SSH 用户不是 root 且无 NOPASSWD,部署会卡住 → 前置校验检测 `sudo -n true` |

## Phase 3 — SSE 部署流

### 任务

- [ ] P3.1 新建 `server/openclaw/sse-bus.js`:一次性 session token → deploymentId 的映射,15 分钟 TTL,绑定来源 IP。
- [ ] P3.2 新增 `GET /api/openclaw-instances/deploy/stream?session=<token>`:打开 EventSource,订阅 deployment 事件,把 deployer 事件流转成 SSE。
- [ ] P3.3 事件到库:所有 SSE 事件**双写**到 `openclaw_deployment_events`,便于离线回放。
- [ ] P3.4 前端 composable `useDeploymentStream.ts`:封装 EventSource、断线重连、事件类型分发。
- [ ] P3.5 前端组件 `OpsConsole.vue`:行缓冲 + xterm 风格着色 + "跳到底部"锚定;复用 `HostTerminalTab.vue` 的配色。

### 验收

- 同时两个浏览器打开同一部署详情页,都能看到相同的实时日志。
- 页面刷新后继续接收后续日志(通过历史事件重放 + 新事件订阅拼接)。
- 日志总量 > 10000 行时前端 UI 不卡顿(虚拟滚动或行截断)。

## Phase 4 — 部署向导 UI

### 任务

- [ ] P4.1 `src/router/routes.ts` 插入 `OpenClawInstances` 列表路由和 `OpenClawInstanceDetail` 详情路由。
- [ ] P4.2 `AppSidebar.vue` 增加图标 `CubeOutline` + titleKey;i18n 文案 zh-CN/en-US 补齐。
- [ ] P4.3 `OpenClawInstancesPage.vue`:表格列(名称/主机/版本/通道/绑定/状态/最近健康/操作),每行提供"详情/重启/升级/备份/卸载"。
- [ ] P4.4 `DeployWizardDrawer.vue`:4 步 naive-ui Steps 组件,字段校验用 Zod 或 naive `useForm`,Provider 切换切换字段组。
- [ ] P4.5 `OpenClawInstanceDetailPage.vue`:顶部 Header(实例名 + 主机 + 状态)+ NTabs(概览/配置/运维/备份/日志)+ 底部 `OpsConsole` 抽屉(默认收起)。
- [ ] P4.6 `InstanceOverviewTab.vue`:展示版本、通道、Gateway URL、绑定、认证模式、TailScale 暴露、workspace、stateDir、最近健康;与 `HostOverviewTab.vue` 相同的卡片网格风格。

### 验收

- 从列表页发起部署 → 流程完整 → 进入详情页看到绿色 `running` badge。
- 在 `HostDetailPage.vue` 的"概览"Tab 追加一个"OpenClaw 实例"卡片,链接到本模块详情;保证两模块相互发现。
- 主机 TailScale 离线时,在向导 Step 1 只显示在线主机且标明原因。
- TypeScript `npm run build` 通过。

## Phase 5 — 运维动作

### 任务

- [ ] P5.1 `server/openclaw/ops/gateway-control.js`:封装 `openclaw gateway start|stop|restart|install|uninstall --json`,统一返回 `{ok, service, runtime, error?}`。
- [ ] P5.2 `server/openclaw/ops/update.js`:`openclaw update --channel <x> --json`,超时 1200s,SSE 流 stdout;成功后更新 instance 的 version 列。
- [ ] P5.3 `server/openclaw/ops/uninstall.js`:支持 3 个强度 `service` / `state+workspace` / `all`,对应 CLI flag;`all` 强制确认二次弹窗。
- [ ] P5.4 `server/openclaw/ops/backup.js`:远端 `openclaw backup create --output /tmp/oc-bk-<ts> --json`,再通过 SFTP 拉到 Admin `backups/openclaw/<instanceId>/<ts>.tar.gz`,记录 `openclaw_backups` 行。
- [ ] P5.5 `server/openclaw/ops/doctor.js`:`openclaw doctor --non-interactive --json`(可选 `--fix`),解析 JSON 填"健康建议"列表。
- [ ] P5.6 `server/openclaw/ops/health.js`:SSH 调 `openclaw health --json --timeout 3000`,解析 `ok`/`warnings`。
- [ ] P5.7 新增 6 个 POST 端点:`/action/:op`,`op ∈ {restart, update, uninstall, backup, doctor, repair}`,统一返回 `{sseSession, opId}`。
- [ ] P5.8 前端 `InstanceOpsTab.vue`:每个动作一张卡片,含动作按钮 + 当前参数 + 历史结果;点击后在 `OpsConsole` 展示实时日志。
- [ ] P5.9 前端 `InstanceBackupsTab.vue`:表格(时间/大小/校验和/操作),操作列提供"下载"(从 Admin 后端代理)与"删除"。

### 验收

- 每个动作从 UI 触发后在 10s 内看到第一行 stdout。
- `update --channel beta` 后,version 列自动刷新(通过 `openclaw --version` 探测)。
- `backup create` 产出的 tar.gz 可在 Admin 本地 `tar -tzf` 验证完整。
- `uninstall --all` 后实例 status=`uninstalled`,列表页给出"归档/永久删除"二选一。

### 风险

| 风险 | 缓解 |
|------|------|
| `update` 在 dev 通道走 git rebase,在 dirty worktree 会失败 | 文档明示"仅 stable/beta 支持一键";dev 通道 UI 降级为显示命令让用户手动跑 |
| `backup create` 未压缩 workspace 可能 > 1GB | 备份前 `df -h` 检查,<5GB 才允许触发;UI 显示预估大小 |
| `uninstall --all` 删完后 Admin 仍有 Gateway WS 连接(若被设为默认) | 先触发"取消设为默认" → 再 `uninstall`;Admin 感知 WS close 后不重连 |

## Phase 6 — 健康轮询 & 状态同步

### 任务

- [ ] P6.1 `server/openclaw/poller.js`:每 30s 取所有 `status IN ('running','stopped')` 的实例,批量(并发 5)调 `openclaw health`;连续 3 次失败 → status=`stopped`;单次成功 → status=`running`。
- [ ] P6.2 详情页打开时,前端发 `/observe` 端点把该实例加到"快轮询"集合(5s);页面关闭后退出集合。
- [ ] P6.3 SSE 全局广播通道:所有客户端订阅 `/api/openclaw-instances/events`,接收 `instance.health`、`instance.status-changed`。
- [ ] P6.4 `OpenClawInstancesPage.vue` 订阅广播,status badge 实时更新。

### 验收

- 手动 `systemctl --user stop openclaw-gateway` 后 90s 内 UI 看到 `stopped`。
- 恢复后 30s 内 UI 回到 `running`。
- Admin 重启后轮询继续工作,不产生重复记录。

## Phase 7 — 审计与日志回放

### 任务

- [ ] P7.1 所有运维动作入口写 `host_audit_logs`(action、operator、host_id、meta JSON)。
- [ ] P7.2 `InstanceLogsTab.vue`:按时间倒序列出 deployment + ops 记录,点击展开完整 event stream(从 `openclaw_deployment_events` / 等表重放)。
- [ ] P7.3 列表过滤:按 stage、status、operator、日期区间。

### 验收

- 每次部署/运维后在 `HostDetailPage.vue` 的审计 Tab 也能看到对应 action。
- 从"日志"Tab 的某条失败记录一路下钻,能看到当时的 stderr 原文。

## Phase 8 — 验收与收尾

### 任务

- [ ] P8.1 端到端测试脚本(Playwright):新建主机(mock)→ 手动标记 TailScale 在线 → 发起部署到 docker container → 完成 → 重启 → 备份 → 卸载。
- [ ] P8.2 README、architecture、deployment-flow、api、database、frontend 文档与代码最终对齐(补字段名变更、补实际的 SSE payload)。
- [ ] P8.3 在根 `CLAUDE.md` 的"功能模块规划"表中把"一键部署"改为 ✅ 已实现,并追加"OpenClaw 管理"行指向本目录。
- [ ] P8.4 运行 `npm run build` 无警告;手动跑过所有 6 种 provider 的部署一遍。

## 跨 Phase 风险登记

| 风险 | 级别 | 缓解 |
|------|------|------|
| `openclaw.ai/install.sh` 可用性(域名解析、公网可达) | HIGH | 部署前 preflight 阶段 `curl -fsI https://openclaw.ai/install.sh` 失败时直接中止并给出原因 |
| OpenClaw CLI 版本快速演进导致 flag 失效 | MEDIUM | 所有 CLI 调用都加 `--json`,解析容错;CI 添加"已知好"版本矩阵冒烟测试 |
| 凭据泄露(日志、审计、前端) | HIGH | 统一 redact 中间件:在写 event 到库前、在 SSE 推送给前端前都过一层 `redact([ANTHROPIC_API_KEY, OPENAI_API_KEY, ...])` |
| 并发部署打爆 Admin(SSH 会话池) | MEDIUM | 全局并发上限 5;超过入队列;UI 显示"排队中" |
| Node 主版本要求 22.14+,客户主机老旧 | MEDIUM | install.sh 会自动装 Node,但老 glibc(如 CentOS 7)不支持 Node 24;前端 preflight 读 `/etc/os-release` 提示 |

## 完成定义(DoD)

- 所有 P1–P7 任务复选框打勾。
- `npm run dev:all` 后能走完"新增主机 → 接入 TailScale → 部署 OpenClaw → 设为默认 → 在原有 Chat 页面发出一条消息"的完整链路。
- `docs/openclaw-management/*.md` 与代码一致,且被新同事阅读后能独立复现整个流程。
- CLAUDE.md 已更新模块状态。
