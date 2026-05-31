/**
 * TailScale Auth Key 数据访问层
 * 封装 ts_auth_key 表的 CRUD，管理 Auth Key 本地镜像
 * 重要：raw_key_enc 展示一次后立即清 NULL（见 revealAndClear）
 */
import pool from '../db.js'
import { encryptField, decryptField } from '../crypto.js'

/** 将数据库行转为 API 响应对象 */
function rowToAuthKey(row) {
  return {
    id: row.id,
    tsKeyId: row.ts_key_id,
    description: row.description,
    reusable: row.reusable,
    ephemeral: row.ephemeral,
    preauthorized: row.preauthorized,
    tags: row.tags || [],
    purpose: row.purpose,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
    revealable: row.raw_key_enc != null,
    createdBy: row.created_by,
    createdAt: row.created_at,
  }
}

/**
 * 列出所有 Auth Key（按创建时间倒序）
 * @param {{includeRevoked?: boolean}} opts
 */
export async function listAuthKeys({ includeRevoked = false } = {}) {
  const where = includeRevoked ? '' : 'WHERE revoked_at IS NULL'
  const { rows } = await pool.query(
    `SELECT * FROM ts_auth_key ${where} ORDER BY created_at DESC`
  )
  return rows.map(rowToAuthKey)
}

/**
 * 根据 UUID 获取单个 Auth Key
 */
export async function getAuthKeyById(id) {
  const { rows } = await pool.query('SELECT * FROM ts_auth_key WHERE id = $1', [id])
  return rows.length ? rowToAuthKey(rows[0]) : null
}

/**
 * 根据 Tailscale ts_key_id 获取 Auth Key
 */
export async function getAuthKeyByTsKeyId(tsKeyId) {
  const { rows } = await pool.query('SELECT * FROM ts_auth_key WHERE ts_key_id = $1', [tsKeyId])
  return rows.length ? rowToAuthKey(rows[0]) : null
}

/**
 * 创建本地 Auth Key 镜像记录
 * @param {object} data
 */
export async function createAuthKey({
  tsKeyId,
  description,
  reusable = false,
  ephemeral = false,
  preauthorized = false,
  tags = [],
  expiresAt = null,
  rawKey = null,
  purpose = 'manual',
  createdBy = null,
}) {
  const rawKeyEnc = rawKey ? encryptField(rawKey) : null
  const { rows } = await pool.query(
    `INSERT INTO ts_auth_key(
       ts_key_id, description, reusable, ephemeral, preauthorized,
       tags, expires_at, raw_key_enc, purpose, created_by
     ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     RETURNING *`,
    [tsKeyId, description || null, reusable, ephemeral, preauthorized,
     tags, expiresAt, rawKeyEnc, purpose, createdBy]
  )
  return rowToAuthKey(rows[0])
}

/**
 * 一次性展示明文并立即清空 raw_key_enc
 * 若已被清空则返回 null（表示无法再次展示）
 */
export async function revealAndClear(id) {
  const { rows } = await pool.query(
    'SELECT raw_key_enc FROM ts_auth_key WHERE id = $1',
    [id]
  )
  if (!rows.length) return null
  if (!rows[0].raw_key_enc) return null

  const plainKey = decryptField(rows[0].raw_key_enc)

  // 立即清空，保证只能展示一次
  await pool.query(
    'UPDATE ts_auth_key SET raw_key_enc = NULL WHERE id = $1',
    [id]
  )

  return plainKey
}

/**
 * 标记 Auth Key 已撤销（设置 revoked_at，同步清空明文）
 */
export async function revokeAuthKey(id) {
  const { rows } = await pool.query(
    'UPDATE ts_auth_key SET revoked_at = NOW(), raw_key_enc = NULL WHERE id = $1 RETURNING *',
    [id]
  )
  return rows.length ? rowToAuthKey(rows[0]) : null
}

/**
 * 通过 ts_key_id 标记撤销（用于 poller 同步 TS 侧状态）
 */
export async function revokeAuthKeyByTsKeyId(tsKeyId) {
  await pool.query(
    'UPDATE ts_auth_key SET revoked_at = NOW(), raw_key_enc = NULL WHERE ts_key_id = $1',
    [tsKeyId]
  )
}

/**
 * 获取即将过期（N 天内）的 Auth Key 列表
 */
export async function getExpiringSoonKeys(days = 7) {
  const { rows } = await pool.query(
    `SELECT * FROM ts_auth_key
     WHERE revoked_at IS NULL
       AND expires_at IS NOT NULL
       AND expires_at BETWEEN NOW() AND NOW() + $1::interval
     ORDER BY expires_at ASC`,
    [`${days} days`]
  )
  return rows.map(rowToAuthKey)
}
