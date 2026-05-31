/**
 * OpenClaw 管理模块数据库迁移
 * 遵循 server/hosts/migrate.js 风格，通过 schema_migrations 表保证幂等性
 */
import pool from './db.js'

const migrations = [
  {
    name: '010_create_openclaw_instances',
    sql: `
      CREATE TABLE IF NOT EXISTS openclaw_instances (
        id                        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        host_id                   UUID NOT NULL REFERENCES hosts(id) ON DELETE CASCADE,
        instance_name             TEXT NOT NULL,
        install_method            TEXT NOT NULL DEFAULT 'npm'
                                  CHECK (install_method IN ('npm','git')),
        version                   TEXT,
        requested_version         TEXT,
        channel                   TEXT NOT NULL DEFAULT 'stable'
                                  CHECK (channel IN ('stable','beta','dev')),
        gateway_port              INTEGER NOT NULL DEFAULT 18789
                                  CHECK (gateway_port BETWEEN 1 AND 65535),
        gateway_bind              TEXT NOT NULL DEFAULT 'tailnet'
                                  CHECK (gateway_bind IN ('loopback','lan','tailnet')),
        gateway_auth_mode         TEXT NOT NULL DEFAULT 'token'
                                  CHECK (gateway_auth_mode IN ('token','password','none')),
        gateway_token_cipher      TEXT,
        gateway_password_cipher   TEXT,
        tailscale_serve           TEXT NOT NULL DEFAULT 'off'
                                  CHECK (tailscale_serve IN ('off','serve','funnel')),
        workspace_path            TEXT,
        state_dir                 TEXT,
        daemon_runtime            TEXT NOT NULL DEFAULT 'node'
                                  CHECK (daemon_runtime IN ('node','bun')),
        auth_choice               TEXT,
        auth_provider_key_cipher  TEXT,
        auth_provider_key_hint    TEXT,
        auth_custom_base_url      TEXT,
        auth_custom_model_id      TEXT,
        auth_custom_compatibility TEXT
                                  CHECK (auth_custom_compatibility IN ('openai','anthropic') OR auth_custom_compatibility IS NULL),
        model_default             TEXT,
        status                    TEXT NOT NULL DEFAULT 'pending'
                                  CHECK (status IN ('pending','deploying','running','stopped','failed','uninstalled')),
        last_health_at            TIMESTAMPTZ,
        last_version_checked_at   TIMESTAMPTZ,
        is_default_gateway        BOOLEAN NOT NULL DEFAULT FALSE,
        notes                     TEXT,
        created_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at                TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_openclaw_instances_host
        ON openclaw_instances(host_id) WHERE status <> 'uninstalled';
      CREATE INDEX IF NOT EXISTS idx_openclaw_instances_status
        ON openclaw_instances(status);
      CREATE INDEX IF NOT EXISTS idx_openclaw_instances_updated
        ON openclaw_instances(updated_at DESC);
    `,
  },
  {
    name: '011_create_openclaw_deployments',
    sql: `
      CREATE TABLE IF NOT EXISTS openclaw_deployments (
        id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        instance_id   UUID NOT NULL REFERENCES openclaw_instances(id) ON DELETE CASCADE,
        kind          TEXT NOT NULL DEFAULT 'deploy'
                      CHECK (kind IN ('deploy','update','uninstall','doctor','backup','restart','other')),
        session_id    TEXT NOT NULL,
        stage         TEXT NOT NULL DEFAULT 'preflight',
        status        TEXT NOT NULL DEFAULT 'pending'
                      CHECK (status IN ('pending','running','success','failed','cancelled')),
        exit_code     INTEGER,
        error_code    TEXT,
        error_message TEXT,
        started_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        finished_at   TIMESTAMPTZ,
        operator      TEXT NOT NULL,
        meta          JSONB NOT NULL DEFAULT '{}'::jsonb
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_openclaw_deployments_active
        ON openclaw_deployments(instance_id)
        WHERE status IN ('pending','running');
      CREATE INDEX IF NOT EXISTS idx_openclaw_deployments_instance
        ON openclaw_deployments(instance_id, started_at DESC);
      CREATE INDEX IF NOT EXISTS idx_openclaw_deployments_status
        ON openclaw_deployments(status);
    `,
  },
  {
    name: '012_create_openclaw_deployment_events',
    sql: `
      CREATE TABLE IF NOT EXISTS openclaw_deployment_events (
        id            BIGSERIAL PRIMARY KEY,
        deployment_id UUID NOT NULL REFERENCES openclaw_deployments(id) ON DELETE CASCADE,
        ts            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        stream        TEXT NOT NULL CHECK (stream IN ('stdout','stderr','meta','stage')),
        stage         TEXT,
        content       TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_openclaw_dep_events_dep
        ON openclaw_deployment_events(deployment_id, id);
      CREATE INDEX IF NOT EXISTS idx_openclaw_dep_events_ts_brin
        ON openclaw_deployment_events USING BRIN (ts);
    `,
  },
  {
    name: '013_create_openclaw_backups',
    sql: `
      CREATE TABLE IF NOT EXISTS openclaw_backups (
        id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        instance_id     UUID NOT NULL REFERENCES openclaw_instances(id) ON DELETE CASCADE,
        filename        TEXT NOT NULL,
        size_bytes      BIGINT NOT NULL DEFAULT 0,
        remote_path     TEXT,
        local_path      TEXT NOT NULL,
        checksum_sha256 TEXT NOT NULL DEFAULT '',
        created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        created_by      TEXT NOT NULL,
        deleted_at      TIMESTAMPTZ
      );
      CREATE INDEX IF NOT EXISTS idx_openclaw_backups_instance
        ON openclaw_backups(instance_id, created_at DESC)
        WHERE deleted_at IS NULL;
    `,
  },
  {
    name: '014_create_openclaw_npm_versions',
    sql: `
      CREATE TABLE IF NOT EXISTS openclaw_npm_versions (
        version       TEXT PRIMARY KEY,
        channel       TEXT NOT NULL CHECK (channel IN ('stable','beta','dev')),
        published_at  TIMESTAMPTZ,
        fetched_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_openclaw_npm_versions_channel
        ON openclaw_npm_versions(channel);
      CREATE INDEX IF NOT EXISTS idx_openclaw_npm_versions_published
        ON openclaw_npm_versions(published_at DESC NULLS LAST);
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

/** 执行所有待执行的 OpenClaw 模块迁移 */
export async function runMigrations() {
  const client = await pool.connect()
  try {
    await ensureMigrationsTable(client)
    const executed = await getExecutedMigrations(client)

    for (const migration of migrations) {
      if (executed.has(migration.name)) continue

      console.log('[OpenClaw Migrate] Running:', migration.name)
      await client.query('BEGIN')
      try {
        await client.query(migration.sql)
        await client.query('INSERT INTO schema_migrations(name) VALUES($1)', [migration.name])
        await client.query('COMMIT')
        console.log('[OpenClaw Migrate] Done:', migration.name)
      } catch (err) {
        await client.query('ROLLBACK')
        throw new Error('[OpenClaw Migrate] ' + migration.name + ' failed: ' + err.message)
      }
    }

    console.log('[OpenClaw Migrate] All migrations up to date')
  } finally {
    client.release()
  }
}
