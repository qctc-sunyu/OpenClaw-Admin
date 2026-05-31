# 数据库设计

共新增 4 张表,放在与 `hosts`/`host_audit_logs` 同一 PostgreSQL 数据库(默认名 `openclaw_admin`)。审计事件**不新建表**,复用既有 `host_audit_logs`。

## 表 1:`openclaw_instances`

每行表示一台主机上的一个 OpenClaw 实例。

```sql
CREATE TABLE IF NOT EXISTS openclaw_instances (
  id                         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  host_id                    UUID NOT NULL REFERENCES hosts(id) ON DELETE CASCADE,

  -- 展示
  instance_name              TEXT NOT NULL,

  -- 安装
  install_method             TEXT NOT NULL CHECK (install_method IN ('npm','git')),
  version                    TEXT,                          -- 实际探测到的版本
  requested_version          TEXT,                          -- 部署时请求的 spec(latest/beta/main/1.x.y)
  channel                    TEXT NOT NULL DEFAULT 'stable' CHECK (channel IN ('stable','beta','dev')),

  -- Gateway
  gateway_port               INTEGER NOT NULL DEFAULT 18789 CHECK (gateway_port BETWEEN 1 AND 65535),
  gateway_bind               TEXT NOT NULL DEFAULT 'tailnet' CHECK (gateway_bind IN ('loopback','lan','tailnet')),
  gateway_auth_mode          TEXT NOT NULL DEFAULT 'token' CHECK (gateway_auth_mode IN ('token','password','none')),
  gateway_token_cipher       TEXT,                          -- AES-256-GCM, base64url
  gateway_password_cipher    TEXT,
  tailscale_serve            TEXT NOT NULL DEFAULT 'off' CHECK (tailscale_serve IN ('off','serve','funnel')),

  -- 路径(来自 onboard --json summary)
  workspace_path             TEXT,
  state_dir                  TEXT,

  -- 运行时
  daemon_runtime             TEXT NOT NULL DEFAULT 'node' CHECK (daemon_runtime IN ('node','bun')),

  -- 认证 / 模型
  auth_choice                TEXT,                          -- apiKey / openai-api-key / custom-api-key / skip / ...
  auth_provider_key_cipher   TEXT,                          -- 脱敏后仅保留前后 4 位
  auth_provider_key_hint     TEXT,                          -- 如 'sk-a...Z9xQ'
  auth_custom_base_url       TEXT,
  auth_custom_model_id       TEXT,
  auth_custom_compatibility  TEXT CHECK (auth_custom_compatibility IN ('openai','anthropic') OR auth_custom_compatibility IS NULL),
  model_default              TEXT,

  -- 状态机
  status                     TEXT NOT NULL DEFAULT 'pending'
                             CHECK (status IN ('pending','deploying','running','stopped','failed','uninstalled')),
  last_health_at             TIMESTAMPTZ,
  last_version_checked_at    TIMESTAMPTZ,

  -- 元数据
  is_default_gateway         BOOLEAN NOT NULL DEFAULT FALSE,
  notes                      TEXT,
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 一主机一实例(v1 约束);后续扩展多实例时移除,改用 UNIQUE(host_id, state_dir)
CREATE UNIQUE INDEX IF NOT EXISTS uq_openclaw_instances_host
  ON openclaw_instances(host_id)
  WHERE status <> 'uninstalled';

-- 全局最多一个 default
CREATE UNIQUE INDEX IF NOT EXISTS uq_openclaw_instances_default
  ON openclaw_instances((1))
  WHERE is_default_gateway = TRUE;

CREATE INDEX IF NOT EXISTS idx_openclaw_instances_status ON openclaw_instances(status);
CREATE INDEX IF NOT EXISTS idx_openclaw_instances_updated_at ON openclaw_instances(updated_at DESC);
```

### 字段说明

| 字段 | 语义 |
|------|------|
| `host_id` | 强制外键 `hosts.id`,级联删除;不存在"孤儿实例" |
| `requested_version` vs `version` | 前者是用户意图(`latest`),后者是远端实际装出的 semver;升级后两者可能不同直到下一次健康轮询 |
| `gateway_token_cipher` | 仅 token 模式使用;AES-256-GCM,key 从 `HOST_CRED_ENC_KEY` 派生 |
| `is_default_gateway` | `TRUE` 时 Admin 后端在下次启动会把 `.env` 的 `OPENCLAW_WS_URL`/`OPENCLAW_AUTH_TOKEN` 指向此实例;通过部分唯一索引保证全局最多一个 |
| `notes` | 自由文本,UI 可选填 |

