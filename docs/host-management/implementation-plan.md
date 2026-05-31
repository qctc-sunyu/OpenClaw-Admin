# 主机管理模块 — 实现计划

> 进度标记说明：`- [ ]` = 待实现，`- [x]` = 已完成
>
> 每完成一个步骤后，将对应的 `[ ]` 改为 `[x]`，并在后面注明完成日期。

---

## Phase 1：MVP — 主机管理核心功能

**目标**：能够增删改查主机、测试 SSH 连接、查看系统信息、操作 Web 终端、记录审计日志。

### Step 1.1 — 后端基础设施

- [ ] **1.1.1** 安装 `pg` 依赖：`npm install pg`
- [ ] **1.1.2** 新建 `server/hosts/` 目录
- [ ] **1.1.3** 实现 `server/hosts/db.js`：PostgreSQL 连接池（读取 PG_* 环境变量）
- [ ] **1.1.4** 实现 `server/hosts/migrate.js`：迁移管理器，自动创建 `schema_migrations` 表并按版本顺序执行迁移
- [ ] **1.1.5** 编写迁移 `v001_create_hosts`：创建 `hosts` 表及索引
- [ ] **1.1.6** 编写迁移 `v002_create_audit_logs`：创建 `host_audit_logs` 表及索引
- [ ] **1.1.7** 更新 `.env.example`：新增 `PG_HOST`、`PG_PORT`、`PG_USER`、`PG_PASSWORD`、`PG_DATABASE`、`HOST_ENCRYPTION_KEY` 六个变量

### Step 1.2 — 凭证加密模块

- [ ] **1.2.1** 实现 `server/hosts/crypto.js`：基于 Node.js `crypto` 模块的 AES-256-GCM `encryptField` / `decryptField` 函数
- [ ] **1.2.2** 实现启动时密钥自动生成逻辑：若 `HOST_ENCRYPTION_KEY` 未配置，自动生成 32 字节密钥并写入 `.env`，日志提示用户备份

### Step 1.3 — SSH 连接管理器

- [ ] **1.3.1** 实现 `server/hosts/ssh-manager.js`：
  - 支持 `password` 和 `privateKey` 两种认证方式
  - 连接超时 30 秒
  - 暴露 `connect(hostConfig)` — 建立连接，返回 `ssh2.Client` 实例
  - 暴露 `exec(client, command)` — 执行命令，返回 stdout/stderr
  - 暴露 `disconnect(client)` — 断开连接

### Step 1.4 — 主机数据访问层

- [ ] **1.4.1** 实现 `server/hosts/repository.js`：
  - `listHosts(params)` — 支持分页、模糊搜索、按 group/tag/status 过滤
  - `getHost(id)` — 查询单条（含加密字段，内部解密后使用）
  - `createHost(data)` — 加密密码/私钥后插入
  - `updateHost(id, data)` — 空字符串字段保持原值不覆盖
  - `deleteHost(id)` — 删除记录（数据库级联删除审计日志）
  - `updateHostStatus(id, status, error?)` — 更新连接状态字段

### Step 1.5 — 审计日志

- [ ] **1.5.1** 实现 `server/hosts/audit.js`：
  - `writeAuditLog(hostId, action, actor, detail, status, error?)` — 插入 `host_audit_logs` 表
  - `listAuditLogs(hostId, params)` — 分页查询

### Step 1.6 — 后端路由

- [ ] **1.6.1** 实现 `server/hosts/index.js`，挂载以下路由：
  - `GET  /api/hosts` — 主机列表
  - `POST /api/hosts` — 创建主机
  - `GET  /api/hosts/:id` — 主机详情
  - `PUT  /api/hosts/:id` — 更新主机
  - `DELETE /api/hosts/:id` — 删除主机
  - `POST /api/hosts/test` — 临时配置连接测试（保存前预检）
  - `POST /api/hosts/:id/test` — 已保存主机连接测试
  - `GET  /api/hosts/:id/system` — 获取系统信息
  - `GET  /api/hosts/:id/audit` — 审计日志分页
- [ ] **1.6.2** 在 `server/index.js` 中引入并注册：`app.use('/api/hosts', requireAuth, hostsRouter)`
- [ ] **1.6.3** 在 `server/index.js` 启动逻辑中调用 `runMigrations()` 执行数据库迁移

