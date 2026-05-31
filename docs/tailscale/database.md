# TailScale 模块 — 数据库设计

## 数据库连接

- **引擎**：PostgreSQL 17.6（与主机管理模块同一实例、同一数据库 `openclaw_admin`）
- **连接池**：直接复用 `server/hosts/db.js` 导出的 `pool`，`server/tailscale/db.js` 仅做
  `export { default as pool } from '../hosts/db.js'` 的转发。
- **时间字段约定**：本模块**全部使用 `TIMESTAMPTZ`**（带时区的时间戳），而非主机模块的 `BIGINT epoch ms`。
  这是刻意为之：新模块不与旧 hosts 表的时间字段混用，前端按需转换。

---

## 表结构一览

| 表 | 用途 | 典型行数 |
|----|------|---------|
| `ts_account` | 单行：Tailnet 接入凭证 | 1 |
| `ts_auth_key` | 本地镜像的 Auth Keys | 几十～几百 |
| `ts_acl_snapshot` | ACL 每次保存的历史快照 | 几百（保留 90 天） |
| `ts_provision_token` | 主机接入流程的一次性凭证 | 几百（保留 30 天） |
| `ts_audit_log` | 本平台触发的 Tailscale 操作审计 | 几千～几万 |
| `schema_migrations` | 迁移版本（与 hosts 模块共享） | 已存在 |

**hosts 表扩展**：在 `server/hosts/migrate.js` 追加迁移 `v005_add_tailscale_columns_to_hosts`
（v003、v004 保留给 hosts 模块自身后续迁移）。

---

## 1. `ts_account` — Tailnet 接入凭证（单行）

```sql
CREATE TABLE IF NOT EXISTS ts_account (
  id              SERIAL PRIMARY KEY,
  tailnet         VARCHAR(255) NOT NULL,
                    -- Tailnet 名（如 alice@github 或 '-' 代表默认）
  api_key_enc     TEXT NOT NULL,
                    -- 加密后的 Tailscale API Key（AES-256-GCM，JSON 信封格式）
  api_key_hint    VARCHAR(40),
                    -- 展示用脱敏前缀，例如 'tskey-api-abcd…1234'
  account_type    VARCHAR(20) NOT NULL DEFAULT 'personal'
                    CHECK (account_type IN ('personal','starter','premium','enterprise')),
  verified_at     TIMESTAMPTZ,
                    -- 最近一次"ping /tailnet/{t}/devices" 验证通过的时间
  base_url        VARCHAR(255) NOT NULL DEFAULT 'https://api.tailscale.com',
                    -- 预留：支持 Headscale 等自托管控制服务器
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 单实例约束：只保留一条记录
CREATE UNIQUE INDEX IF NOT EXISTS idx_ts_account_singleton
  ON ts_account ((1));
```

### 字段说明

| 列 | 说明 |
|----|------|
| `tailnet` | 首次配置时由用户填写（支持 `-` 代表 default） |
| `api_key_enc` | 使用 `server/hosts/crypto.js` 的同一把 `HOST_ENCRYPTION_KEY` 加密；格式 `{"iv":"...","tag":"...","data":"..."}` |
| `api_key_hint` | 新建时截取 `tskey-api-xxxxxxxx...last4` 作为提示，**永不解密展示完整 key** |
| `account_type` | 目前只区分 personal / premium，Personal 账号某些端点返回 403 时前端统一提示"需升级" |
| `base_url` | 预留给 Headscale；Personal 场景固定 `https://api.tailscale.com` |
| `verified_at` | 每次成功调用 Tailscale API 后更新，用于前端展示"凭证有效性" |

---

## 2. `ts_auth_key` — Auth Key 本地镜像

```sql
CREATE TABLE IF NOT EXISTS ts_auth_key (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ts_key_id       VARCHAR(100) UNIQUE NOT NULL,
                    -- Tailscale API 返回的 key id，形如 'kabcdefg123'
  description     TEXT,
                    -- 用户填写的用途说明
  reusable        BOOLEAN NOT NULL DEFAULT false,
  ephemeral       BOOLEAN NOT NULL DEFAULT false,
  preauthorized   BOOLEAN NOT NULL DEFAULT false,
  tags            TEXT[] NOT NULL DEFAULT '{}',
  expires_at      TIMESTAMPTZ,
                    -- Tailscale 返回的过期时间
  revoked_at      TIMESTAMPTZ,
                    -- 本平台侧撤销时间（与 TS 侧状态同步）
  raw_key_enc     TEXT,
                    -- 加密后的明文 key（仅在创建后保留到首次展示，展示后清 NULL）
  purpose         VARCHAR(30) NOT NULL DEFAULT 'manual'
                    CHECK (purpose IN ('manual','provision-ssh','provision-script','batch')),
  created_by      VARCHAR(100),
                    -- 操作人（读取自 req.user.username）
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ts_auth_key_expires ON ts_auth_key(expires_at);
CREATE INDEX IF NOT EXISTS idx_ts_auth_key_purpose ON ts_auth_key(purpose);
CREATE INDEX IF NOT EXISTS idx_ts_auth_key_revoked ON ts_auth_key(revoked_at);
```

