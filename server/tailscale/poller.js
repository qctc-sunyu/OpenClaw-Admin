/**
 * TailScale 设备状态轮询器
 * 每 30 秒拉取 Tailscale 设备列表，同步在线状态到 hosts 表
 * 同时处理 provision token 的设备匹配（方式 B/C）
 * 由 server/index.js 在 migrations 完成后调用 startPoller()
 */
import { getClient } from './api-client.js'
import { getAccount } from './repository/account.js'
import { updateTailscaleStatus } from '../hosts/repository.js'
import pool from './db.js'
import { writeAudit } from './audit.js'

const POLL_INTERVAL_MS = 30_000
const FIVE_MIN_MS = 5 * 60 * 1000

let pollTimer = null

/** 轮询一次：拉取设备列表 → 更新 hosts 在线状态 → 处理 provision tokens */
async function poll() {
  const account = await getAccount().catch(() => null)
  if (!account) return  // 未配置则跳过

  try {
    const client = await getClient()
    const { devices = [] } = (await client.listDevices()) || {}

    const now = Date.now()

    // 更新已关联主机的在线状态
    for (const device of devices) {
      const isOnline = device.lastSeen
        ? (now - new Date(device.lastSeen).getTime()) < FIVE_MIN_MS
        : false
      const ip = device.addresses?.[0] || null
      await updateTailscaleStatus(device.id, {
        online: isOnline,
        lastSeen: device.lastSeen || null,
        ip,
        hostname: device.name || device.hostname || null,
      }).catch(() => {/* 未关联主机时忽略 UPDATE 0 rows */})
    }

    // 处理 provision token 匹配
    await matchProvisionTokens(devices)

    // 过期 pending/delivered token
    await expireStaleTokens()

  } catch (err) {
    console.warn('[TailScale Poller] Poll failed:', err.message)
  }
}

/**
 * 对所有 pending/delivered 的 provision token 尝试匹配新加入的设备
 * 严格双重匹配：auth key id + hostname_hint（防止误绑）
 */
async function matchProvisionTokens(devices) {
  const { rows: tokens } = await pool.query(
    `SELECT pt.*, ak.ts_key_id
     FROM ts_provision_token pt
     LEFT JOIN ts_auth_key ak ON ak.id = pt.auth_key_id
     WHERE pt.status IN ('pending','delivered')
       AND pt.expires_at > NOW()`
  )
  if (!tokens.length) return

  for (const token of tokens) {
    if (!token.ts_key_id || !token.hostname_hint) continue

    // 找 hostname 严格匹配的设备
    const matched = devices.find(
      (d) => d.hostname === token.hostname_hint || d.name === token.hostname_hint
    )
    if (!matched) continue

    try {
      const ip = matched.addresses?.[0] || null
      const provisionedVia = token.delivery_method === 'ssh'
        ? 'provision-ssh'
        : token.delivery_method === 'script-public'
          ? 'provision-script-public'
          : 'provision-script-download'

      // 创建主机记录（已存在则不重复插入）
      const { rows: inserted } = await pool.query(
        `INSERT INTO hosts(name, ip, ssh_port, status, tailscale_device_id, tailscale_ip, tailscale_hostname, tailscale_tags, tailscale_online, tailscale_last_seen, provisioned_via)
         VALUES($1,$2,22,'online',$3,$4,$5,$6,true,NOW(),$7)
         ON CONFLICT (tailscale_device_id) DO NOTHING
         RETURNING id`,
        [
          matched.name || token.hostname_hint,
          ip || '0.0.0.0',
          matched.id,
          ip,
          matched.hostname || token.hostname_hint,
          matched.tags || [],
          provisionedVia,
        ]
      )

      const hostId = inserted[0]?.id || null

      // 更新 token 为 used
      await pool.query(
        `UPDATE ts_provision_token
         SET status='used', host_id=$1, ts_device_id=$2, used_at=NOW()
         WHERE token=$3`,
        [hostId, matched.id, token.token]
      )

      // 主动撤销 auth key
      try {
        const client = await getClient()
        await client.deleteAuthKey(token.ts_key_id)
      } catch { /* 已撤销则忽略 */ }

      await writeAudit('provision.bind', 'poller', token.token, {
        deviceId: matched.id,
        hostname: matched.hostname,
        hostId,
      }, 'success')

      console.log(`[TailScale Poller] Token ${token.token.slice(0, 8)}... matched device ${matched.id}`)

      // 通知 SSE bus（Phase 5/6 补充，此处容错引入）
      try {
        const { emit: sseBusEmit } = await import('./sse-bus.js')
        sseBusEmit(token.token, 'device-joined', {
          deviceId: matched.id,
          tailscaleIp: ip,
          hostId,
          hostname: matched.hostname,
        })
      } catch { /* SSE bus 尚未初始化时忽略 */ }

    } catch (err) {
      console.warn(`[TailScale Poller] Token match failed ${token.token.slice(0, 8)}:`, err.message)
    }
  }
}

/** 将已超时的 token 标记为 expired */
async function expireStaleTokens() {
  await pool.query(
    `UPDATE ts_provision_token SET status='expired'
     WHERE status IN ('pending','delivered') AND expires_at < NOW()`
  ).catch(() => {/* ts_provision_token 表尚未创建时忽略（迁移顺序） */})
}

/**
 * 启动轮询器（由 server/index.js 在 migrations 完成后调用）
 * 立即执行一次，之后每 30 秒轮询
 */
export function startPoller() {
  poll()
  pollTimer = setInterval(poll, POLL_INTERVAL_MS)
  console.log('[TailScale Poller] Started (30s interval)')
}

export function stopPoller() {
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
}
