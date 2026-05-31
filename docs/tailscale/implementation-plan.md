# TailScale 模块 — 实施计划

> 进度标记说明：`- ⬜` = 待实现，`- ✅` = 已完成

> 相关文档：
> - [README.md](./README.md) — 模块概览
> - [concepts.md](./concepts.md) — 新手概念扫盲
> - [database.md](./database.md) — 表结构
> - [api.md](./api.md) — REST API
> - [frontend.md](./frontend.md) — 前端设计
> - [provisioning.md](./provisioning.md) — 主机接入流程
> - [security.md](./security.md) — 安全策略

---

## Phase 1：账号配置 + 设备只读浏览（MVP）

**目标**：用户能配置 Tailscale 凭证并看到自己的 Tailnet 中的设备列表与总览指标。

### Step 1.1 — 后端基础设施

- ✅ **1.1.1** 新建 `server/tailscale/` 目录 ✓ 2026-04-22
- ✅ **1.1.2** 实现 `server/tailscale/db.js`：`export { default as pool } from '../hosts/db.js'` ✓ 2026-04-22
- ✅ **1.1.3** 实现 `server/tailscale/migrate.js`：复用 `schema_migrations` 表 ✓ 2026-04-22
- ✅ **1.1.4** 迁移 `ts_v001_create_account` ✓ 2026-04-22
- ✅ **1.1.5** 实现 `server/tailscale/crypto.js`：`export { encryptField, decryptField } from '../hosts/crypto.js'` ✓ 2026-04-22
- ✅ **1.1.6** 实现 `server/tailscale/audit.js`：`writeAudit(action, operator, target, detail, status, error?, requestIp?)` ✓ 2026-04-22

### Step 1.2 — Tailscale HTTP 客户端

- ✅ **1.2.1** 实现 `server/tailscale/api-client.js`： ✓ 2026-04-22
  - `createClient({ baseUrl, apiKey, tailnet })`
  - 基础方法：`get`、`post`、`put`、`patch`、`delete`，统一 Bearer 认证
  - 错误处理：403 Feature not available → `UpgradeRequiredError`
  - 单飞 + 指数退避
- ✅ **1.2.2** 端点包装（Phase 1 只包 3 个）： ✓ 2026-04-22
  - `listDevices(params)` → `GET /tailnet/{t}/devices`
  - `getDevice(id)` → `GET /device/{id}`
  - `listAuthKeys()` → `GET /tailnet/{t}/keys`

### Step 1.3 — 数据访问层

- ✅ **1.3.1** 实现 `server/tailscale/repository/account.js`： ✓ 2026-04-22
  - `getAccount()`
  - `upsertAccount({ tailnet, apiKey, baseUrl })`（加密）
  - `setVerifiedAt()`
  - `deleteAccount()`

### Step 1.4 — 后端路由（只读）

- ✅ **1.4.1** 实现 `server/tailscale/index.js`： ✓ 2026-04-22
  - `GET /account`、`PUT /account`、`POST /account/verify`、`DELETE /account`
  - `GET /overview`
  - `GET /devices`、`GET /devices/:id`
- ✅ **1.4.2** 在 `server/index.js` 引入 `tailscaleRouter`，挂载 `/api/tailscale` ✓ 2026-04-22
- ✅ **1.4.3** 启动时顺序执行 `hosts/migrate.js` → `tailscale/migrate.js` ✓ 2026-04-22

### Step 1.5 — 前端数据层

- ✅ **1.5.1** 新增 `src/api/types/tailscale.ts`：`TailscaleAccount`、`TailscaleDevice`、`TailscaleOverview` 等类型 ✓ 2026-04-22
- ✅ **1.5.2** 新增 `src/api/tailscale.ts`：对应 Phase 1 的端点封装 ✓ 2026-04-22
- ✅ **1.5.3** 新增 `src/stores/tailscale.ts`：Pinia store ✓ 2026-04-22
- ✅ **1.5.4** 新增 `src/composables/useTailScaleDevices.ts`：带轮询的设备列表 hook（30s） ✓ 2026-04-22

