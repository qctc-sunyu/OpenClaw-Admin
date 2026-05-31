/**
 * OpenClaw npm 版本列表抓取与缓存
 * 从 registry.npmjs.org 拉取 openclaw 所有版本，缓存到 openclaw_npm_versions 表
 */
import pool from './db.js'

const NPM_REGISTRY_URL = 'https://registry.npmjs.org/openclaw'

/**
 * 根据版本号推断发布通道
 * - 含 -beta/-next/-rc → beta
 * - 含 -alpha/-dev/-canary → dev
 * - 纯 semver（1.2.3）→ stable
 */
function inferChannel(version) {
  const lower = version.toLowerCase()
  if (lower.includes('-beta') || lower.includes('-next') || lower.includes('-rc')) return 'beta'
  if (lower.includes('-alpha') || lower.includes('-dev') || lower.includes('-canary')) return 'dev'
  return 'stable'
}

/**
 * 从 npm registry 拉取 openclaw 版本列表并 UPSERT 到数据库
 * 失败时只打 warning，不抛出，不影响部署主流程
 * @returns {Promise<boolean>} 是否成功
 */
export async function fetchAndCacheVersions() {
  let data
  try {
    const res = await fetch(NPM_REGISTRY_URL, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(15000),
    })
    if (!res.ok) throw new Error(`npm registry returned ${res.status}`)
    data = await res.json()
  } catch (err) {
    console.warn(`[OpenClaw Versions] Failed to fetch from npm: ${err.message}`)
    return false
  }

  const versions = data.versions || {}
  const time = data.time || {}

  const rows = Object.keys(versions).map((version) => ({
    version,
    channel: inferChannel(version),
    published_at: time[version] ? new Date(time[version]).toISOString() : null,
  }))

  if (!rows.length) {
    console.warn('[OpenClaw Versions] No versions found in npm response')
    return false
  }

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    for (const row of rows) {
      await client.query(
        `INSERT INTO openclaw_npm_versions (version, channel, published_at, fetched_at)
         VALUES ($1, $2, $3, NOW())
         ON CONFLICT (version) DO UPDATE
           SET channel = EXCLUDED.channel,
               published_at = EXCLUDED.published_at,
               fetched_at = NOW()`,
        [row.version, row.channel, row.published_at]
      )
    }
    await client.query('COMMIT')
    console.log(`[OpenClaw Versions] Cached ${rows.length} versions from npm`)
    return true
  } catch (err) {
    await client.query('ROLLBACK')
    console.warn(`[OpenClaw Versions] DB upsert failed: ${err.message}`)
    return false
  } finally {
    client.release()
  }
}

/**
 * 从数据库读取缓存的版本列表
 * @param {{ channel?: string, limit?: number }} opts
 * @returns {Promise<{ items: object[], distTags: object, fetchedAt: string|null }>}
 */
export async function getCachedVersions({ channel, limit = 30 } = {}) {
  const params = []
  const where = channel ? (params.push(channel), `WHERE channel = $1`) : ''

  const { rows } = await pool.query(
    `SELECT version, channel, published_at, fetched_at
     FROM openclaw_npm_versions
     ${where}
     ORDER BY published_at DESC NULLS LAST
     LIMIT ${Math.min(limit * 3, 300)}`,
    params
  )

  // 每个通道最多 limit 条
  const byChannel = {}
  for (const row of rows) {
    if (!byChannel[row.channel]) byChannel[row.channel] = []
    if (byChannel[row.channel].length < limit) {
      byChannel[row.channel].push({
        version: row.version,
        channel: row.channel,
        publishedAt: row.published_at?.toISOString() || null,
      })
    }
  }

  const items = Object.values(byChannel).flat().sort((a, b) => {
    if (!a.publishedAt) return 1
    if (!b.publishedAt) return -1
    return b.publishedAt.localeCompare(a.publishedAt)
  })

  const fetchedAt = rows[0]?.fetched_at?.toISOString() || null
  const distTags = {
    ...(byChannel.stable?.[0] ? { latest: byChannel.stable[0].version } : {}),
    ...(byChannel.beta?.[0]   ? { beta:   byChannel.beta[0].version   } : {}),
  }

  return { items, distTags, fetchedAt }
}

/** 返回数据库中已缓存的版本数，用于判断是否需要初始化抓取 */
export async function getVersionCount() {
  try {
    const { rows } = await pool.query('SELECT COUNT(*) FROM openclaw_npm_versions')
    return parseInt(rows[0].count, 10)
  } catch {
    return 0
  }
}