### 状态机

```
              deploy()
                 ▼
 pending ───► deploying ───► running ◄────────────┐
                  │             │                  │ restart()
                  │             ├──► stopped ──────┘
                  │             │
                  ▼             ▼
                 failed       (poll 3x fail)
                  ▲
                  │ uninstall()
 running ─────────┤
                  ▼
             uninstalled
```

- `pending`:已创建但 deployment 未开始(极短暂,仅 API 原子创建瞬间)
- `deploying`:至少一个 deployment 在 `running`
- `running`:gateway 健康
- `stopped`:连续 3 次 health 失败
- `failed`:首次 deployment 未成功
- `uninstalled`:显式卸载后保留行,用于审计;软删除,列表页默认过滤

## 表 2:`openclaw_deployments`

每行表示一次完整的"安装 + onboard"或"升级/运维"执行。

```sql
CREATE TABLE IF NOT EXISTS openclaw_deployments (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  instance_id   UUID NOT NULL REFERENCES openclaw_instances(id) ON DELETE CASCADE,

  kind          TEXT NOT NULL DEFAULT 'deploy'
                CHECK (kind IN ('deploy','update','uninstall','doctor','backup','restart','other')),
  session_id    TEXT NOT NULL,                  -- 与 SSE session token 关联
  stage         TEXT NOT NULL DEFAULT 'preflight',
  status        TEXT NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending','running','success','failed','cancelled')),

  exit_code     INTEGER,
  error_code    TEXT,                           -- 结构化错误,如 'ssh-unreachable','openclaw-not-in-path'
  error_message TEXT,

  started_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at   TIMESTAMPTZ,

  operator      TEXT NOT NULL,                  -- AUTH_USERNAME
  meta          JSONB NOT NULL DEFAULT '{}'::jsonb
);

-- 一实例只允许一条活跃 deployment
CREATE UNIQUE INDEX IF NOT EXISTS uq_openclaw_deployments_active
  ON openclaw_deployments(instance_id)
  WHERE status IN ('pending','running');

CREATE INDEX IF NOT EXISTS idx_openclaw_deployments_instance_time
  ON openclaw_deployments(instance_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_openclaw_deployments_status
  ON openclaw_deployments(status);
```

### `meta` JSONB 建议字段

```json5
{
  "wrapperPid": 28451,
  "nodeVersion": "v24.2.0",
  "preExistingOpenclawVersion": "1.11.8",    // 升级场景
  "onboardSummary": {                         // onboard --json 原样保存
    "workspace": "/home/ops/.openclaw/workspace",
    "stateDir": "/home/ops/.openclaw"
  },
  "cancelledBy": "admin"                      // 取消时写入
}
```

字段如需查询会用 `(meta->>'wrapperPid')::int` 等表达式索引,先不创建。

## 表 3:`openclaw_deployment_events`

细粒度事件流,用于"日志回放"。写入频率 5–50 行/秒,需要 BRIN/partitioning。

```sql
CREATE TABLE IF NOT EXISTS openclaw_deployment_events (
  id             BIGSERIAL PRIMARY KEY,
  deployment_id  UUID NOT NULL REFERENCES openclaw_deployments(id) ON DELETE CASCADE,
  ts             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  stream         TEXT NOT NULL CHECK (stream IN ('stdout','stderr','meta','stage')),
  stage          TEXT,
  content        TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_openclaw_dep_events_deployment_id_id
  ON openclaw_deployment_events(deployment_id, id);
-- ts 访问主要按 deployment_id 之后顺序读,BRIN 即可
CREATE INDEX IF NOT EXISTS idx_openclaw_dep_events_ts_brin
  ON openclaw_deployment_events USING BRIN (ts);
```

### 容量管理

- 单次部署平均 500–2000 行;100 次部署/月 → 20 万行/年,数据量 < 50MB,无需分区。
- 定时任务 `DELETE FROM openclaw_deployment_events WHERE ts < NOW() - INTERVAL '90 days'`(可配置)。