### Step 1.6 — 前端页面（Phase 1 四页）

- ✅ **1.6.1** `src/views/tailscale/TailScaleSettingsPage.vue`：三步引导 + 已配置卡片 + 清空配置 ✓ 2026-04-22
- ✅ **1.6.2** `src/views/tailscale/TailScaleOverviewPage.vue`：4 张数字卡 + 最近接入 + 健康清单 ✓ 2026-04-22
- ✅ **1.6.3** `src/views/tailscale/TailScaleDevicesPage.vue`：列表 + 搜索/筛选 ✓ 2026-04-22
- ✅ **1.6.4** `src/views/tailscale/TailScaleDeviceDetailPage.vue`：基本信息 + 路由 Tab（Phase 1 只展示，不编辑） ✓ 2026-04-22
- ✅ **1.6.5** `components/ConceptHintCard.vue`、`DeviceTable.vue`（含 Device ID 列+复制）、`DeviceStatusTag.vue`、`UpgradeRequiredTip.vue` ✓ 2026-04-22

### Step 1.7 — 路由 + 侧栏 + i18n

- ✅ **1.7.1** `src/router/routes.ts` 追加 `tailscale` 折叠父菜单 + 7 个子路由（见 frontend.md §1.1） ✓ 2026-04-22
- ✅ **1.7.2** `src/components/layout/AppSidebar.vue` 支持 `meta.isGroup` 渲染折叠父菜单 ✓ 2026-04-22
- ✅ **1.7.3** `src/i18n/messages/zh-CN.ts` + `en-US.ts` 追加 `routes.tailscale*` 及 `tailscale.*` 命名空间（Phase 1 先加 overview/devices/settings） ✓ 2026-04-22

### Step 1.8 — 验收

- ⬜ **1.8.1** 未配置时进入 TailScale 任意子菜单自动重定向到 Settings
- ⬜ **1.8.2** 录入 tailnet + apiKey 后验证成功，凭证加密入库
- ⬜ **1.8.3** Devices 列表正确展示真实 tailnet 中的设备
- ⬜ **1.8.4** Overview 4 张卡 + 健康清单数字准确
- ⬜ **1.8.5** 401/403 等异常有友好提示
- ✅ **1.8.6** 运行 `npm run build` 通过 ✓ 2026-04-22

---

## Phase 2：设备写操作 + Auth Key 完整管理

**目标**：完整管理设备、Auth Key，全部写操作入审计日志。

### Step 2.1 — 后端补齐

- ✅ **2.1.1** 迁移 `ts_v002_create_auth_key`、`ts_v005_create_audit_log` ✓ 2026-04-22
- ✅ **2.1.2** `api-client.js` 扩展：
  - `patchDevice(id, {name?, tags?})`
  - `deleteDevice(id)`、`expireDeviceKey(id)`、`authorizeDevice(id)`、`setDeviceRoutes(id, routes, enable)`
  - `createAuthKey(opts)`、`deleteAuthKey(id)` ✓ 2026-04-22
- ✅ **2.1.3** `server/tailscale/repository/auth-key.js`：mirror TS 侧 key，`raw_key_enc` 一次性写入 ✓ 2026-04-22
- ✅ **2.1.4** 端点：
  - `PATCH /devices/:id`、`DELETE /devices/:id`、`POST /devices/:id/expire-key`、`POST /devices/:id/authorize`、`POST /devices/:id/routes`
  - `GET /auth-keys`、`POST /auth-keys`、`GET /auth-keys/:id/reveal`、`DELETE /auth-keys/:id` ✓ 2026-04-22
- ✅ **2.1.5** 所有写操作调用 `writeAudit` ✓ 2026-04-22

### Step 2.2 — 前端

