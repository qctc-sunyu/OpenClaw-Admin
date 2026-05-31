/**
 * OpenClaw 管理模块数据仓库
 */
import pool from './db.js'

function rowToInstance(row) {
  if (!row) return null
  return {
    id: row.id, hostId: row.host_id, instanceName: row.instance_name,
    installMethod: row.install_method, version: row.version,
    requestedVersion: row.requested_version, channel: row.channel,
    gatewayPort: row.gateway_port, gatewayBind: row.gateway_bind,
    gatewayAuthMode: row.gateway_auth_mode,
    gatewayTokenHint: row.gateway_token_hint || null,
    tailscaleServe: row.tailscale_serve, workspacePath: row.workspace_path,
    stateDir: row.state_dir, daemonRuntime: row.daemon_runtime,
    authChoice: row.auth_choice, authProviderKeyHint: row.auth_provider_key_hint,
    authCustomBaseUrl: row.auth_custom_base_url, authCustomModelId: row.auth_custom_model_id,
    authCustomCompatibility: row.auth_custom_compatibility, modelDefault: row.model_default,
    status: row.status, isDefaultGateway: row.is_default_gateway,
    lastHealthAt: row.last_health_at?.toISOString() || null,
    lastVersionCheckedAt: row.last_version_checked_at?.toISOString() || null,
    notes: row.notes, createdAt: row.created_at?.toISOString(),
    updatedAt: row.updated_at?.toISOString(),
    host: row.h_id ? {
      id: row.h_id, name: row.h_name, ip: row.h_ip,
      tailscaleIp: row.h_tailscale_ip, tailscaleOnline: row.h_tailscale_online,
      sshPort: row.h_ssh_port,
    } : undefined,
    latestDeployment: row.latest_deployment || undefined,
  }
}

function rowToDeployment(row) {
  if (!row) return null
  return {
    id: row.id, instanceId: row.instance_id, kind: row.kind,
    sessionId: row.session_id, stage: row.stage, status: row.status,
    exitCode: row.exit_code, errorCode: row.error_code, errorMessage: row.error_message,
    startedAt: row.started_at?.toISOString(), finishedAt: row.finished_at?.toISOString() || null,
    operator: row.operator, meta: row.meta || {},
  }
}

function rowToBackup(row) {
  if (!row) return null
  return {
    id: row.id, instanceId: row.instance_id, filename: row.filename,
    sizeBytes: Number(row.size_bytes), localPath: row.local_path,
    checksumSha256: row.checksum_sha256, createdAt: row.created_at?.toISOString(),
    createdBy: row.created_by,
  }
}

const INSTANCE_JOIN = `
  SELECT i.*, h.id AS h_id, h.name AS h_name, h.ip AS h_ip,
    h.tailscale_ip AS h_tailscale_ip, h.tailscale_online AS h_tailscale_online,
    h.ssh_port AS h_ssh_port,
    (SELECT row_to_json(d) FROM (
       SELECT id, kind, stage, status, started_at, finished_at
       FROM openclaw_deployments WHERE instance_id=i.id ORDER BY started_at DESC LIMIT 1
     ) d) AS latest_deployment
  FROM openclaw_instances i LEFT JOIN hosts h ON h.id=i.host_id
`

export async function listInstances(opts = {}) {
  const { q = '', status, channel, page = 1, pageSize = 20, includeUninstalled = false } = opts
  const conds = []; const params = []
  if (!includeUninstalled) conds.push("i.status <> 'uninstalled'")
  if (status) { params.push(status); conds.push(`i.status=$${params.length}`) }
  if (channel) { params.push(channel); conds.push(`i.channel=$${params.length}`) }
  if (q) {
    params.push('%' + q.toLowerCase() + '%')
    conds.push(`(lower(i.instance_name) LIKE $${params.length} OR lower(h.name) LIKE $${params.length})`)
  }
  const where = conds.length ? 'WHERE ' + conds.join(' AND ') : ''
  const offset = (page - 1) * pageSize
  const dp = [...params, pageSize, offset]
  const [cnt, data] = await Promise.all([
    pool.query(`SELECT COUNT(*) FROM openclaw_instances i LEFT JOIN hosts h ON h.id=i.host_id ${where}`, params),
    pool.query(`${INSTANCE_JOIN} ${where} ORDER BY i.updated_at DESC LIMIT $${dp.length - 1} OFFSET $${dp.length}`, dp),
  ])
  return { items: data.rows.map(rowToInstance), total: parseInt(cnt.rows[0].count, 10), page, pageSize }
}

