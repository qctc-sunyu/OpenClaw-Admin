# 主机管理模块 — 数据库设计

## 数据库连接

- **引擎**：PostgreSQL 17.6（Docker 容器 `postgres-17.6`）
- **驱动**：`pg`（node-postgres）
- **数据库名**：`openclaw_admin`
- **连接参数**（`.env` 配置）：

```env
PG_HOST=localhost
PG_PORT=5432
PG_USER=postgres
PG_PASSWORD=postgres
PG_DATABASE=openclaw_admin
```

---

## 表结构

### 1. `hosts` — 主机档案表

```sql
CREATE TABLE IF NOT EXISTS hosts (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name          VARCHAR(100) NOT NULL,
  hostname      VARCHAR(255) NOT NULL,
  port          INTEGER NOT NULL DEFAULT 22,
  username      VARCHAR(100) NOT NULL,
  auth_type     VARCHAR(20) NOT NULL
                CHECK (auth_type IN ('password', 'privateKey')),

  -- 加密字段（AES-256-GCM，格式：JSON {"iv":"...","tag":"...","data":"..."}）
  password_enc    TEXT,
  private_key_enc TEXT,
  passphrase_enc  TEXT,

  -- 主机元信息（可手填，也可通过连接自动探测）
  os_type       VARCHAR(20) DEFAULT 'linux'
                CHECK (os_type IN ('linux', 'darwin', 'windows', 'other')),
  os_distro     VARCHAR(100),
  arch          VARCHAR(20),
  cloud_provider VARCHAR(30) DEFAULT 'self'
                CHECK (cloud_provider IN ('aws','aliyun','tencent','gcp','azure','huawei','self','other')),
  region        VARCHAR(100),
  group_name    VARCHAR(100),
  tags          JSONB NOT NULL DEFAULT '[]',
  description   TEXT,

  -- 状态信息（定期更新）
  last_connected_at BIGINT,
  last_status   VARCHAR(20) DEFAULT 'unknown'
                CHECK (last_status IN ('online', 'offline', 'unknown')),
  last_error    TEXT,

  created_at    BIGINT NOT NULL DEFAULT EXTRACT(EPOCH FROM NOW())::BIGINT * 1000,
  updated_at    BIGINT NOT NULL DEFAULT EXTRACT(EPOCH FROM NOW())::BIGINT * 1000
);

CREATE INDEX IF NOT EXISTS idx_hosts_group     ON hosts(group_name);
CREATE INDEX IF NOT EXISTS idx_hosts_status    ON hosts(last_status);
CREATE INDEX IF NOT EXISTS idx_hosts_tags      ON hosts USING GIN(tags);
CREATE INDEX IF NOT EXISTS idx_hosts_hostname  ON hosts(hostname);
```

**加密字段格式说明：**

密码、私钥、密码短语均使用 AES-256-GCM 加密后以 JSON 字符串形式存储：

```json
{
  "iv":   "base64-encoded-12-bytes",
  "tag":  "base64-encoded-16-bytes",
  "data": "base64-encoded-ciphertext"
}
```

加密密钥来自环境变量 `HOST_ENCRYPTION_KEY`（32 字节，Base64 编码）。
若未配置，服务启动时自动生成并写入 `.env` 文件，同时在日志中提示用户备份。

---

### 2. `host_audit_logs` — 审计日志表

```sql
CREATE TABLE IF NOT EXISTS host_audit_logs (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  host_id     UUID NOT NULL REFERENCES hosts(id) ON DELETE CASCADE,
  action      VARCHAR(30) NOT NULL
              CHECK (action IN (
                'create','update','delete',
                'connect','connect_fail',
                'terminal_open','terminal_close',
                'exec','sftp_read','sftp_write',
                'system_info','metrics_query','process_kill'
              )),
  actor       VARCHAR(100),
  detail      JSONB DEFAULT '{}',
  status      VARCHAR(10) NOT NULL DEFAULT 'success'
              CHECK (status IN ('success', 'failure')),
  error       TEXT,
  created_at  BIGINT NOT NULL DEFAULT EXTRACT(EPOCH FROM NOW())::BIGINT * 1000
);

CREATE INDEX IF NOT EXISTS idx_audit_host_time  ON host_audit_logs(host_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_action     ON host_audit_logs(action);
CREATE INDEX IF NOT EXISTS idx_audit_created_at ON host_audit_logs(created_at DESC);
```