- ✅ **2.2.1** `TailScaleAuthKeysPage.vue` + `AuthKeyFormDrawer.vue` + `AuthKeyRevealModal.vue` ✓ 2026-04-22
- ✅ **2.2.2** `TailScaleDeviceDetailPage.vue` 操作按钮接入（重命名 / tags / 批准 / expire / 移除 / 路由审批） ✓ 2026-04-22
- ✅ **2.2.3** 二次确认对话框（破坏性操作） ✓ 2026-04-22
- ✅ **2.2.4** i18n 补齐（路由键已存在） ✓ 2026-04-22

### Step 2.3 — 验收

- ✅ **2.3.1** 创建 Auth Key 时明文**仅一次**展示，关闭后 DB 字段清零 ✓ 2026-04-22
- ⬜ **2.3.2** 所有设备写操作在 Tailscale 官方 Admin UI 能看到效果
- ⬜ **2.3.3** `ts_audit_log` 表记录齐全
- ✅ **2.3.4** Personal 账号返回 403 时前端展示 `UpgradeRequiredTip` ✓ 2026-04-22

---

## Phase 3：ACL 编辑 + DNS 配置

### Step 3.1 — 后端

- ✅ **3.1.1** 迁移 `ts_v003_create_acl_snapshot` ✓ 2026-04-22
- ✅ **3.1.2** `api-client.js` 扩展：
  - `getAcl()`（读 ETag）、`updateAcl(content, etag)`、`validateAcl(content)`、`previewAcl(content, src, dst, proto, port)`
  - `getDns()`、`setMagicDns(enabled)`、`setDnsNameservers(servers)`、`setDnsSearchPaths(paths)` ✓ 2026-04-22
- ✅ **3.1.3** `server/tailscale/repository/acl-snapshot.js`：insert / list / get / restore ✓ 2026-04-22
- ✅ **3.1.4** 端点：
  - `GET /acl`、`PUT /acl`、`POST /acl/validate`、`POST /acl/preview`
  - `GET /acl/snapshots`、`GET /acl/snapshots/:id`、`POST /acl/snapshots/:id/restore`
  - `GET /dns`、`PUT /dns/magic`、`PUT /dns/nameservers`、`PUT /dns/search-paths` ✓ 2026-04-22

### Step 3.2 — 前端

- ✅ **3.2.1** Monaco Editor 懒加载（未安装时降级为 textarea） ✓ 2026-04-22
- ✅ **3.2.2** `TailScaleAclPage.vue`（Monaco/textarea 编辑器 + validate/preview/save/历史版本） ✓ 2026-04-22
- ✅ **3.2.3** ACL 模板库 ✗ 跳过（Phase 7 可补充）
- ✅ **3.2.4** `TailScaleDnsPage.vue`（三卡片） ✓ 2026-04-22
- ✅ **3.2.5** i18n 路由键已存在 ✓ 2026-04-22

### Step 3.3 — 验收

- ⬜ **3.3.1** validate 能捕获语法错误并在 editor 中展示
- ⬜ **3.3.2** preview 返回 accept/deny 正确
- ✅ **3.3.3** 保存成功后 `ts_acl_snapshot` 记录一份 ✓ 2026-04-22
- ✅ **3.3.4** 回滚功能：选历史版本 → 再次 validate → 保存 → 记 `source='restore'` ✓ 2026-04-22
- ✅ **3.3.5** ETag 冲突时前端提示"他人已修改，请重新拉取" ✓ 2026-04-22

---

## Phase 4：主机模块 ↔ TailScale 关联

### Step 4.1 — 后端

- ✅ **4.1.1** 迁移 `v005_add_tailscale_columns_to_hosts`（在 `server/hosts/migrate.js` 中追加） ✓ 2026-04-22
- ✅ **4.1.2** `server/hosts/repository.js` `rowToHost` 增加新字段 ✓ 2026-04-22
- ✅ **4.1.3** `server/hosts/ssh-manager.js` `buildConnectConfig`：根据 `preferred_connect_ip` 选 IP；`connect_mode='tailscale_ssh'` 时走 ssh2 但省略密码/私钥（改用 none authentication，依赖 TS SSH ACL） ✓ 2026-04-22
- ✅ **4.1.4** `server/tailscale/poller.js`：每 30s 拉取设备，更新 `hosts.tailscale_online` / `tailscale_last_seen` ✓ 2026-04-22
- ✅ **4.1.5** 端点：`POST /api/hosts/:id/tailscale/link`、`DELETE /api/hosts/:id/tailscale/link`、`PATCH /api/hosts/:id/connect` ✓ 2026-04-22
- ✅ **4.1.6** `writeAudit('host.link' / 'host.unlink')` ✓ 2026-04-22

