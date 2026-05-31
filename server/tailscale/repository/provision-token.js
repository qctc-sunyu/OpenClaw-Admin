/**
 * TailScale Provision Token 数据访问层
 * 封装 ts_provision_token 表的 CRUD 与状态机转换
 * token 由 crypto.randomBytes(32).toString('hex') 生成（64 hex 字符）
 */
import { randomBytes } from 'crypto'
import pool from '../db.js'

/** 将数据库行转为 API 响应对象 */
function rowToToken(row) {
  return {
    token: row.token,
    hostnameHint: row.hostname_hint,
    tags: row.tags || [],
    authKeyId: row.auth_key_id,
    deliveryMethod: row.delivery_method,
    osHint: row.os_hint,
    status: row.status,
    hostId: row.host_id,
    tsDeviceId: row.ts_device_id,
    expiresAt: row.expires_at,
    deliveredAt: row.delivered_at,
    usedAt: row.used_at,
    createdBy: row.created_by,
    createdAt: row.created_at,
  }
}

/**
 * 创建新的 provision token
 * @param {{hostnameHint?: string, tags?: string[], authKeyId?: string, deliveryMethod: string, osHint?: string, expiresInSeconds?: number, createdBy?: string}} data
 */
export async function createToken({
  hostnameHint = null,
  tags = [],
  authKeyId = null,
  deliveryMethod,
  osHint = 'linux',
  expiresInSeconds = 600,
  createdBy = null,
}) {
  const token = randomBytes(32).toString('hex')
  const { rows } = await pool.query(
    `INSERT INTO ts_provision_token(
       token, hostname_hint, tags, auth_key_id, delivery_method, os_hint,
       expires_at, created_by
     ) VALUES($1,$2,$3,$4,$5,$6, NOW() + $7::interval,$8)
     RETURNING *`,
    [token, hostnameHint, tags, authKeyId, deliveryMethod, osHint,
     `${expiresInSeconds} seconds`, createdBy]
  )
  return rowToToken(rows[0])
}

/**
 * 按 token 获取记录
 */
export async function getToken(token) {
  const { rows } = await pool.query('SELECT * FROM ts_provision_token WHERE token = $1', [token])
  return rows.length ? rowToToken(rows[0]) : null
}

/**
 * 校验 token 是否可用（存在 + 未过期 + 指定状态）
 * @param {string} token
 * @param {string[]} allowedStatuses
 */
export async function validateToken(token, allowedStatuses = ['pending', 'delivered']) {
  const { rows } = await pool.query(
    `SELECT * FROM ts_provision_token
     WHERE token = $1 AND status = ANY($2) AND expires_at > NOW()`,
    [token, allowedStatuses]
  )
  return rows.length ? rowToToken(rows[0]) : null
}

/** 标记为 delivered（方式 B 首次 curl / 方式 C 首次下载） */
export async function markDelivered(token) {
  await pool.query(
    `UPDATE ts_provision_token SET status='delivered', delivered_at=NOW()
     WHERE token=$1 AND status='pending'`,
    [token]
  )
}

/** 标记为 used（设备已加入） */
export async function markUsed(token, { hostId = null, tsDeviceId = null } = {}) {
  await pool.query(
    `UPDATE ts_provision_token
     SET status='used', used_at=NOW(), host_id=$1, ts_device_id=$2
     WHERE token=$3`,
    [hostId, tsDeviceId, token]
  )
}

/** 标记为 failed */
export async function markFailed(token) {
  await pool.query(
    "UPDATE ts_provision_token SET status='failed' WHERE token=$1",
    [token]
  )
}

/** 撤销 token（管理员手动操作） */
export async function revokeToken(token) {
  await pool.query(
    "UPDATE ts_provision_token SET status='revoked' WHERE token=$1",
    [token]
  )
}

/** 保存脚本回调 payload（仅保存，不改变状态，由 poller 决定是否 used） */
export async function saveCallback(token, payload) {
  await pool.query(
    'UPDATE ts_provision_token SET callback_payload=$1 WHERE token=$2',
    [JSON.stringify(payload), token]
  )
}

/**
 * 方式 C 下载计数递增，返回当前下载次数
 * 超过 10 次时调用方应记录审计告警
 */
export async function incrementDownloadCount(token) {
  const { rows } = await pool.query(
    `UPDATE ts_provision_token
     SET callback_payload = jsonb_set(
       COALESCE(callback_payload, '{}'),
       '{downloadCount}',
       (COALESCE((callback_payload->>'downloadCount')::int, 0) + 1)::text::jsonb
     )
     WHERE token=$1 RETURNING callback_payload`,
    [token]
  )
  return rows[0]?.callback_payload?.downloadCount || 1
}
