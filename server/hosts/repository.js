/**
 * 主机数据访问层（Repository）
 * 封装 hosts 表的 CRUD 操作，负责：
 * - snake_case 列名 ↔ camelCase 字段名转换
 * - 敏感字段（ssh_password, ssh_key）加解密
 * - 对外接口统一返回脱敏数据，SSH 连接时按需解密
 */
import pool from './db.js'
import { encryptField, decryptField } from './crypto.js'

/**
 * 将数据库行（snake_case）转为 camelCase 对象
 * 默认对敏感字段脱敏，withDecrypted=true 时返回明文
 * @param {object} row
 * @param {boolean} withDecrypted
 */
function rowToHost(row, withDecrypted = false) {
  const host = {
    id: row.id,
    name: row.name,
    ip: row.ip,
    sshPort: row.ssh_port,
    osType: row.os_type,
    cloudProvider: row.cloud_provider,
    tags: row.tags || [],
    description: row.description,
    authType: row.auth_type,
    sshUser: row.ssh_user,
    status: row.status,
    lastCheckAt: row.last_check_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    // TailScale 关联字段（迁移 003 追加，列不存在时为 null）
    tailscaleDeviceId: row.tailscale_device_id ?? null,
    tailscaleIp: row.tailscale_ip ?? null,
    tailscaleHostname: row.tailscale_hostname ?? null,
    tailscaleTags: row.tailscale_tags ?? [],
    tailscaleOnline: row.tailscale_online ?? false,
    tailscaleLastSeen: row.tailscale_last_seen ?? null,
    preferredConnectIp: row.preferred_connect_ip ?? 'public',
    connectMode: row.connect_mode ?? 'ssh',
    provisionedVia: row.provisioned_via ?? 'manual',
  }

  if (withDecrypted) {
    host.sshPassword = decryptField(row.ssh_password)
    host.sshKey = decryptField(row.ssh_key)
  } else {
    // 脱敏：有值则显示占位符，无值则 null
    host.sshPassword = row.ssh_password ? '***' : null
    host.sshKey = row.ssh_key ? '***' : null
  }

  return host
}

/**
 * 将主机与 Tailscale 设备绑定（或更新绑定信息）
 * @param {string} hostId
 * @param {{deviceId: string, ip?: string, hostname?: string, tags?: string[]}} tsData
 */
export async function linkTailscaleDevice(hostId, { deviceId, ip = null, hostname = null, tags = [] }) {
  const { rows } = await pool.query(
    `UPDATE hosts SET
       tailscale_device_id = $1,
       tailscale_ip = $2,
       tailscale_hostname = $3,
       tailscale_tags = $4,
       updated_at = NOW()
     WHERE id = $5 RETURNING *`,
    [deviceId, ip, hostname, tags, hostId]
  )
  return rows.length ? rowToHost(rows[0]) : null
}

/**
 * 解绑主机的 Tailscale 设备关联
 */
export async function unlinkTailscaleDevice(hostId) {
  const { rows } = await pool.query(
    `UPDATE hosts SET
       tailscale_device_id = NULL,
       tailscale_ip = NULL,
       tailscale_hostname = NULL,
       tailscale_tags = '{}',
       tailscale_online = false,
       tailscale_last_seen = NULL,
       updated_at = NOW()
     WHERE id = $1 RETURNING *`,
    [hostId]
  )
  return rows.length ? rowToHost(rows[0]) : null
}

/**
 * 更新 Tailscale 在线状态（由 poller 调用）
 * @param {string} deviceId - tailscale_device_id 值
 * @param {{online: boolean, lastSeen?: string, ip?: string}} data
 */
export async function updateTailscaleStatus(deviceId, { online, lastSeen = null, ip = null, hostname = null }) {
  await pool.query(
    `UPDATE hosts SET
       tailscale_online = $1,
       tailscale_last_seen = $2,
       tailscale_ip = COALESCE($3, tailscale_ip),
       tailscale_hostname = COALESCE($4, tailscale_hostname),
       updated_at = NOW()
     WHERE tailscale_device_id = $5`,
    [online, lastSeen, ip, hostname, deviceId]
  )
}

/**
 * 更新主机连接偏好
 */
export async function updateConnectPreference(hostId, { preferredConnectIp, connectMode }) {
  const { rows } = await pool.query(
    `UPDATE hosts SET
       preferred_connect_ip = COALESCE($1, preferred_connect_ip),
       connect_mode = COALESCE($2, connect_mode),
       updated_at = NOW()
     WHERE id = $3 RETURNING *`,
    [preferredConnectIp || null, connectMode || null, hostId]
  )
  return rows.length ? rowToHost(rows[0]) : null
}

/**
 * 按 tailscale_device_id 查找关联的主机
 */