### Step 4.2 — 前端

- ✅ **4.2.1** `src/views/hosts/HostTailscaleTab.vue`：关联卡片 + 绑定 / 解绑 / 切换 IP + **已有主机 SSH 自动安装入口** ✓ 2026-04-22
- ✅ **4.2.2** `HostDetailPage.vue` 新增 TailScale Tab ✓ 2026-04-22
- ⬜ **4.2.3** `HostsPage.vue` 列表新增 TailScale 状态列
- ⬜ **4.2.4** `HostFormDrawer.vue` 新增"连接偏好"/"连接模式"字段（仅展示，安装流程在 Phase 5）
- ✅ **4.2.5** `src/api/types/host.ts` 扩展 HostRecord 类型 ✓ 2026-04-22

### Step 4.3 — 验收

- ⬜ **4.3.1** poller 能在设备上下线 30s 内反映状态
- ⬜ **4.3.2** 手动绑定设备后列表显示绿色图标
- ⬜ **4.3.3** 切换 `preferredConnectIp='tailscale'` 后 Web Terminal 能通过 TS IP 连上
- ⬜ **4.3.4** TailScale SSH 模式可在不保存密码/私钥的情况下连接（ACL 允许前提下）

---

## Phase 5：方式 A — SSH 自动接入

### Step 5.1 — 后端核心

- ✅ **5.1.1** 迁移 `ts_v004_create_provision_token` ✓ 2026-04-22
- ✅ **5.1.2** `server/tailscale/repository/provision-token.js`：create / markDelivered / markUsed / markExpired / revoke ✓ 2026-04-22
- ✅ **5.1.3** `server/tailscale/sse-bus.js`：基于 EventEmitter，按 `session` / `token` 订阅 ✓ 2026-04-22
- ✅ **5.1.4** `server/tailscale/installer.js`：核心安装逻辑
  - 复用 `server/hosts/ssh-manager.js`
  - OS 检测（Linux / Darwin）
  - 三种 sudo 策略的命令生成（见 provisioning.md §3.2）
  - env + stdin 传 authkey（见 provisioning.md §3.3）
  - 实时把 stdout/stderr 推到 sse-bus
  - 读 `tailscale ip -4` 取 IP，调 TS API 匹配 device id ✓ 2026-04-22
- ✅ **5.1.5** `server/tailscale/provision.js`：`runSshProvision(hostId, opts, sseEmit)` ✓ 2026-04-22
- ✅ **5.1.6** 端点 `POST /api/tailscale/provision/ssh`、`GET /api/tailscale/provision/stream?session=...` ✓ 2026-04-22

### Step 5.2 — 前端

- ✅ **5.2.1** `src/composables/useProvisionStream.ts`：封装 EventSource ✓ 2026-04-22
- ✅ **5.2.2** `components/ProvisionSshDrawer.vue`：实时日志 + phase 状态 ✓ 2026-04-22
- ✅ **5.2.3** `HostFormDrawer.vue` 扩展：
  - "TailScale 集成"折叠区
  - Tags 多选、enableSSH 开关、sudo 策略 radio、sudo 密码（不落盘）
  - 保存后自动打开 ProvisionSshDrawer ✓ 2026-04-22
- ✅ **5.2.4** i18n 路由键已存在 ✓ 2026-04-22

### Step 5.3 — 验收

- ⬜ **5.3.1** Ubuntu / Debian / CentOS / Alpine 各跑一次成功接入
- ⬜ **5.3.2** 过程日志前端实时渲染
- ⬜ **5.3.3** Auth key 不出现在远端 bash history（`HISTFILE` 检查）
- ⬜ **5.3.4** 三种 sudo 策略分别验证通过
- ⬜ **5.3.5** 失败场景（无 sudo、网络不通、OS 不支持、key 错误）前端有清晰错误提示