### Step 1.7 — Web 终端后端

- [ ] **1.7.1** 在 `server/hosts/index.js` 中新增终端路由：
  - `POST   /api/hosts/:id/terminal/open` — 创建 SSH shell 会话，返回 `sessionId`
  - `GET    /api/hosts/terminal/:sessionId/stream` — SSE 终端输出流
  - `POST   /api/hosts/terminal/:sessionId/input` — 写入用户输入
  - `POST   /api/hosts/terminal/:sessionId/resize` — 调整终端尺寸
  - `DELETE /api/hosts/terminal/:sessionId` — 关闭会话
  - `POST   /api/hosts/terminal/:sessionId/heartbeat` — 心跳保活
- [ ] **1.7.2** 实现终端会话管理：Map 存储 `{ sshClient, channel, sseRes }`，空闲 30 分钟自动回收

### Step 1.8 — 前端类型与 API 层

- [ ] **1.8.1** 新建 `src/types/host.ts`：完整类型定义（`HostRecord`、`HostFormData`、`HostSystemInfo`、`HostAuditLog`）
- [ ] **1.8.2** 新建 `src/api/hosts.ts`：封装所有后端接口调用（CRUD、连接测试、系统信息、审计日志、终端会话）

### Step 1.9 — 前端状态管理

- [ ] **1.9.1** 新建 `src/stores/host.ts`：Pinia store，管理主机列表、CRUD、连接测试

### Step 1.10 — 前端基础组件

- [ ] **1.10.1** 新建 `src/views/hosts/components/HostStatusBadge.vue`：状态徽标（online 绿色脉冲 / offline 灰色 / unknown 黄色）
- [ ] **1.10.2** 新建 `src/views/hosts/components/HostAuthTypeTag.vue`：认证方式标签（密码认证 / 密钥认证）

### Step 1.11 — 主机列表页

- [ ] **1.11.1** 新建 `src/views/hosts/HostsPage.vue`：主机列表，支持搜索/过滤/分页，操作列含连接测试、编辑、详情、删除
- [ ] **1.11.2** 新建 `src/views/hosts/HostFormDrawer.vue`：新增/编辑抽屉，含连接测试按钮；密码/私钥编辑时占位提示「留空保持原值」

### Step 1.12 — 主机详情页

- [ ] **1.12.1** 新建 `src/views/hosts/HostDetailPage.vue`：详情容器，使用 `n-tabs` 切换 Tab
- [ ] **1.12.2** 新建 `src/views/hosts/HostOverviewTab.vue`：系统信息卡片 + 刷新按钮
- [ ] **1.12.3** 新建 `src/views/hosts/HostAuditTab.vue`：审计日志分页表格，支持 action/status 过滤

### Step 1.13 — Web 终端 Tab

- [ ] **1.13.1** 新建 `src/composables/useHostTerminal.ts`：封装终端会话生命周期（open/stream/input/resize/close/heartbeat）
- [ ] **1.13.2** 新建 `src/views/hosts/HostTerminalTab.vue`：嵌入 xterm，复用项目已有 `@xterm/xterm` 集成模式

### Step 1.14 — 路由注册

- [ ] **1.14.1** 在 `src/router/routes.ts` 中新增 `hosts` 和 `hosts/:id` 两条路由（`meta.gateway: 'host'`）
- [ ] **1.14.2** 在侧边栏/导航配置中新增「主机管理」菜单项（`ServerOutline` 图标）
- [ ] **1.14.3** 新增 i18n 翻译键 `routes.hosts` / `routes.hostDetail`（中英文）

### Step 1.15 — Phase 1 验收标准

- [ ] **1.15.1** 能够创建、编辑、删除主机，列表正常显示
- [ ] **1.15.2** 密码/私钥加密存储，前端不回传明文，编辑时空值保持原值
- [ ] **1.15.3** 连接测试对 password / privateKey 两种认证方式均正常工作
- [ ] **1.15.4** 系统信息页正确显示 Linux 主机的发行版、内核、运行时间、CPU、内存等
- [ ] **1.15.5** Web 终端可正常输入输出，页面关闭后 SSH 会话释放
- [ ] **1.15.6** 所有写操作与连接事件正确写入审计日志
- [ ] **1.15.7** 未配置 `HOST_ENCRYPTION_KEY` 时，启动自动生成并日志提示备份

