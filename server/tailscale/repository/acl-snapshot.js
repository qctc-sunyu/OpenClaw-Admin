/**
 * TailScale ACL 本地快照数据访问层
 * 封装 ts_acl_snapshot 表，记录每次 ACL 保存/回滚的历史版本
 * 保留策略：90天内全量 + 超出部分每日保留一条，由 cleanup.js 定时执行
 */
import pool from '../db.js'

/** 将数据库行转为 API 响应对象（contentPreview 截取前 200 字符） */
function rowToSnapshot(row, full = false) {
  return {
    id: Number(row.id),
    etag: row.etag,
    comment: row.comment,
    operator: row.operator,
    source: row.source,
    ...(full ? { content: row.content } : { contentPreview: row.content?.slice(0, 200) }),
    createdAt: row.created_at,
  }
}

/**
 * 分页列出快照（按创建时间倒序）
 * @param {{page?: number, limit?: number}} opts
 */
export async function listSnapshots({ page = 1, limit = 20 } = {}) {
  const offset = (page - 1) * limit
  const [countResult, dataResult] = await Promise.all([
    pool.query('SELECT COUNT(*) FROM ts_acl_snapshot'),
    pool.query(
      `SELECT id, etag, comment, operator, source, LEFT(content, 200) AS content, created_at
       FROM ts_acl_snapshot ORDER BY created_at DESC LIMIT $1 OFFSET $2`,
      [limit, offset]
    ),
  ])
  return {
    items: dataResult.rows.map((r) => rowToSnapshot(r)),
    total: parseInt(countResult.rows[0].count, 10),
  }
}

/**
 * 获取单个快照完整内容
 */
export async function getSnapshot(id) {
  const { rows } = await pool.query('SELECT * FROM ts_acl_snapshot WHERE id = $1', [id])
  return rows.length ? rowToSnapshot(rows[0], true) : null
}

/**
 * 插入一条快照记录
 * @param {{etag?: string, content: string, comment?: string, operator?: string, source?: string}} data
 */
export async function insertSnapshot({ etag = null, content, comment = null, operator = null, source = 'save' }) {
  const { rows } = await pool.query(
    `INSERT INTO ts_acl_snapshot(etag, content, comment, operator, source)
     VALUES($1,$2,$3,$4,$5) RETURNING *`,
    [etag, content, comment, operator, source]
  )
  return rowToSnapshot(rows[0], true)
}

/**
 * 获取最新一条快照（用于乐观锁 ETag 比对）
 */
export async function getLatestSnapshot() {
  const { rows } = await pool.query(
    'SELECT * FROM ts_acl_snapshot ORDER BY created_at DESC LIMIT 1'
  )
  return rows.length ? rowToSnapshot(rows[0], true) : null
}
