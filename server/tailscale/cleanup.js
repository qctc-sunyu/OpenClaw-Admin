/**
 * TailScale 模块定时清理任务
 * 每日凌晨 3:00 执行，清理过期数据、同步 Auth Key 状态
 * 由 server/index.js 在 migrations 完成后调用 startCleanup()
 */
import pool from './db.js'
import { getClient } from './api-client.js'
import { getAccount } from './repository/account.js'
import { revokeAuthKeyByTsKeyId } from './repository/auth-key.js'

/** 将已超时的 pending/delivered token 标记为 expired */
async function expireTokens() {
  const { rowCount } = await pool.query(
    `UPDATE ts_provision_token SET status='expired'
     WHERE status IN ('pending','delivered') AND expires_at < NOW()`
  ).catch(() => ({ rowCount: 0 }))
  if (rowCount > 0) console.log(`[TailScale Cleanup] Expired ${rowCount} provision tokens`)
}

/** 删除 30 天前的历史 provision token 记录 */
async function cleanupProvisionTokens() {
  const { rowCount } = await pool.query(
    `DELETE FROM ts_provision_token WHERE created_at < NOW() - INTERVAL '30 days'`
  ).catch(() => ({ rowCount: 0 }))
  if (rowCount > 0) console.log(`[TailScale Cleanup] Deleted ${rowCount} old provision tokens`)
}

/**
 * 清理 ACL 快照：90 天内全量保留，超出部分每天仅保留最早一条
 */
async function cleanupAclSnapshots() {
  const { rowCount } = await pool.query(`
    DELETE FROM ts_acl_snapshot
    WHERE created_at < NOW() - INTERVAL '90 days'
      AND id NOT IN (
        SELECT DISTINCT ON (DATE(created_at)) id
        FROM ts_acl_snapshot
        WHERE created_at < NOW() - INTERVAL '90 days'
        ORDER BY DATE(created_at), created_at ASC
      )
  `).catch(() => ({ rowCount: 0 }))
  if (rowCount > 0) console.log(`[TailScale Cleanup] Deleted ${rowCount} old ACL snapshots`)
}

/** 从 Tailscale API 同步已撤销的 Auth Key 到本地 revoked_at */
async function syncRevokedAuthKeys() {
  const account = await getAccount().catch(() => null)
  if (!account) return

  try {
    const client = await getClient()
    const result = await client.listAuthKeys()
    const tsKeyIds = new Set((result?.keys || []).map(k => k.id))

    const { rows: localKeys } = await pool.query(
      'SELECT id, ts_key_id FROM ts_auth_key WHERE revoked_at IS NULL'
    )
    for (const local of localKeys) {
      if (!tsKeyIds.has(local.ts_key_id)) {
        await revokeAuthKeyByTsKeyId(local.ts_key_id)
      }
    }
  } catch (err) {
    console.warn('[TailScale Cleanup] Auth key sync failed:', err.message)
  }
}

async function runCleanup() {
  console.log('[TailScale Cleanup] Starting daily cleanup...')
  await Promise.allSettled([
    expireTokens(),
    cleanupProvisionTokens(),
    cleanupAclSnapshots(),
    syncRevokedAuthKeys(),
  ])
  console.log('[TailScale Cleanup] Done')
}

let cleanupTimer = null

/**
 * 启动定时清理（首次立即执行，之后每日 03:00 触发）
 */
export function startCleanup() {
  runCleanup()

  function scheduleNext() {
    const now = new Date()
    const next = new Date(now)
    next.setDate(next.getDate() + 1)
    next.setHours(3, 0, 0, 0)
    cleanupTimer = setTimeout(() => {
      runCleanup()
      scheduleNext()
    }, next.getTime() - now.getTime())
  }

  scheduleNext()
  console.log('[TailScale Cleanup] Scheduled daily at 03:00')
}

export function stopCleanup() {
  if (cleanupTimer) {
    clearTimeout(cleanupTimer)
    cleanupTimer = null
  }
}
