/**
 * 部署会话状态机
 * 管理单次部署的完整生命周期：SSH 连接 → 脚本执行 → 状态更新 → SSE 广播
 */
import crypto from 'crypto'

/**
 * 将 base64url 字符串解码为 Buffer
 */
function base64UrlDecode(str) {
  const pad = (4 - (str.length % 4)) % 4
  const b64 = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(pad)
  return Buffer.from(b64, 'base64')
}

/**
 * 将 Buffer 编码为 base64url（与前端 device-identity.ts 格式一致）
 */
function base64UrlEncode(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/**
 * 从 Ed25519 原始私钥（base64url，32字节）推导原始公钥（base64url，32字节）
 * 使用 Node.js 内置 crypto：将原始字节包装成 PKCS8 DER，再从 SPKI DER 切片取公钥
 */
function deriveEd25519PublicKey(privateKeyBase64Url) {
  const rawKey = base64UrlDecode(privateKeyBase64Url)
  // PKCS8 DER 头（RFC 8037，Ed25519 OID 1.3.101.112）
  const pkcs8Header = Buffer.from('302e020100300506032b657004220420', 'hex')
  const pkcs8 = Buffer.concat([pkcs8Header, rawKey])
  const privKey = crypto.createPrivateKey({ key: pkcs8, format: 'der', type: 'pkcs8' })
  const pubKey = crypto.createPublicKey(privKey)
  // SPKI DER：前 12 字节是算法头，后 32 字节是原始公钥
  const spki = pubKey.export({ type: 'spki', format: 'der' })
  return base64UrlEncode(spki.slice(12))
}
import * as repo from '../repository.js'
import * as sseBus from '../sse-bus.js'
import { decryptField, encryptField } from '../crypto.js'
import { execStream } from './ssh-runner.js'
import { buildDeploymentEnv } from './env-builder.js'
import { buildInstallScript } from './install-script.js'
import { parseChunk } from './stages.js'
import { writeOcAuditLog, OC_ACTIONS } from '../audit.js'
import pool from '../db.js'

/** 当前活跃部署会话，key 为 deploymentId */
const activeSessions = new Map()

/**
 * 生成唯一的 SSE 会话 token
 *
 * @param {string} prefix - 前缀标识（如 dep/op）
 * @param {string} instanceId - 实例 ID
 * @returns {string} 唯一 token
 */
export function generateSseSession(prefix, instanceId) {
  const ts = Date.now().toString(36)
  const rand = crypto.randomBytes(4).toString('hex')
  return `${prefix}-${instanceId.slice(0, 8)}-${ts}-${rand}`
}

/**
 * 从数据库获取主机连接配置
 *
 * @param {string} hostId - 主机 ID
 * @returns {Promise<object|null>}
 */
async function getHostConfig(hostId) {
  const { rows } = await pool.query('SELECT * FROM hosts WHERE id=$1', [hostId])
  return rows[0] || null
}

/**
 * 启动一次部署会话，异步执行不阻塞调用方
 * 内部通过 execStream 在远端 SSH 执行安装脚本，逐行解析输出并通过 SSE 推送进度
 *
 * @param {string} instanceId - OpenClaw 实例 ID
 * @param {string} deploymentId - 部署记录 ID
 * @param {string} sseSession - SSE 会话 token
 * @param {string} operator - 操作人用户名
 */
export async function startDeploySession(instanceId, deploymentId, sseSession, operator) {
  const instanceRow = await repo.getInstanceWithSecrets(instanceId)
  if (!instanceRow) throw new Error('Instance not found')

  const hostRow = await getHostConfig(instanceRow.host_id)
  if (!hostRow) throw new Error('Host not found')

  console.log(`[Deploy] 开始部署 instanceId=${instanceId} deploymentId=${deploymentId} operator=${operator}`)
  console.log(`[Deploy] 实例: name=${instanceRow.instance_name} channel=${instanceRow.channel} method=${instanceRow.install_method}`)
  console.log(`[Deploy] 主机: hostId=${instanceRow.host_id} ip=${hostRow.ip} tailscale_ip=${hostRow.tailscale_ip} tailscale_online=${hostRow.tailscale_online}`)

  // 解密敏感字段
  const gatewayToken = instanceRow.gateway_token_cipher
    ? decryptField(instanceRow.gateway_token_cipher)
    : crypto.randomBytes(32).toString('hex')
  const providerKey = instanceRow.auth_provider_key_cipher
    ? decryptField(instanceRow.auth_provider_key_cipher) : null

  const decrypted = {
    gatewayToken, providerKey,
    customBaseUrl: instanceRow.auth_custom_base_url,
    customModelId: instanceRow.auth_custom_model_id,
    customApiKey: providerKey,
    customCompatibility: instanceRow.auth_custom_compatibility,
  }

  // 由 Admin 后端预先下载 install.sh，通过 base64 内嵌到部署脚本，避免远程服务器需要访问 openclaw.ai
  let preloadedInstallScript = null
  try {
    console.log('[Deploy] 正在从 openclaw.ai 预下载 install.sh...')
    const resp = await fetch('https://openclaw.ai/install.sh', { signal: AbortSignal.timeout(30000) })
    if (resp.ok) {
      preloadedInstallScript = await resp.text()
      console.log(`[Deploy] install.sh 预下载成功，大小=${preloadedInstallScript.length} 字节`)
    } else {
      console.warn(`[Deploy] install.sh 预下载失败 HTTP ${resp.status}，将由远程服务器自行 curl 下载`)
    }
  } catch (err) {
    console.warn(`[Deploy] install.sh 预下载失败: ${err.message}，将由远程服务器自行 curl 下载`)
  }

  // 推导 admin 后端设备公钥，用于在远端 paired.json 中注册，使 gateway 允许 admin 连接
  let adminDeviceId = process.env.OPENCLAW_DEVICE_ID || null
  let adminDevicePubKey = null
  if (adminDeviceId && process.env.OPENCLAW_DEVICE_PRIVATE_KEY) {
    try {
      adminDevicePubKey = deriveEd25519PublicKey(process.env.OPENCLAW_DEVICE_PRIVATE_KEY)
    } catch (err) {
      console.warn('[Deploy] 无法推导 admin 设备公钥，将跳过 paired.json 注册:', err.message)
      adminDeviceId = null
    }
  }

  // 构建脚本
  const { envBlock, onboardFlags } = buildDeploymentEnv(instanceRow, decrypted, { adminDeviceId, adminDevicePubKey })
  const script = buildInstallScript(envBlock, onboardFlags, preloadedInstallScript)

  await repo.updateDeployment(deploymentId, { status: 'running', stage: 'preflight' })
  await writeOcAuditLog(instanceRow.host_id, OC_ACTIONS.DEPLOY_START, operator, { instanceId, deploymentId })

  // 按 gateway_bind 选择目标 IP：tailnet 优先使用 TailScale IP
  const useIp = (instanceRow.gateway_bind === 'tailnet' && hostRow.tailscale_ip)
    ? hostRow.tailscale_ip : hostRow.ip

  console.log(`[Deploy] SSH 目标: ${useIp}:${hostRow.ssh_port || 22} user=${hostRow.ssh_user} authType=${hostRow.auth_type}`)
  console.log(`[Deploy] Gateway 绑定: ${instanceRow.gateway_bind} port=${instanceRow.gateway_port}`)

  const connConfig = {
    ip: useIp,
    sshPort: hostRow.ssh_port,
    sshUser: hostRow.ssh_user,
    authType: hostRow.auth_type,
    sshPassword: hostRow.auth_type !== 'key'
      ? (hostRow.ssh_password ? decryptField(hostRow.ssh_password) : '') : null,
    sshKey: hostRow.auth_type === 'key' && hostRow.ssh_key
      ? decryptField(hostRow.ssh_key) : null,
  }

  // 心跳定时器，防止 SSE 连接超时断开
  const heartbeatInterval = setInterval(() => sseBus.emitHeartbeat(sseSession), 15000)
  let currentStage = 'preflight'
  const stageTimestamps = {}
  const metaData = {}

  const stream = execStream(connConfig, script, 1200000)
  activeSessions.set(deploymentId, {
    stream,
    cancel: async () => {
      stream.kill('TERM')
      setTimeout(() => stream.kill('KILL'), 5000)
    },
  })

  // 处理 stdout：解析 ::stage:: / ::meta:: / 普通日志
  stream.on('stdout', async (data) => {
    const text = data.toString()
    const { events, newStage } = parseChunk(text, currentStage)
    for (const evt of events) {
      // DB 约束只允许 stdout/stderr/meta/stage，将 error 类型映射为 stderr
      const streamCol = evt.type === 'log' ? 'stdout' : evt.type === 'error' ? 'stderr' : evt.type
      await repo.insertEvent(deploymentId, streamCol, evt.stage, evt.content || JSON.stringify(evt))
      if (evt.type === 'stage') {
        if (currentStage !== evt.stage) {
          if (stageTimestamps[currentStage]) {
            const elapsed = Date.now() - stageTimestamps[currentStage]
            console.log(`[Deploy] 阶段完成: ${currentStage} (${elapsed}ms) deploymentId=${deploymentId}`)
            sseBus.emitStageEnd(sseSession, currentStage, 'ok', elapsed)
          }
          currentStage = evt.stage
          stageTimestamps[currentStage] = Date.now()
          console.log(`[Deploy] 阶段开始: ${currentStage} deploymentId=${deploymentId}`)
          sseBus.emitStageStart(sseSession, currentStage)
          await repo.updateDeployment(deploymentId, { stage: currentStage })
        }
      } else if (evt.type === 'meta') {
        metaData[evt.key] = evt.value
        // 记录远端进程 PID，用于后续 kill
        if (evt.key === 'wrapper-pid') stream.setWrapperPid(parseInt(evt.value))
        sseBus.emitMeta(sseSession, { [evt.key]: evt.value })
      } else if (evt.type === 'log') {
        sseBus.emitLog(sseSession, 'stdout', currentStage, evt.content)
      }
    }
    currentStage = newStage
  })

  // 处理 stderr：直接转发到 SSE
  stream.on('stderr', async (data) => {
    const lines = data.toString().split('\n')
    for (const line of lines) {
      if (!line) continue
      await repo.insertEvent(deploymentId, 'stderr', currentStage, line)
      sseBus.emitLog(sseSession, 'stderr', currentStage, line)
    }
  })

  // 脚本执行结束
  stream.on('close', async (code) => {
    clearInterval(heartbeatInterval)
    activeSessions.delete(deploymentId)
    console.log(`[Deploy] 部署脚本结束 instanceId=${instanceId} deploymentId=${deploymentId} exitCode=${code}`)
    if (code === 0) {
      const finalVersion = metaData['final-version'] || metaData['installed-version'] || null
      const tsIp = metaData['tailscale-ip'] || null
      const gatewayUrl = tsIp
        ? `ws://${tsIp}:${instanceRow.gateway_port}`
        : `ws://127.0.0.1:${instanceRow.gateway_port}`
      const tokenCipher = encryptField(gatewayToken)
      console.log(`[Deploy] 回写 gateway_token_cipher instanceId=${instanceId} tokenPrefix=${gatewayToken.slice(0, 8)}...`)
      await repo.updateInstance(instanceId, {
        status: 'running',
        version: finalVersion,
        last_health_at: new Date().toISOString(),
        // 部署时可能随机生成了 token（DB 原先为空），回写确保连接时能匹配
        gateway_token_cipher: tokenCipher,
      })
      await repo.updateDeployment(deploymentId, {
        status: 'success', stage: 'done', exit_code: 0,
        finished_at: new Date().toISOString(), meta: metaData,
      })
      await writeOcAuditLog(instanceRow.host_id, OC_ACTIONS.DEPLOY_SUCCEED, operator, { instanceId, deploymentId, version: finalVersion })
      console.log(`[Deploy] ✓ 部署成功 instanceId=${instanceId} version=${finalVersion} gatewayUrl=${gatewayUrl}`)
      sseBus.emit(sseSession, 'deployment.succeeded', { instanceId, version: finalVersion, gatewayUrl })
      sseBus.emitGlobal('instance.status-changed', { instanceId, from: 'deploying', to: 'running' })
    } else {
      const errorCode = code === 124 ? 'timeout' : code === -1 ? 'ssh-error' : 'install-failed'
      console.error(`[Deploy] ✗ 部署失败 instanceId=${instanceId} deploymentId=${deploymentId} errorCode=${errorCode} stage=${currentStage}`)
      await repo.updateInstance(instanceId, { status: 'failed' })
      await repo.updateDeployment(deploymentId, {
        status: 'failed', stage: currentStage, exit_code: code,
        error_code: errorCode, finished_at: new Date().toISOString(),
      })
      await writeOcAuditLog(instanceRow.host_id, OC_ACTIONS.DEPLOY_FAIL, operator, { instanceId, deploymentId, errorCode })
      sseBus.emit(sseSession, 'deployment.failed', { errorCode, stage: currentStage })
      sseBus.emitGlobal('instance.status-changed', { instanceId, from: 'deploying', to: 'failed' })
    }
  })

  // SSH 连接级错误（无法建立连接）
  stream.on('error', async (err) => {
    clearInterval(heartbeatInterval)
    activeSessions.delete(deploymentId)
    console.error(`[Deploy] SSH 连接失败 instanceId=${instanceId} deploymentId=${deploymentId} → ${err.message}`)
    await repo.updateInstance(instanceId, { status: 'failed' })
    await repo.updateDeployment(deploymentId, {
      status: 'failed', stage: 'preflight', exit_code: -1,
      error_code: 'ssh-unreachable', error_message: err.message,
      finished_at: new Date().toISOString(),
    })
    sseBus.emit(sseSession, 'deployment.failed', {
      errorCode: 'ssh-unreachable', errorMessage: err.message, stage: 'preflight',
    })
    sseBus.emitGlobal('instance.status-changed', { instanceId, from: 'deploying', to: 'failed' })
  })
}

/**
 * 取消进行中的部署会话
 *
 * @param {string} deploymentId - 部署记录 ID
 * @returns {Promise<boolean>} 是否找到并取消了活跃会话
 */
export async function cancelDeploySession(deploymentId) {
  const session = activeSessions.get(deploymentId)
  if (!session) return false
  await session.cancel()
  activeSessions.delete(deploymentId)
  return true
}

/**
 * 获取活跃会话对象（用于外部查询状态）
 *
 * @param {string} deploymentId
 * @returns {object|undefined}
 */
export function getActiveSession(deploymentId) {
  return activeSessions.get(deploymentId)
}
