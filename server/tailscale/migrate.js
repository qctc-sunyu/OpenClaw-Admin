/**
 * TailScale 模块数据库迁移运行器
 * 复用 schema_migrations 表（与 hosts 模块共享），版本名用 ts_v* 前缀避免冲突
 * 由 server/index.js 在启动时调用 runTailscaleMigrations()
 * 必须在 hosts/migrate.js 之后调用（ts_v004 的 provision_token.host_id 依赖 hosts 表）
 */
import pool from './db.js'

const migrations = [
  {
    name: 'ts_v001_create_account',
    sql: `
      CREATE TABLE IF NOT EXISTS ts_account (
        id              SERIAL PRIMARY KEY,
        tailnet         VARCHAR(255) NOT NULL,
        api_key_enc     TEXT NOT NULL,
        api_key_hint    VARCHAR(40),
        account_type    VARCHAR(20) NOT NULL DEFAULT 'personal'
                          CHECK (account_type IN ('personal','starter','premium','enterprise')),
        verified_at     TIMESTAMPTZ,
        base_url        VARCHAR(255) NOT NULL DEFAULT 'https://api.tailscale.com',
        created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_ts_account_singleton
        ON ts_account ((1));
    `,
  },
  {
    name: 'ts_v002_create_auth_key',
    sql: `
      CREATE TABLE IF NOT EXISTS ts_auth_key (
        id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        ts_key_id       VARCHAR(100) UNIQUE NOT NULL,
        description     TEXT,
        reusable        BOOLEAN NOT NULL DEFAULT false,
        ephemeral       BOOLEAN NOT NULL DEFAULT false,
        preauthorized   BOOLEAN NOT NULL DEFAULT false,
        tags            TEXT[] NOT NULL DEFAULT '{}',
        expires_at      TIMESTAMPTZ,
        revoked_at      TIMESTAMPTZ,
        raw_key_enc     TEXT,
        purpose         VARCHAR(30) NOT NULL DEFAULT 'manual'
                          CHECK (purpose IN ('manual','provision-ssh','provision-script','batch')),
        created_by      VARCHAR(100),
        created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_ts_auth_key_expires ON ts_auth_key(expires_at);
      CREATE INDEX IF NOT EXISTS idx_ts_auth_key_purpose ON ts_auth_key(purpose);
      CREATE INDEX IF NOT EXISTS idx_ts_auth_key_revoked ON ts_auth_key(revoked_at);
    `,
  },
  {
    name: 'ts_v003_create_acl_snapshot',
    sql: `
      CREATE TABLE IF NOT EXISTS ts_acl_snapshot (
        id           BIGSERIAL PRIMARY KEY,
        etag         VARCHAR(100),
        content      TEXT NOT NULL,
        comment      TEXT,
        operator     VARCHAR(100),
        source       VARCHAR(20) NOT NULL DEFAULT 'save'
                       CHECK (source IN ('save','restore','baseline')),
        created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_ts_acl_created ON ts_acl_snapshot(created_at DESC);
    `,
  },
  {
    name: 'ts_v004_create_provision_token',
    sql: `
      CREATE TABLE IF NOT EXISTS ts_provision_token (
        token            VARCHAR(64) PRIMARY KEY,
        hostname_hint    VARCHAR(100),
        tags             TEXT[] NOT NULL DEFAULT '{}',
        auth_key_id      UUID REFERENCES ts_auth_key(id) ON DELETE SET NULL,
        delivery_method  VARCHAR(20) NOT NULL
                           CHECK (delivery_method IN ('ssh','script-public','script-download')),
        os_hint          VARCHAR(20) NOT NULL DEFAULT 'linux'
                           CHECK (os_hint IN ('linux','darwin','auto')),
        status           VARCHAR(20) NOT NULL DEFAULT 'pending'
                           CHECK (status IN ('pending','delivered','used','expired','revoked','failed')),
        host_id          UUID REFERENCES hosts(id) ON DELETE SET NULL,
        ts_device_id     VARCHAR(100),
        callback_payload JSONB,
        expires_at       TIMESTAMPTZ NOT NULL,
        delivered_at     TIMESTAMPTZ,
        used_at          TIMESTAMPTZ,
        created_by       VARCHAR(100),
        created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_provision_status_expires
        ON ts_provision_token(status, expires_at);
      CREATE INDEX IF NOT EXISTS idx_provision_hostname
        ON ts_provision_token(hostname_hint);
    `,
  },
  {
    name: 'ts_v005_create_audit_log',
    sql: `
      CREATE TABLE IF NOT EXISTS ts_audit_log (
        id          BIGSERIAL PRIMARY KEY,
        action      VARCHAR(60) NOT NULL,
        operator    VARCHAR(100),
        target      VARCHAR(255),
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
    `,
  },
]

async function ensureMigrationsTable(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id          SERIAL PRIMARY KEY,
      name        VARCHAR(255) NOT NULL UNIQUE,
      executed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)
}

async function getExecutedMigrations(client) {
  const { rows } = await client.query('SELECT name FROM schema_migrations')
  return new Set(rows.map((r) => r.name))
}

export async function runTailscaleMigrations() {
  const client = await pool.connect()
  try {
    await ensureMigrationsTable(client)
    const executed = await getExecutedMigrations(client)

    for (const migration of migrations) {
      if (executed.has(migration.name)) continue

      console.log(`[TailScale Migrate] Running: ${migration.name}`)
      await client.query('BEGIN')
      try {
        await client.query(migration.sql)
        await client.query('INSERT INTO schema_migrations(name) VALUES($1)', [migration.name])
        await client.query('COMMIT')
        console.log(`[TailScale Migrate] Completed: ${migration.name}`)
      } catch (err) {
        await client.query('ROLLBACK')
        throw new Error(`[TailScale Migrate] ${migration.name} failed: ${err.message}`)
      }
    }

    console.log('[TailScale Migrate] All migrations up to date')
  } finally {
    client.release()
  }
}
