/**
 * TailScale 模块操作审计日志
 * 记录本平台对 Tailscale API 发起的所有写操作，便于追溯
 * 写入 ts_audit_log 表；失败只打印警告，不阻断主流程
 */
import pool from './db.js'

/**
 * 写入一条审计日志（非阻塞）
 * @param {string} action - 操作类型，如 'account.configure' | 'device.delete'
 * @param {string|null} operator - 操作人（通常为登录用户名）
 * @param {string|null} target - 操作对象标识（device id / key id / 'acl'）
 * @param {object} [detail={}] - 操作详情（敏感字段需事先脱敏）
 * @param {'success'|'failure'} [status='success']
 * @param {string|null} [error] - 失败时的错误信息
 * @param {string|null} [requestIp] - 请求来源 IP
 */
export async function writeAudit(action, operator, target, detail = {}, status = 'success', error = null, requestIp = null) {
  try {
    await pool.query(
      `INSERT INTO ts_audit_log(action, operator, target, detail, status, error, request_ip)
       VALUES($1, $2, $3, $4, $5, $6, $7)`,
      [action, operator || 'system', target || null, JSON.stringify(detail), status, error || null, requestIp || null]
    )
  } catch (err) {
    console.warn(`[TailScale Audit] Failed to write audit log [${action}]:`, err.message)
  }
}

/**
 * 查询审计日志列表（按时间倒序）
 * @param {{action?: string, target?: string, page?: number, pageSize?: number}} options
 */
export async function listAuditLogs({ action, target, page = 1, pageSize = 50 } = {}) {
  const offset = (page - 1) * pageSize
  const params = []
  const conditions = []

  if (action) {
    params.push(`${action}%`)
    conditions.push(`action ILIKE $${params.length}`)
  }
  if (target) {
    params.push(target)
    conditions.push(`target = $${params.length}`)
  }

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''
  const countParams = [...params]
  const dataParams = [...params, pageSize, offset]

  const [countResult, dataResult] = await Promise.all([
    pool.query(`SELECT COUNT(*) FROM ts_audit_log ${where}`, countParams),
    pool.query(
      `SELECT id, action, operator, target, detail, status, error, request_ip, created_at
       FROM ts_audit_log ${where}
       ORDER BY created_at DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      dataParams
    ),
  ])

  return {
    items: dataResult.rows.map((r) => ({
      id: r.id,
      action: r.action,
      operator: r.operator,
      target: r.target,
      detail: r.detail,
      status: r.status,
      error: r.error,
      requestIp: r.request_ip,
      createdAt: r.created_at,
    })),
    total: parseInt(countResult.rows[0].count, 10),
  }
}