export async function getInstance(id) {
  const [rowRes, dc, bc] = await Promise.all([
    pool.query(INSTANCE_JOIN + ' WHERE i.id=$1', [id]),
    pool.query('SELECT COUNT(*) FROM openclaw_deployments WHERE instance_id=$1', [id]),
    pool.query('SELECT COUNT(*) FROM openclaw_backups WHERE instance_id=$1 AND deleted_at IS NULL', [id]),
  ])
  if (!rowRes.rows[0]) return null
  const inst = rowToInstance(rowRes.rows[0])
  inst.deploymentsCount = parseInt(dc.rows[0].count, 10)
  inst.backupsCount = parseInt(bc.rows[0].count, 10)
  return inst
}

export async function getInstanceWithSecrets(id) {
  const { rows } = await pool.query('SELECT * FROM openclaw_instances WHERE id=$1', [id])
  return rows[0] || null
}

export async function createInstance(data) {
  const {
    hostId, instanceName, installMethod, channel, requestedVersion,
    gatewayPort, gatewayBind, gatewayAuthMode, gatewayTokenCipher,
    tailscaleServe, daemonRuntime, authChoice, authProviderKeyCipher,
    authProviderKeyHint, authCustomBaseUrl, authCustomModelId,
    authCustomCompatibility, modelDefault,
  } = data
  const { rows } = await pool.query(`
    INSERT INTO openclaw_instances (
      host_id,instance_name,install_method,channel,requested_version,
      gateway_port,gateway_bind,gateway_auth_mode,gateway_token_cipher,
      tailscale_serve,daemon_runtime,auth_choice,auth_provider_key_cipher,
      auth_provider_key_hint,auth_custom_base_url,auth_custom_model_id,
      auth_custom_compatibility,model_default,status,updated_at
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,'deploying',NOW())
    RETURNING id
  `, [
    hostId, instanceName, installMethod, channel, requestedVersion || null,
    gatewayPort, gatewayBind, gatewayAuthMode, gatewayTokenCipher || null,
    tailscaleServe, daemonRuntime, authChoice || null,
    authProviderKeyCipher || null, authProviderKeyHint || null,
    authCustomBaseUrl || null, authCustomModelId || null,
    authCustomCompatibility || null, modelDefault || null,
  ])
  return rows[0].id
}

export async function updateInstance(id, fields) {
  const allowed = ['status', 'version', 'workspace_path', 'state_dir', 'last_health_at',
    'last_version_checked_at', 'is_default_gateway', 'notes', 'gateway_token_cipher']
  const sets = []; const params = []
  for (const [k, v] of Object.entries(fields)) {
    if (!allowed.includes(k)) continue
    params.push(v); sets.push(`${k}=$${params.length}`)
  }
  if (!sets.length) return
  sets.push('updated_at=NOW()'); params.push(id)
  await pool.query(`UPDATE openclaw_instances SET ${sets.join(',')} WHERE id=$${params.length}`, params)
}

export async function setDefaultGateway(id) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query('UPDATE openclaw_instances SET is_default_gateway=FALSE,updated_at=NOW()')
    if (id) await client.query('UPDATE openclaw_instances SET is_default_gateway=TRUE,updated_at=NOW() WHERE id=$1', [id])
    await client.query('COMMIT')
  } catch (e) { await client.query('ROLLBACK'); throw e }
  finally { client.release() }
}

export async function createDeployment({ instanceId, kind = 'deploy', sessionId, operator }) {
  const { rows } = await pool.query(
    'INSERT INTO openclaw_deployments (instance_id,kind,session_id,operator) VALUES ($1,$2,$3,$4) RETURNING id',
    [instanceId, kind, sessionId, operator]
  )
  return rows[0].id
}