### 明文 key 的生命周期（重要）

1. **创建时**：调用 Tailscale `POST /tailnet/{t}/keys` 返回 `key`（明文，唯一一次）。
2. **加密落库**：用 AES-256-GCM 加密明文，写入 `raw_key_enc`。
3. **一次性展示**：用户点击 "Reveal" 按钮，后端解密返回；**返回成功后立即 `UPDATE ... SET raw_key_enc = NULL`**。
4. **再次查看**：`raw_key_enc` 为 NULL，API 返回 `{ revealed: false }`，UI 提示"已展示过，请重新创建"。

### purpose 字段含义

| 值 | 含义 |
|----|------|
| `manual` | 用户手动创建（在 Auth Keys 页点"新建"） |
| `provision-ssh` | 方式 A SSH 自动接入时临时创建 |
| `provision-script` | 方式 B / C 脚本接入时临时创建 |
| `batch` | 预留：未来批量接入场景 |

---

## 3. `ts_acl_snapshot` — ACL 本地版本历史

```sql
CREATE TABLE IF NOT EXISTS ts_acl_snapshot (
  id           BIGSERIAL PRIMARY KEY,
  etag         VARCHAR(100),
                 -- Tailscale 返回的 ETag，帮助乐观锁
  content      TEXT NOT NULL,
                 -- 完整 HuJSON 文本
  comment      TEXT,
                 -- 保存备注（可选）
  operator     VARCHAR(100),
                 -- 操作人
  source       VARCHAR(20) NOT NULL DEFAULT 'save'
                 CHECK (source IN ('save','restore','baseline')),
                 -- save=正常保存 / restore=回滚生成 / baseline=首次进入页面拉取的基线
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ts_acl_created ON ts_acl_snapshot(created_at DESC);
```

### 保留策略

- 保留最近 **90 天**的所有快照
- 90 天外的保留每天首次（每天 1 条）
- 由后端每日凌晨 3 点的定时任务执行清理

```sql
-- 清理 SQL（伪代码）
DELETE FROM ts_acl_snapshot
WHERE created_at < NOW() - INTERVAL '90 days'
  AND id NOT IN (
    SELECT DISTINCT ON (DATE(created_at)) id
    FROM ts_acl_snapshot
    WHERE created_at < NOW() - INTERVAL '90 days'
    ORDER BY DATE(created_at), created_at
  );
```

---

## 4. `ts_provision_token` — 主机接入一次性凭证

```sql
CREATE TABLE IF NOT EXISTS ts_provision_token (
  token            VARCHAR(64) PRIMARY KEY,
                     -- 32 bytes random hex (crypto.randomBytes(32).toString('hex'))
  hostname_hint    VARCHAR(100),
                     -- 用户输入的目标主机名，用于 poller 匹配新设备
  tags             TEXT[] NOT NULL DEFAULT '{}',
                     -- 要打的 tags（逗号分隔落到 ts_auth_key）
  auth_key_id      UUID REFERENCES ts_auth_key(id) ON DELETE SET NULL,
                     -- 绑定的一次性 auth key
  delivery_method  VARCHAR(20) NOT NULL
                     CHECK (delivery_method IN ('ssh','script-public','script-download')),
                     -- ssh=方式A / script-public=方式B / script-download=方式C
  os_hint          VARCHAR(20) NOT NULL DEFAULT 'linux'
                     CHECK (os_hint IN ('linux','darwin','auto')),
                     -- 方式 C 下载脚本时用户可选择 OS，auto 让脚本自检
  status           VARCHAR(20) NOT NULL DEFAULT 'pending'
                     CHECK (status IN ('pending','delivered','used','expired','revoked','failed')),
                     -- pending=已创建未下载/未被 curl
                     -- delivered=方式B curl命中或方式C已下载
                     -- used=设备已成功加入
                     -- expired/revoked/failed 顾名思义
  host_id          UUID REFERENCES hosts(id) ON DELETE SET NULL,
                     -- 匹配成功后创建/关联的主机记录
  ts_device_id     VARCHAR(100),
                     -- 匹配到的 Tailscale device id
  callback_payload JSONB,
                     -- 脚本回调的 JSON（可能为空）
  expires_at       TIMESTAMPTZ NOT NULL,
                     -- 默认 now() + 10 min
  delivered_at     TIMESTAMPTZ,
  used_at          TIMESTAMPTZ,
  created_by       VARCHAR(100),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_provision_status_expires
  ON ts_provision_token(status, expires_at);
CREATE INDEX IF NOT EXISTS idx_provision_hostname
  ON ts_provision_token(hostname_hint);
```