---

## Phase 2：实时监控与进程管理

**目标**：实时采集并展示远程主机的资源状态，支持进程查看与管理。

### Step 2.1 — 指标采集后端

- [ ] **2.1.1** 编写迁移 `v003_create_metrics`：创建 `host_metrics` 表及索引
- [ ] **2.1.2** 实现 `server/hosts/metrics.js`：
  - 一次 SSH exec 组合采集 CPU/内存/磁盘/负载/网络
  - 支持 Linux（top/free/df/proc）和 macOS（sysctl/vm_stat）两个分支
  - 解析为 `HostMetricsSnapshot` 对象，写入 `host_metrics` 表
- [ ] **2.1.3** 实现 `server/hosts/monitor.js`：轮询调度器
  - 无前端订阅时停止采集（节省 SSH 连接资源）
  - 默认间隔 10 秒（可通过 `HOST_MONITOR_INTERVAL` 环境变量配置）
  - 采集后通过 SSE 广播给订阅该主机的所有前端连接
- [ ] **2.1.4** 在 `server/hosts/index.js` 新增：
  - `GET /api/hosts/:id/metrics/latest`
  - `GET /api/hosts/:id/metrics/history?range=1h`
  - `GET /api/hosts/:id/events`（SSE 实时流）
- [ ] **2.1.5** 实现旧数据定时清理：每小时删除超过 24 小时的 `host_metrics` 记录

### Step 2.2 — 进程管理后端

- [ ] **2.2.1** 新增路由：
  - `GET  /api/hosts/:id/processes`：远程执行 `ps aux` 并解析
  - `POST /api/hosts/:id/processes/:pid/kill`：发送信号，写审计日志

### Step 2.3 — ECharts 引入

- [ ] **2.3.1** 安装依赖：`npm install echarts`
- [ ] **2.3.2** 新建 `src/views/hosts/components/MetricLineChart.vue`：ECharts 折线图封装，按需引入减少 bundle 体积
- [ ] **2.3.3** 新建 `src/views/hosts/components/MetricGaugeCard.vue`：当前值 + 进度条 + 数值展示

### Step 2.4 — 监控前端

- [ ] **2.4.1** 新建 `src/stores/host-monitor.ts`：订阅 SSE 流，维护历史数据环形缓冲（最近 60 点）
- [ ] **2.4.2** 在 `src/types/host.ts` 中补充 `HostMetricsSnapshot` 类型
- [ ] **2.4.3** 新建 `src/views/hosts/HostMonitorTab.vue`：ECharts 实时折线图（CPU/内存/磁盘/负载），进入订阅，离开取消
- [ ] **2.4.4** 更新 `HostOverviewTab.vue`：新增当前 CPU/内存/磁盘指标卡片区域
- [ ] **2.4.5** 新建 `src/views/hosts/HostProcessesTab.vue`：进程表格（按 CPU 排序），集成 kill 确认对话框
- [ ] **2.4.6** 更新 `HostDetailPage.vue`：追加「监控」「进程」两个 Tab

### Step 2.5 — Phase 2 验收标准

- [ ] **2.5.1** 监控 Tab 实时刷新，折线图随时间滚动
- [ ] **2.5.2** 页面离开后 SSE 连接关闭，后端停止对该主机的采集轮询
- [ ] **2.5.3** 进程列表按 CPU 排序，kill 操作写入审计日志
- [ ] **2.5.4** 指标历史按 1h/6h/24h 正确返回
- [ ] **2.5.5** 超过 24 小时的指标数据被自动清理

---

## Phase 3：SFTP 文件浏览与脚本库

**目标**：支持远程文件管理和批量脚本执行。

### Step 3.1 — SFTP 后端

- [ ] **3.1.1** 在 `server/hosts/ssh-manager.js` 中扩展 SFTP 能力（`ssh2.Client.sftp()`）
- [ ] **3.1.2** 在 `server/hosts/index.js` 新增 SFTP 路由：
  - `GET    /api/hosts/:id/files` — 列目录
  - `GET    /api/hosts/:id/files/content` — 读取文件内容
  - `POST   /api/hosts/:id/files/upload` — 上传（multipart）
  - `POST   /api/hosts/:id/files/mkdir` — 创建目录
  - `DELETE /api/hosts/:id/files` — 删除文件/目录
  - `POST   /api/hosts/:id/files/rename` — 重命名
  - `GET    /api/hosts/:id/files/download` — 下载文件

