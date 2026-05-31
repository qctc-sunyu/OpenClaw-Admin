/**
 * TailScale 账号配置数据访问层
 * 封装 ts_account 表的 CRUD，负责 API Key 的加解密与脱敏
 * ts_account 为单行表（unique index on (1)），通过 UPSERT 保持单条记录
 */
import pool from '../db.js'
import { encryptField, decryptField } from '../crypto.js'

/**
 * 将数据库行转为安全对象
 * withDecrypted=true 时额外返回 apiKeyPlain 供 api-client.js 使用
 */
function rowToAccount(row, withDecrypted = false) {
  const account = {
    id: row.id,
    tailnet: row.tailnet,
    apiKeyHint: row.api_key_hint,
    accountType: row.account_type,
    baseUrl: row.base_url,
    verifiedAt: row.verified_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
  if (withDecrypted) {
    account.apiKeyPlain = decryptField(row.api_key_enc)
  }
  return account
}

/**
 * 获取当前账号配置（含明文 key，仅供后端内部使用）
 * @returns {Promise<object|null>}
 */
export async function getAccount() {
  const { rows } = await pool.query('SELECT * FROM ts_account LIMIT 1')
  if (!rows.length) return null
  return rowToAccount(rows[0], true)
}

/**
 * 获取当前账号配置（脱敏，供前端展示）
 */
export async function getAccountPublic() {
  const { rows } = await pool.query('SELECT * FROM ts_account LIMIT 1')
  if (!rows.length) return null
  return rowToAccount(rows[0], false)
}

/**
 * 保存或更新账号配置（UPSERT，保持单行约束）
 * @param {{tailnet: string, apiKey: string, baseUrl?: string}} data
 * @returns {Promise<object>} 脱敏的账号对象
 */
export async function upsertAccount({ tailnet, apiKey, baseUrl = 'https://api.tailscale.com' }) {
  const apiKeyEnc = encryptField(apiKey)
  const hint = apiKey.length > 16
    ? `${apiKey.slice(0, 12)}…${apiKey.slice(-4)}`
    : `${apiKey.slice(0, 4)}…`

  const { rows } = await pool.query(
    `INSERT INTO ts_account(tailnet, api_key_enc, api_key_hint, base_url, updated_at)
     VALUES($1, $2, $3, $4, NOW())
     ON CONFLICT ((1))
     DO UPDATE SET
       tailnet      = EXCLUDED.tailnet,
       api_key_enc  = EXCLUDED.api_key_enc,
       api_key_hint = EXCLUDED.api_key_hint,
       base_url     = EXCLUDED.base_url,
       updated_at   = NOW()
     RETURNING *`,
    [tailnet, apiKeyEnc, hint, baseUrl]
  )
  return rowToAccount(rows[0], false)
}

/**
 * 标记凭证验证通过，更新 verified_at 为当前时间
 */
export async function setVerifiedAt() {
  await pool.query(
    'UPDATE ts_account SET verified_at = NOW() WHERE id = (SELECT id FROM ts_account LIMIT 1)'
  )
}

/**
 * 删除账号配置（清空全部凭证，仅留空表）
 */
export async function deleteAccount() {
  await pool.query('DELETE FROM ts_account')
}