### 状态机

```
             ┌──── 方式B curl install.sh 命中 ────┐
             │                                     ▼
  pending ───┼──── 方式C 浏览器下载脚本文件 ──► delivered ──► used
             │                                     │
             │                                     └── 超时 ──► expired
             │
             ├──── 方式A SSH 安装成功 ─────────────────────► used
             │
             └──── 手动撤销 ───► revoked
```

### 安全要点

- `token` 是 32 bytes hex（256 bit 熵空间），足以抵抗暴力猜测
- 公开端点 `/provision/:token/install.sh` 和 `/provision/:token/download` 按 token
  限流（每分钟最多 5 次）
- 状态到达 `used` / `expired` / `revoked` 后，公开端点一律返回 410 Gone

### 保留策略

- 保留最近 **30 天**所有记录（便于审计回溯）
- 超过 30 天的记录每天凌晨清理，但对应的 `ts_audit_log` 记录永久保留

---

## 5. `ts_audit_log` — 操作审计

```sql
CREATE TABLE IF NOT EXISTS ts_audit_log (
  id          BIGSERIAL PRIMARY KEY,
  action      VARCHAR(60) NOT NULL,
                -- 例如: account.configure / device.delete / acl.update
  operator    VARCHAR(100),
  target      VARCHAR(255),
                -- 目标标识：device id / auth_key id / 'acl'
  detail      JSONB NOT NULL DEFAULT '{}',
  status      VARCHAR(10) NOT NULL DEFAULT 'success'
                CHECK (status IN ('success','failure')),
  error       TEXT,
  request_ip  VARCHAR(50),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ts_audit_created ON ts_audit_log(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ts_audit_action  ON ts_audit_log(action);
CREATE INDEX IF NOT EXISTS idx_ts_audit_target  ON ts_audit_log(target);
```

### action 枚举

| action | 触发时机 |
|--------|---------|
| `account.configure` | 首次或更新 API Key |
| `account.verify`    | 手动验证凭证 |
| `account.delete`    | 清空凭证 |
| `device.rename`     | 重命名设备 |
| `device.set_tags`   | 修改 tags |
| `device.delete`     | 从 tailnet 移除 |
| `device.expire_key` | 强制下线 |
| `device.authorize`  | 批准接入 |
| `device.set_routes` | 批准/禁用 subnet routes |
| `authkey.create`    | 创建 auth key |
| `authkey.reveal`    | 一次性展示明文 |
| `authkey.delete`    | 撤销 auth key |
| `acl.update`        | 保存 ACL |
| `acl.restore`       | 回滚到某版本 |
| `dns.update_magic`  | 修改 MagicDNS 开关 |
| `dns.update_nameservers` | 修改全局 DNS |
| `dns.update_search_paths` | 修改搜索域 |
| `provision.create`  | 生成接入 token |
| `provision.download`| 方式 C 下载脚本 |
| `provision.callback`| 接收到脚本回调 |
| `provision.bind`    | 匹配到设备并绑定主机 |
| `provision.revoke`  | 撤销 token |
| `host.link`         | 手动将已有主机与 TS 设备绑定 |
| `host.unlink`       | 解绑 |

---

## 6. `hosts` 表扩展（在 `server/hosts/migrate.js` 追加）

迁移版本：`v005_add_tailscale_columns_to_hosts`