### Step 3.2 — 脚本库后端

- [ ] **3.2.1** 编写迁移 `v004_create_scripts`：创建 `host_scripts` 表
- [ ] **3.2.2** 新增脚本库 CRUD 路由
- [ ] **3.2.3** 实现 `POST /api/hosts/:id/exec`：执行脚本，返回输出，写审计日志

### Step 3.3 — SFTP 前端

- [ ] **3.3.1** 新建 `src/views/hosts/HostFilesTab.vue`：参考 `HermesFilesPage.vue` 的双栏布局（目录树 + 文件列表）
- [ ] **3.3.2** 支持路径面包屑、文件上传拖拽、文本文件内联预览

### Step 3.4 — 脚本库前端

- [ ] **3.4.1** 新建脚本库管理页/抽屉：脚本 CRUD + 标签管理
- [ ] **3.4.2** 在主机详情页新增「执行脚本」入口：选择脚本 → 确认 → 实时输出展示

### Step 3.5 — Phase 3 验收标准

- [ ] **3.5.1** SFTP 可浏览目录、上传下载、创建/删除/重命名
- [ ] **3.5.2** 脚本执行结果实时展示，操作写入审计日志
- [ ] **3.5.3** 所有文件操作写入 `sftp_read` / `sftp_write` 审计日志

---

## Phase 4：扩展功能

### Step 4.1 — 导入/导出

- [ ] **4.1.1** 支持 CSV / JSON 格式导出主机清单（密码/私钥字段脱敏）
- [ ] **4.1.2** 支持从 CSV / JSON 批量导入主机

### Step 4.2 — 跳板机（ProxyJump）

- [ ] **4.2.1** `hosts` 表新增 `bastion_host_id` 字段（引用另一条主机记录）
- [ ] **4.2.2** 在 `ssh-manager.js` 中实现 ProxyJump：先连 bastion，再通过 `forwardOut` 连目标
- [ ] **4.2.3** 表单新增「通过跳板机连接」选项及跳板机选择器

### Step 4.3 — 与 OpenClaw 实例绑定

- [ ] **4.3.1** `hosts` 表新增 `openclaw_instance_id` 字段
- [ ] **4.3.2** 主机详情页展示绑定的 OpenClaw 实例信息（状态、版本）
- [ ] **4.3.3** 为「一键部署」模块提供主机选择接口

### Step 4.4 — 告警阈值

- [ ] **4.4.1** `hosts` 表新增 `alert_thresholds` JSONB 字段（如 `{"cpu":80,"mem":90,"disk":90}`）
- [ ] **4.4.2** 监控模块检测到指标超阈值时，SSE 推送 `alert` 事件
- [ ] **4.4.3** 前端展示告警通知

---

## 新增依赖清单

| 依赖 | 版本 | 用途 | 引入阶段 |
|------|------|------|---------|
| `pg` | ^8.x | PostgreSQL 驱动 | Phase 1 |
| `echarts` | ^5.x | 监控图表 | Phase 2 |

其余所需依赖（`ssh2`、`uuid`、`express`、`@xterm/xterm` 等）项目中均已安装，直接复用。

---

## 风险备忘

| 风险 | 缓解措施 |
|------|---------|
| `HOST_ENCRYPTION_KEY` 丢失导致历史数据无法解密 | 启动时日志高亮提示备份；提供清空敏感字段的重置命令 |
| SSH 长连接内存泄漏 | 空闲 30 分钟自动回收；进程退出时统一 disconnect |
| 不同发行版命令输出格式差异 | 采集器与 parser 分离，针对 Ubuntu/CentOS/Alpine/macOS 编写解析测试 |
| 大量主机同时轮询压垮后端 | 仅对有前端订阅的主机采集，总并发上限 20 |
| PostgreSQL 容器未启动 | 启动时连接失败给出明确错误，hosts 模块降级，其他模块继续正常工作 |