export async function findByTailscaleDeviceId(deviceId) {
  const { rows } = await pool.query('SELECT * FROM hosts WHERE tailscale_device_id = $1', [deviceId])
  return rows.length ? rowToHost(rows[0]) : null
}

/**
 * 查询主机列表，支持按关键字搜索
 * @param {{search?: string, page?: number, pageSize?: number}} options
 * @returns {Promise<{items: object[], total: number}>}
 */
export async function findAll({ search = '', page = 1, pageSize = 20 } = {}) {
  const offset = (page - 1) * pageSize
  const params = []
  let where = ''

  if (search) {
    params.push(`%${search}%`)
    where = `WHERE name ILIKE $1 OR ip ILIKE $1`
  }

  const countSql = `SELECT COUNT(*) FROM hosts ${where}`
  const dataSql = `
    SELECT * FROM hosts ${where}
    ORDER BY created_at DESC
    LIMIT $${params.length + 1} OFFSET $${params.length + 2}
  `

  const [countResult, dataResult] = await Promise.all([
    pool.query(countSql, params),
    pool.query(dataSql, [...params, pageSize, offset]),
  ])

  return {
    items: dataResult.rows.map((r) => rowToHost(r)),
    total: parseInt(countResult.rows[0].count, 10),
  }
}

/**
 * 按 ID 查询单条主机记录
 * @param {string} id
 * @param {boolean} withDecrypted - 是否返回解密后的凭证（供 SSH 使用）
 * @returns {Promise<object|null>}
 */
export async function findById(id, withDecrypted = false) {
  const { rows } = await pool.query('SELECT * FROM hosts WHERE id = $1', [id])
  if (!rows.length) return null
  return rowToHost(rows[0], withDecrypted)
}

/**
 * 创建主机记录
 * @param {object} data
 * @returns {Promise<object>} 新建的主机（脱敏）
 */
export async function create(data) {
  const {
    name, ip, sshPort = 22, osType, cloudProvider, tags = [],
    description, authType = 'password', sshUser, sshPassword, sshKey,
  } = data

  const { rows } = await pool.query(
    `INSERT INTO hosts
      (name, ip, ssh_port, os_type, cloud_provider, tags, description,
       auth_type, ssh_user, ssh_password, ssh_key, status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'unknown')
     RETURNING *`,
    [
      name, ip, sshPort, osType || null, cloudProvider || null,
      tags, description || null, authType, sshUser || null,
      encryptField(sshPassword), encryptField(sshKey),
    ]
  )

  return rowToHost(rows[0])
}

/**
 * 更新主机记录
 * 若 sshPassword/sshKey 传入空字符串，表示"保持原值不变"
 * @param {string} id
 * @param {object} data
 * @returns {Promise<object|null>} 更新后的主机（脱敏）
 */
export async function update(id, data) {
  const existing = await pool.query('SELECT * FROM hosts WHERE id = $1', [id])
  if (!existing.rows.length) return null

  const prev = existing.rows[0]
  const {
    name, ip, sshPort, osType, cloudProvider, tags,
    description, authType, sshUser, sshPassword, sshKey,
  } = data

  // 空字符串视为"保持原值不变"
  const newPassword = sshPassword === '' ? prev.ssh_password : encryptField(sshPassword)
  const newKey = sshKey === '' ? prev.ssh_key : encryptField(sshKey)

  const { rows } = await pool.query(
    `UPDATE hosts SET
      name=$1, ip=$2, ssh_port=$3, os_type=$4, cloud_provider=$5,
      tags=$6, description=$7, auth_type=$8, ssh_user=$9,
      ssh_password=$10, ssh_key=$11, updated_at=NOW()
     WHERE id=$12 RETURNING *`,
    [
      name ?? prev.name,
      ip ?? prev.ip,
      sshPort ?? prev.ssh_port,
      osType !== undefined ? osType : prev.os_type,
      cloudProvider !== undefined ? cloudProvider : prev.cloud_provider,
      tags ?? prev.tags,
      description !== undefined ? description : prev.description,
      authType ?? prev.auth_type,
      sshUser !== undefined ? sshUser : prev.ssh_user,
      newPassword,
      newKey,
      id,
    ]
  )

  return rowToHost(rows[0])
}

/**
 * 删除主机记录
 * @param {string} id
 * @returns {Promise<boolean>} 是否成功删除
 */
export async function remove(id) {
  const { rowCount } = await pool.query('DELETE FROM hosts WHERE id = $1', [id])
  return rowCount > 0
}

/**
 * 更新主机在线状态和最后检查时间
 * @param {string} id
 * @param {'online'|'offline'|'unknown'} status
 */
export async function updateStatus(id, status) {
  await pool.query(
    'UPDATE hosts SET status=$1, last_check_at=NOW(), updated_at=NOW() WHERE id=$2',
    [status, id]
  )
}