```sql
ALTER TABLE hosts
  ADD COLUMN IF NOT EXISTS tailscale_device_id   VARCHAR(100),
  ADD COLUMN IF NOT EXISTS tailscale_ip          VARCHAR(50),
  ADD COLUMN IF NOT EXISTS tailscale_hostname    VARCHAR(255),
  ADD COLUMN IF NOT EXISTS tailscale_tags        TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS tailscale_online      BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS tailscale_last_seen   TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS preferred_connect_ip  VARCHAR(20) NOT NULL DEFAULT 'public'
    CHECK (preferred_connect_ip IN ('public','tailscale')),
  ADD COLUMN IF NOT EXISTS connect_mode          VARCHAR(30) NOT NULL DEFAULT 'ssh'
    CHECK (connect_mode IN ('ssh','tailscale_ssh')),
  ADD COLUMN IF NOT EXISTS provisioned_via       VARCHAR(30) NOT NULL DEFAULT 'manual'
    CHECK (provisioned_via IN ('manual','provision-ssh','provision-script-public','provision-script-download'));

CREATE INDEX IF NOT EXISTS idx_hosts_ts_device ON hosts(tailscale_device_id);
```

### 字段含义

| 字段 | 说明 |
|------|------|
| `tailscale_device_id` | 关联的 TS device id；NULL 表示未关联 |
| `tailscale_ip` | 100.x.y.z，由 poller 同步 |
| `tailscale_hostname` | 在 TS 上的 hostname（可能与主机 `hostname` 字段不同） |
| `tailscale_tags` | `['tag:server','tag:openclaw-admin']` 等 |
| `tailscale_online` | 由 poller 每 30s 更新 |
| `tailscale_last_seen` | 由 poller 更新 |
| `preferred_connect_ip` | 前端连接终端时选公网还是 TS IP |
| `connect_mode` | 普通 SSH or Tailscale SSH；两种模式下都用 ssh2 连接，区别在于 `tailscale_ssh` 模式**不传**密码/私钥，交由远端 tailscaled 侧 ACL 决定 |
| `provisioned_via` | 主机进入系统的来源，用于统计和审计 |

### 与旧数据的兼容

- 所有新列**都有 DEFAULT**，不会破坏既有 `hosts` 行
- 迁移前创建的主机自动获得 `preferred_connect_ip='public'`、`connect_mode='ssh'`、
  `provisioned_via='manual'`
- hosts 模块的 `rowToHost` 函数需更新以返回新字段，字段名采用 camelCase（详见 `frontend.md`）

---

## 迁移文件

新建 `server/tailscale/migrate.js`，与 `server/hosts/migrate.js` 共用 `schema_migrations` 表，
版本号使用 `ts_v001_xxx` 前缀避免冲突：

| 版本 | 说明 |
|------|------|
| `ts_v001_create_account`         | `ts_account` 表 |
| `ts_v002_create_auth_key`        | `ts_auth_key` 表 |
| `ts_v003_create_acl_snapshot`    | `ts_acl_snapshot` 表 |
| `ts_v004_create_provision_token` | `ts_provision_token` 表 |
| `ts_v005_create_audit_log`       | `ts_audit_log` 表 |

`server/hosts/migrate.js` 新增：

| 版本 | 说明 |
|------|------|
| `v005_add_tailscale_columns_to_hosts` | 扩展 `hosts` 表 |

启动顺序：先跑 `server/hosts/migrate.js`（因为 `ts_provision_token.host_id` 外键依赖
`hosts.id`），再跑 `server/tailscale/migrate.js`。

---

## 清理与归档任务

在 `server/tailscale/poller.js` 或独立的 `server/tailscale/cleanup.js` 中，
通过 `setInterval(..., 24 * 3600 * 1000)` 实现每日定时任务：

1. **过期 provision token**：`UPDATE ts_provision_token SET status='expired'
   WHERE status='pending' AND expires_at < NOW()`（每 60s 一次，与 poller 合并）
2. **历史 provision token 归档**：删除 30 天前的记录（每日 1 次）
3. **ACL 快照清理**：按 §3 保留策略
4. **auth key 同步**：拉取 Tailscale 侧 key 列表，与本地 `ts_auth_key` 对齐
   （TS 侧撤销的同步置位 `revoked_at`）

---

## 脱敏示例（API 响应）

**不在响应中暴露的字段**：`api_key_enc`、`raw_key_enc`、`callback_payload`（涉敏时）。

前端可见示例：

```json
{
  "id": 1,
  "tailnet": "alice@github",
  "apiKeyHint": "tskey-api-abcd…1234",
  "accountType": "personal",
  "verifiedAt": "2026-04-21T14:30:00+08:00",
  "createdAt": "2026-04-01T09:00:00+08:00",
  "updatedAt": "2026-04-21T14:30:00+08:00"
}
```