export async function listDeployments(instanceId, opts = {}) {
  const { page = 1, pageSize = 20, kind, status } = opts
  const conds = ['instance_id=$1']; const params = [instanceId]
  if (kind) { params.push(kind); conds.push(`kind=$${params.length}`) }
  if (status) { params.push(status); conds.push(`status=$${params.length}`) }
  const where = 'WHERE ' + conds.join(' AND ')
  const offset = (page - 1) * pageSize
  const dp = [...params, pageSize, offset]
  const [cnt, data] = await Promise.all([
    pool.query(`SELECT COUNT(*) FROM openclaw_deployments ${where}`, params),
    pool.query(`SELECT * FROM openclaw_deployments ${where} ORDER BY started_at DESC LIMIT $${dp.length - 1} OFFSET $${dp.length}`, dp),
  ])
  return { items: data.rows.map(rowToDeployment), total: parseInt(cnt.rows[0].count, 10) }
}

export async function getDeployment(id) {
  const { rows } = await pool.query('SELECT * FROM openclaw_deployments WHERE id=$1', [id])
  return rowToDeployment(rows[0])
}

export async function getActiveDeployment(instanceId) {
  const { rows } = await pool.query(
    "SELECT * FROM openclaw_deployments WHERE instance_id=$1 AND status IN ('pending','running') LIMIT 1",
    [instanceId]
  )
  return rows[0] ? rowToDeployment(rows[0]) : null
}

export async function updateDeployment(id, fields) {
  const allowed = ['status', 'stage', 'exit_code', 'error_code', 'error_message', 'finished_at', 'meta']
  const sets = []; const params = []
  for (const [k, v] of Object.entries(fields)) {
    if (!allowed.includes(k)) continue
    params.push(v); sets.push(`${k}=$${params.length}`)
  }
  if (!sets.length) return
  params.push(id)
  await pool.query(`UPDATE openclaw_deployments SET ${sets.join(',')} WHERE id=$${params.length}`, params)
}

export async function insertEvent(deploymentId, stream, stage, content) {
  await pool.query(
    'INSERT INTO openclaw_deployment_events (deployment_id,stream,stage,content) VALUES ($1,$2,$3,$4)',
    [deploymentId, stream, stage || null, content]
  )
}

export async function listEvents(deploymentId, { afterId = 0, limit = 1000 } = {}) {
  const { rows } = await pool.query(
    'SELECT id,ts,stream,stage,content FROM openclaw_deployment_events WHERE deployment_id=$1 AND id>$2 ORDER BY id ASC LIMIT $3',
    [deploymentId, afterId, Math.min(limit, 5000)]
  )
  return {
    items: rows.map(r => ({ id: r.id, ts: r.ts?.toISOString(), stream: r.stream, stage: r.stage, content: r.content })),
    nextAfterId: rows.length ? rows[rows.length - 1].id : afterId,
    hasMore: rows.length === Math.min(limit, 5000),
  }
}

export async function createBackup({ instanceId, filename, sizeBytes, remotePath, localPath, checksumSha256, createdBy }) {
  const { rows } = await pool.query(
    'INSERT INTO openclaw_backups (instance_id,filename,size_bytes,remote_path,local_path,checksum_sha256,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id',
    [instanceId, filename, sizeBytes || 0, remotePath || null, localPath, checksumSha256 || '', createdBy]
  )
  return rows[0].id
}

export async function listBackups(instanceId) {
  const { rows } = await pool.query(
    'SELECT * FROM openclaw_backups WHERE instance_id=$1 AND deleted_at IS NULL ORDER BY created_at DESC',
    [instanceId]
  )
  return rows.map(rowToBackup)
}

export async function getBackup(id) {
  const { rows } = await pool.query('SELECT * FROM openclaw_backups WHERE id=$1', [id])
  return rows[0] ? rowToBackup(rows[0]) : null
}

export async function softDeleteBackup(id) {
  await pool.query('UPDATE openclaw_backups SET deleted_at=NOW() WHERE id=$1', [id])
}

export async function hardDeleteBackup(id) {
  await pool.query('DELETE FROM openclaw_backups WHERE id=$1', [id])
}

export async function cancelStaleDeployments() {
  await pool.query(
    "UPDATE openclaw_deployments SET status='cancelled',error_code='admin-restart',finished_at=NOW() WHERE status IN ('pending','running')"
  )
  await pool.query("UPDATE openclaw_instances SET status='failed',updated_at=NOW() WHERE status='deploying'")
}

/** 硬删除实例及其关联部署记录（仅允许 failed/stopped 状态调用） */
export async function deleteInstance(id) {
  await pool.query('DELETE FROM openclaw_instances WHERE id=$1', [id])
}
