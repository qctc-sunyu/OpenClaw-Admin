/**
 * 数据库迁移运行器
 * 使用 schema_migrations 表跟踪已执行的迁移，保证幂等性
 * 服务启动时由 server/index.js 调用 runMigrations()
 */
import pool from './db.js'

/** 迁移列表，按顺序执行，name 唯一标识每条迁移 */
const migrations = [
  {
    name: '001_create_hosts',
    sql: `
      CREATE TABLE IF NOT EXISTS hosts (
        id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        name          VARCHAR(100) NOT NULL,
        ip            VARCHAR(255) NOT NULL,
        ssh_port      INTEGER NOT NULL DEFAULT 22,
        os_type       VARCHAR(50),
        cloud_provider VARCHAR(50),
        tags          TEXT[] DEFAULT '{}',
        description   TEXT,
        auth_type     VARCHAR(20) NOT NULL DEFAULT 'password',
        ssh_user      VARCHAR(100),
        ssh_password  TEXT,
        ssh_key       TEXT,
        status        VARCHAR(20) NOT NULL DEFAULT 'unknown',
        last_check_at TIMESTAMPTZ,
        created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_hosts_ip ON hosts(ip);
      CREATE INDEX IF NOT EXISTS idx_hosts_status ON hosts(status);
    `,
  },
  {
    name: '002_create_host_audit_logs',
    sql: `
      CREATE TABLE IF NOT EXISTS host_audit_logs (
        id         BIGSERIAL PRIMARY KEY,
        host_id    UUID NOT NULL REFERENCES hosts(id) ON DELETE CASCADE,
        action     VARCHAR(50) NOT NULL,
        operator   VARCHAR(100),
        detail     TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_audit_host_id ON host_audit_logs(host_id);
      CREATE INDEX IF NOT EXISTS idx_audit_created_at ON host_audit_logs(created_at DESC);
    `,
  },
  {
    name: '003_add_tailscale_columns_to_hosts',
    sql: `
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
    `,
  },
]

/** 确保 schema_migrations 表存在 */
async function ensureMigrationsTable(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id          SERIAL PRIMARY KEY,
      name        VARCHAR(255) NOT NULL UNIQUE,
      executed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)
}

/** 查询已执行过的迁移名称集合 */
async function getExecutedMigrations(client) {
  const { rows } = await client.query('SELECT name FROM schema_migrations')
  return new Set(rows.map((r) => r.name))
}

/**
 * 执行所有待执行的迁移
 * 每条迁移在独立事务内执行，失败则回滚并抛出错误
 */
export async function runMigrations() {
  const client = await pool.connect()
  try {
    await ensureMigrationsTable(client)
    const executed = await getExecutedMigrations(client)

    for (const migration of migrations) {
      if (executed.has(migration.name)) continue

      console.log(`[Hosts Migrate] Running migration: ${migration.name}`)
      await client.query('BEGIN')
      try {
        await client.query(migration.sql)
        await client.query('INSERT INTO schema_migrations(name) VALUES($1)', [migration.name])
        await client.query('COMMIT')
        console.log(`[Hosts Migrate] Migration ${migration.name} completed`)
      } catch (err) {
        await client.query('ROLLBACK')
        throw new Error(`[Hosts Migrate] Migration ${migration.name} failed: ${err.message}`)
      }
    }

    console.log('[Hosts Migrate] All migrations up to date')
  } finally {
    client.release()
  }
}