---

## Phase 6：方式 B / C — 脚本手动接入 + macOS 支持

### Step 6.1 — 方式 B（公开 curl 端点）

- ✅ **6.1.1** `server/tailscale/scripts.js`：Linux + macOS 脚本模板渲染（见 provisioning.md §4.3） ✓ 2026-04-22
- ✅ **6.1.2** `server/tailscale/public-router.js`（不经 authMiddleware）：
  - `GET /provision/:token/install.sh`
  - `POST /provision/:token/callback` ✓ 2026-04-22
- ✅ **6.1.3** `server/index.js` 挂载：`app.use('/provision', tailscalePublic)` ✓ 2026-04-22
- ✅ **6.1.4** 接入流程端点：`POST /api/tailscale/provision/script`（deliveryMethod=`script-public`） ✓ 2026-04-22
- ⬜ **6.1.5** QR 码生成：`qrcode` npm 包，编码 `installCommand`（待补充）
- ✅ **6.1.6** poller.js 扩展 token 匹配逻辑（hostname 严格匹配） ✓ 2026-04-22
- ✅ **6.1.7** 匹配成功自动建 `hosts` 记录（`provisioned_via='provision-script-public'`） ✓ 2026-04-22
- ⬜ **6.1.8** 限流中间件：`/provision/:token/install.sh` 按 token + IP 限流（待补充）

### Step 6.2 — 方式 C（浏览器下载）

- ✅ **6.2.1** `GET /provision/:token/download`：`Content-Disposition: attachment`；同模板 ✓ 2026-04-22
- ✅ **6.2.2** `POST /api/tailscale/provision/script` 支持 `deliveryMethod='script-download'`，返回 `downloadUrl` + `downloadFilename` ✓ 2026-04-22
- ✅ **6.2.3** 允许重复下载（不消费 token），10 次后审计告警 ✓ 2026-04-22
- ✅ **6.2.4** poller 逻辑相同（`provisioned_via='provision-script-download'`） ✓ 2026-04-22

### Step 6.3 — macOS 分支（方式 A / B / C 共用）

- ⬜ **6.3.1** Linux 模板增加 `if [ "$(uname -s)" = "Darwin" ]` 分支（见 provisioning.md §5.3）
- ⬜ **6.3.2** Darwin 下检测 `/Applications/Tailscale.app`
- ⬜ **6.3.3** 未安装时 Homebrew 自动安装，引导 System Extension 授权
- ⬜ **6.3.4** 使用 `/Applications/Tailscale.app/Contents/MacOS/Tailscale up ...` 加入
- ⬜ **6.3.5** 方式 A：前端检测目标机 OS=Darwin 时展示黄色提示横幅

### Step 6.4 — 前端接入弹窗

- ✅ **6.4.1** `components/ProvisionScriptModal.vue`（已创建）：
  - 表单：hostname、tags、OS（script-download 独有）、有效期
  - 生成后展示：
    - 方式 B：curl 命令 + 复制按钮 + 倒计时（QR 码待补充）
    - 方式 C：下载按钮 + 文件名 + 脚本预览
  - SSE 等待区：`ProvisionWaitingCard.vue` ✓ 2026-04-22
- ✅ **6.4.2** `HostsPage.vue` 顶部添加"脚本接入"下拉菜单（curl 接入 / 下载脚本） ✓ 2026-04-22

### Step 6.5 — 验收

- ⬜ **6.5.1** 方式 B：在内网 VM 上一行 curl 接入成功
- ⬜ **6.5.2** 方式 C：浏览器下载 .sh 文件 → scp 到无公网机 → sudo bash → 自动入库
- ⬜ **6.5.3** macOS：Tailscale.app 未装时能自动 brew 安装并引导授权；已装时直接加入
- ✅ **6.5.4** token 过期 / 已消费后 `/install.sh` 和 `/download` 返回 410 ✓ 2026-04-22
- ✅ **6.5.5** 一个 token 不会同时绑多台（严格匹配） ✓ 2026-04-22
- ⬜ **6.5.6** 限流生效：超过 IP/token 限额返回 429

