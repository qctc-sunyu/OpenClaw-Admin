/**
 * TailScale 方式 A SSH 自动接入核心流程
 * 调用 installer.js 执行远端安装，通过 sse-bus.js 推送实时日志
 * sudoPassword 不落盘、不进日志（provisioning.md §3.2 安全策略）
 */
import { randomUUID } from 'crypto'
import { runSshInstall } from './installer.js'
import { getClient } from './api-client.js'
import * as authKeyRepo from './repository/auth-key.js'
import * as tokenRepo from './repository/provision-token.js'
import { linkTailscaleDevice } from '../hosts/repository.js'
import { emitLog, emitPhase, emitDone, emitError } from './sse-bus.js'
import { writeAudit } from './audit.js'

/**
 * 启动 SSH 自动接入流程（异步，通过 SSE 推送进度）
 * @param {string} hostId
 * @param {{tags?: string[], enableSsh?: boolean, sudoStrategy?: string, sudoPassword?: string}} opts
 * @param {string} operator
 * @returns {{ sessionId: string }} 立即返回 sessionId，前端通过 SSE 订阅进度
 */
export function runSshProvision(hostId, opts, operator) {
  const sessionId = `prov-ssh-${randomUUID().slice(0, 8)}`
  // 异步执行，不阻塞 HTTP 响应
  setImmediate(() => _doProvision(sessionId, hostId, opts, operator))
  return { sessionId }
}

async function _doProvision(sessionId, hostId, opts, operator) {
  let tokenRecord = null
  let authKeyTsId = null

  try {
    emitPhase(sessionId, 'connecting')

    // 创建一次性 auth key（preauthorized + single-use）
    const client = await getClient()
    const tsResult = await client.createAuthKey({
      reusable: false,
      ephemeral: false,
      preauthorized: true,
      tags: opts.tags || [],
      expirySeconds: 600,
      description: `provision-ssh-${hostId.slice(0, 8)}`,
    })
    const rawKey = tsResult.key
    authKeyTsId = tsResult.id
    const expiresAt = tsResult.expires ? new Date(tsResult.expires) : null

    // 本地镜像（加密存储，供 provision token 关联）
    const localKey = await authKeyRepo.createAuthKey({
      tsKeyId: authKeyTsId,
      description: `provision-ssh-${hostId.slice(0, 8)}`,
      reusable: false,
      ephemeral: false,
      preauthorized: true,
      tags: opts.tags || [],
      expiresAt,
      rawKey,
      purpose: 'provision-ssh',
      createdBy: operator,
    })

    tokenRecord = await tokenRepo.createToken({
      tags: opts.tags || [],
      authKeyId: localKey.id,
      deliveryMethod: 'ssh',
      osHint: 'linux',
      expiresInSeconds: 600,
      createdBy: operator,
    })

    await writeAudit('provision.create', operator, tokenRecord.token, { hostId, method: 'ssh' }, 'success')

    // 执行 SSH 安装（sudoPassword 仅在 runSshInstall 函数栈内存在）
    const { tailscaleIp } = await runSshInstall(
      hostId,
      {
        authKey: rawKey,
        tags: opts.tags || [],
        enableSsh: opts.enableSsh !== false,
        sudoStrategy: opts.sudoStrategy || 'root',
        sudoPassword: opts.sudoPassword || null,
      },
      (line) => emitLog(sessionId, line),
      (phase) => emitPhase(sessionId, phase)
    )

    // 尝试匹配刚加入的设备
    let deviceId = null
    let matchedHostname = null
    try {
      const devicesData = await client.listDevices()
      const devices = devicesData?.devices || []
      // 仅通过 tailscale IP 精确匹配，避免误用"最近在线"设备（可能匹配到其他主机）
      const matched = tailscaleIp
        ? devices.find((d) => d.addresses?.includes(tailscaleIp))
        : null
      if (matched) {
        deviceId = matched.id
        matchedHostname = matched.name || matched.hostname || null
      }
    } catch { /* 匹配失败不阻断 */ }

    // 更新主机 TailScale 关联
    if (deviceId || tailscaleIp) {
      await linkTailscaleDevice(hostId, {
        deviceId: deviceId || '',
        ip: tailscaleIp,
        hostname: matchedHostname,
        tags: opts.tags || [],
      }).catch(() => {})
    }

    await tokenRepo.markUsed(tokenRecord.token, { hostId, tsDeviceId: deviceId })

    // 主动撤销 auth key（双保险）
    await client.deleteAuthKey(authKeyTsId).catch(() => {})
    await authKeyRepo.revokeAuthKeyByTsKeyId(authKeyTsId).catch(() => {})

    await writeAudit('provision.bind', operator, tokenRecord.token, { hostId, deviceId, tailscaleIp }, 'success')

    emitDone(sessionId, { deviceId, tailscaleIp, hostId })

  } catch (err) {
    console.error('[TailScale Provision SSH]', err.message)
    if (tokenRecord) await tokenRepo.markFailed(tokenRecord.token).catch(() => {})
    if (authKeyTsId) {
      const c = await getClient().catch(() => null)
      await c?.deleteAuthKey(authKeyTsId).catch(() => {})
    }
    await writeAudit('provision.bind', operator, tokenRecord?.token || hostId, {}, 'failure', err.message)
    emitError(sessionId, err.message)
  }
}
