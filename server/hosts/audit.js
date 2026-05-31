/**
 * 主机操作审计日志模块
 * 记录对主机的所有增删改查和连接操作，便于追溯
 */
import pool from './db.js'

/**
 * 写入一条审计日志（非阻塞，失败只打印警告不抛出异常）
 * @param {string} hostId
 * @param {string} action - 操作类型，如 'create'|'update'|'delete'|'test'|'terminal'
 * @param {string} operator - 操作人（通常为登录用户名）
 * @param {string} [detail] - 附加描述
 */
export async function writeAuditLog(hostId, action, operator, detail) {
  try {
    await pool.query(
      'INSERT INTO host_audit_logs(host_id, action, operator, detail) VALUES($1,$2,$3,$4)',
      [hostId, action, operator || 'system', detail || null]
    )
  } catch (err) {
    console.warn(`[Hosts Audit] Failed to write audit log for host ${hostId}:`, err.message)
  }
}

/**
 * 查询主机审计日志列表（按时间倒序）
 * @param {string} hostId
 * @param {{page?: number, pageSize?: number}} options
 * @returns {Promise<{items: object[], total: number}>}
 */
export async function listAuditLogs(hostId, { page = 1, pageSize = 50 } = {}) {
  const offset = (page - 1) * pageSize

  const [countResult, dataResult] = await Promise.all([
    pool.query('SELECT COUNT(*) FROM host_audit_logs WHERE host_id=$1', [hostId]),
    pool.query(
      `SELECT id, host_id, action, operator, detail, created_at
       FROM host_audit_logs WHERE host_id=$1
       ORDER BY created_at DESC
       LIMIT $2 OFFSET $3`,
      [hostId, pageSize, offset]
    ),
  ])

  return {
    items: dataResult.rows.map((r) => ({
      id: r.id,
      hostId: r.host_id,
      action: r.action,
      operator: r.operator,
      detail: r.detail,
      createdAt: r.created_at,
    })),
    total: parseInt(countResult.rows[0].count, 10),
  }
}