**action 枚举说明：**

| action | 触发时机 |
|--------|---------|
| `create` | 新增主机 |
| `update` | 修改主机信息 |
| `delete` | 删除主机 |
| `connect` | SSH 连接测试成功 |
| `connect_fail` | SSH 连接测试失败 |
| `terminal_open` | 打开 Web 终端会话 |
| `terminal_close` | 关闭 Web 终端会话 |
| `exec` | 执行命令（系统信息采集等）|
| `process_kill` | 强制结束进程（Phase 2）|
| `system_info` | 查看系统信息 |
| `metrics_query` | 查询资源指标（Phase 2）|
| `sftp_read` | SFTP 文件读取（Phase 3）|
| `sftp_write` | SFTP 文件写入（Phase 3）|

---

### 3. `host_metrics` — 资源指标快照表（Phase 2）

```sql
CREATE TABLE IF NOT EXISTS host_metrics (
  id              BIGSERIAL PRIMARY KEY,
  host_id         UUID NOT NULL REFERENCES hosts(id) ON DELETE CASCADE,
  cpu_percent     REAL,
  mem_used        BIGINT,
  mem_total       BIGINT,
  mem_percent     REAL,
  disk_used       BIGINT,
  disk_total      BIGINT,
  disk_percent    REAL,
  load_1          REAL,
  load_5          REAL,
  load_15         REAL,
  net_rx          BIGINT,
  net_tx          BIGINT,
  sampled_at      BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_metrics_host_time ON host_metrics(host_id, sampled_at DESC);
```

旧数据清理策略：后端定时任务每小时执行一次，删除超过 24 小时的指标数据：
```sql
DELETE FROM host_metrics
WHERE sampled_at < EXTRACT(EPOCH FROM NOW() - INTERVAL '24 hours')::BIGINT * 1000;
```

---

### 4. `host_scripts` — 脚本库（Phase 3）

```sql
CREATE TABLE IF NOT EXISTS host_scripts (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        VARCHAR(100) NOT NULL,
  description TEXT,
  content     TEXT NOT NULL,
  tags        JSONB NOT NULL DEFAULT '[]',
  created_at  BIGINT NOT NULL DEFAULT EXTRACT(EPOCH FROM NOW())::BIGINT * 1000,
  updated_at  BIGINT NOT NULL DEFAULT EXTRACT(EPOCH FROM NOW())::BIGINT * 1000
);
```

---

## 迁移管理

后端启动时自动运行 `server/hosts/migrate.js`，迁移状态记录在 `schema_migrations` 表：

```sql
CREATE TABLE IF NOT EXISTS schema_migrations (
  version     VARCHAR(50) PRIMARY KEY,
  applied_at  BIGINT NOT NULL DEFAULT EXTRACT(EPOCH FROM NOW())::BIGINT * 1000
);
```

迁移版本命名：`v001_create_hosts`、`v002_create_audit_logs`、`v003_create_metrics` 等。
每次启动检查版本是否已应用，未应用则顺序执行，已应用则跳过。

---

## 数据库连接模块

后端 `server/hosts/db.js` 封装 PostgreSQL 连接池：

```javascript
import pg from 'pg'
const { Pool } = pg

const pool = new Pool({
  host:     process.env.PG_HOST     || 'localhost',
  port:     parseInt(process.env.PG_PORT || '5432'),
  user:     process.env.PG_USER     || 'postgres',
  password: process.env.PG_PASSWORD || 'postgres',
  database: process.env.PG_DATABASE || 'openclaw_admin',
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 2000,
})

export default pool
```