## 表 4:`openclaw_backups`

每行表示一个已经从远端拉回 Admin 本地磁盘的备份归档。

```sql
CREATE TABLE IF NOT EXISTS openclaw_backups (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  instance_id      UUID NOT NULL REFERENCES openclaw_instances(id) ON DELETE CASCADE,
  filename         TEXT NOT NULL,                      -- 2026-04-22T10-30-00Z-openclaw-backup.tar.gz
  size_bytes       BIGINT NOT NULL CHECK (size_bytes >= 0),
  remote_path      TEXT,                               -- /tmp/oc-bk-<ts>/... 在远端的原始位置(拉回后删除)
  local_path       TEXT NOT NULL,                      -- Admin 存放的绝对路径
  checksum_sha256  TEXT NOT NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by       TEXT NOT NULL,
  deleted_at       TIMESTAMPTZ                         -- 软删除
);

CREATE INDEX IF NOT EXISTS idx_openclaw_backups_instance_time
  ON openclaw_backups(instance_id, created_at DESC)
  WHERE deleted_at IS NULL;
```

### 本地路径规范

`backups/openclaw/<instance_id>/<filename>`,相对于 `process.env.BACKUP_ROOT` 或默认 `~/.openclaw-admin/backups/`。`local_path` 存相对路径以支持跨主机迁移。

## 审计复用

所有运维动作复用 `host_audit_logs`,新增 action 常量(在 `server/openclaw/audit.js` 导出):

```js
export const OC_ACTIONS = Object.freeze({
  DEPLOY_START:     'openclaw_deploy_start',
  DEPLOY_SUCCEED:   'openclaw_deploy_succeed',
  DEPLOY_FAIL:      'openclaw_deploy_fail',
  DEPLOY_CANCEL:    'openclaw_deploy_cancel',
  RESTART:          'openclaw_restart',
  START:            'openclaw_start',
  STOP:             'openclaw_stop',
  UPDATE:           'openclaw_update',
  UNINSTALL:        'openclaw_uninstall',
  BACKUP_CREATE:    'openclaw_backup_create',
  BACKUP_DELETE:    'openclaw_backup_delete',
  DOCTOR:           'openclaw_doctor',
  SET_DEFAULT:      'openclaw_set_default_gateway',
  UNSET_DEFAULT:    'openclaw_unset_default_gateway',
})
```

`host_audit_logs` 的 `meta` JSON 记录 `instance_id` 与 `deployment_id` 关联,实现"按主机审计"与"按实例审计"两套视图。

## 迁移

在 `server/openclaw/migrate.js` 中集中管理,遵循已有 `server/hosts/migrate.js` 的风格:

```js
const MIGRATIONS = [
  { id: '001_create_instances',         sql: '...CREATE TABLE openclaw_instances...' },
  { id: '002_create_deployments',       sql: '...' },
  { id: '003_create_deployment_events', sql: '...' },
  { id: '004_create_backups',           sql: '...' },
]
```

幂等:通过公共表 `schema_migrations`(hosts 模块已建)记录已应用 id,不重复执行。

## 查询样例

```sql
-- 列表页主查询(join host + 最近 deployment)
SELECT i.*, h.name AS host_name, h.tailscale_ip, h.tailscale_online,
       (SELECT jsonb_build_object('status', d.status, 'stage', d.stage, 'started_at', d.started_at)
          FROM openclaw_deployments d
         WHERE d.instance_id = i.id
      ORDER BY d.started_at DESC LIMIT 1) AS latest_deployment
  FROM openclaw_instances i
  JOIN hosts h ON h.id = i.host_id
 WHERE i.status <> 'uninstalled'
 ORDER BY i.updated_at DESC
 LIMIT 50 OFFSET 0;

-- 某实例的全部 deployment
SELECT id, kind, stage, status, started_at, finished_at, error_code
  FROM openclaw_deployments
 WHERE instance_id = $1
 ORDER BY started_at DESC;

-- 日志回放
SELECT ts, stream, stage, content
  FROM openclaw_deployment_events
 WHERE deployment_id = $1
 ORDER BY id ASC;
```