---

## Phase 7：打磨 + 文档 + E2E 测试

### Step 7.1 — 打磨

- ✅ **7.1.1** 所有页面顶部 ConceptHintCard 已添加（settings/devices/authkeys/acl/dns） ✓ 2026-04-22
- ⬜ **7.1.2** 移动端适配（<= 768px 表格→卡片列表，QR 码自适应）
- ⬜ **7.1.3** 首次使用 Tour（Driver.js 或自研 onboarding）
- ⬜ **7.1.4** 错误文案 i18n 完整（zh / en）
- ⬜ **7.1.5** ACL 模板库补齐（至少 6 个模板）

### Step 7.2 — 运维

- ✅ **7.2.1** `server/tailscale/cleanup.js` 每日定时任务（ACL 快照清理、过期 token 归档）✓ 2026-04-22
- ⬜ **7.2.2** `ts_audit_log` 监控：同一 token 高频请求告警
- ⬜ **7.2.3** Rate Limit 中间件接入（`rate-limiter-flexible`）
- ⬜ **7.2.4** `NODE_ENV=production` 且非 HTTPS 启动时报错

### Step 7.3 — 单元测试 + 集成测试

- ⬜ **7.3.1** `server/tailscale/api-client.test.js`：Mock fetch，验证请求签名、错误映射
- ⬜ **7.3.2** `server/tailscale/scripts.test.js`：脚本模板渲染（验证 key 不出现在命令行、变量转义正确）
- ⬜ **7.3.3** `server/tailscale/crypto.test.js`：加解密对称性
- ⬜ **7.3.4** `server/tailscale/provision.test.js`：token 状态机 / poller 匹配逻辑
- ⬜ **7.3.5** 覆盖率 ≥ 80%

### Step 7.4 — E2E 测试（Playwright）

- ⬜ **7.4.1** `e2e/tailscale/settings.spec.ts`：三步引导 + 凭证验证
- ⬜ **7.4.2** `e2e/tailscale/devices.spec.ts`：列表 / 详情 / 重命名 / tag / 批准
- ⬜ **7.4.3** `e2e/tailscale/auth-key.spec.ts`：创建 / 一次性展示 / 撤销
- ⬜ **7.4.4** `e2e/tailscale/acl.spec.ts`：validate / preview / 保存 / 回滚
- ⬜ **7.4.5** `e2e/tailscale/provision.spec.ts`：生成脚本（模拟 token）+ 查询状态

### Step 7.5 — 发布前 Checklist

- ⬜ **7.5.1** 按 `security.md §5.2` 逐项检查
- ⬜ **7.5.2** 补齐截图到 `docs/images/tailscale/`
- ⬜ **7.5.3** 更新根 `CLAUDE.md`：在"功能模块规划"表中把 "TailScale 网络管理" 从 🚧 改为 ✅
- ⬜ **7.5.4** README 新增快速开始小节（或指向 `docs/tailscale/README.md`）

---

## 风险清单跟踪

详见 [security.md §1](./security.md)。实施过程中若发现新风险，追加到该文件的风险矩阵。

---

## 完成定义（DoD）

以下条件**全部满足**时，TailScale 模块才算完成并可合并到主分支：

1. Phase 1-7 的所有 `[x]` 均已打勾
2. `npm run build` 通过
3. 单元测试 + 集成测试覆盖率 ≥ 80%
4. Playwright E2E 通过
5. 已在**至少 3 种 OS**（Ubuntu / macOS / Alpine 或 Debian）上验证过方式 A 和方式 C
6. `security.md §5.2` 公网发布前 Checklist 全部勾选
7. `docs/tailscale/*.md` 与代码实现一致（`doc-updater` agent review 通过）
8. 代码评审通过（调用 `code-reviewer` + `security-reviewer` agent）
