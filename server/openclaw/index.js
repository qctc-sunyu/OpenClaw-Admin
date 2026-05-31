/**
 * OpenClaw 实例管理 Express Router
 * 提供实例 CRUD、部署、运维动作、备份、SSE 事件流等全部 HTTP 接口
 */
import { Router } from 'express'
import crypto from 'crypto'
import { join } from 'path'
import { existsSync, createReadStream } from 'fs'
import os from 'os'
import * as repo from './repository.js'
import * as sseBus from './sse-bus.js'
import { encryptField, decryptField, makeHint } from './crypto.js'
import { writeOcAuditLog, OC_ACTIONS } from './audit.js'
import { startDeploySession, cancelDeploySession, generateSseSession } from './deployer/session.js'
import { restartGateway, startGateway, stopGateway } from './ops/gateway-control.js'
import { updateOpenClaw } from './ops/update.js'
import { uninstallOpenClaw } from './ops/uninstall.js'
import { createRemoteBackup } from './ops/backup.js'
import { runDoctor } from './ops/doctor.js'
import { checkHealth } from './ops/health.js'
import { startPoller, addFastPoll, removeFastPoll } from './poller.js'
import { fetchAndCacheVersions, getCachedVersions, getVersionCount } from './npm-versions.js'
import { gatewayManager } from './gateway-manager.js'

// 重导出 migrate.js 的 runMigrations 和 cancelStaleDeployments，供 server/index.js 在启动时调用
export { runMigrations } from './migrate.js'
export { cancelStaleDeployments } from './repository.js'

const router = Router()

/**
 * SSE 会话令牌存储，key 为 token，value 为 { ip, deploymentId, createdAt }
 * 令牌 15 分钟后自动过期
 */
const sseSessions = new Map()

/**
 * 创建并注册一个新的 SSE 会话令牌
 *
 * @param {string} prefix - 令牌前缀（dep/op）
 * @param {string} instanceId - 实例 ID
 * @param {string} ip - 客户端 IP（用于安全校验）
 * @returns {string} 生成的令牌
 */
function createSseToken(prefix, instanceId, ip) {
  const token = generateSseSession(prefix, instanceId)
  sseSessions.set(token, { ip, deploymentId: null, createdAt: Date.now() })
  setTimeout(() => sseSessions.delete(token), 15 * 60 * 1000)
  return token
}

/**
 * 从请求中提取操作人用户名
 *
 * @param {object} req - Express 请求对象
 * @returns {string} 操作人用户名
 */
function getOperator(req) {
  return req.user?.username || process.env.AUTH_USERNAME || 'admin'
}

// ── 实例列表 ──────────────────────────────────────────────────────
router.get('/', async (req, res) => {
  try {
    const { q, status, channel, page, pageSize, includeUninstalled } = req.query
    const result = await repo.listInstances({
      q, status, channel,
      page: parseInt(page) || 1,
      pageSize: Math.min(parseInt(pageSize) || 20, 100),
      includeUninstalled: includeUninstalled === 'true',
    })
    res.json(result)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// ── 全局 SSE 广播（实例状态变更、健康事件等） ────────────────────
router.get('/events', (req, res) => {
  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
  })
  res.flushHeaders()
  sseBus.subscribeGlobal(res)
  const hb = setInterval(() => { try { res.write(': heartbeat\n\n') } catch {} }, 30000)
  res.on('close', () => clearInterval(hb))
})

// ── 部署进度 SSE 流 ───────────────────────────────────────────────
router.get('/deploy/stream', (req, res) => {
  const { session } = req.query
  if (!session) return res.status(400).json({ error: 'missing session' })
  const info = sseSessions.get(session)
  if (!info) return res.status(401).json({ error: 'invalid session' })
  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
  })
  res.flushHeaders()
  sseBus.subscribe(session, res)
  const hb = setInterval(() => sseBus.emitHeartbeat(session), 15000)
  res.on('close', () => clearInterval(hb))
})

// ── 创建实例并启动部署 ────────────────────────────────────────────
router.post('/deploy', async (req, res) => {
  try {
    const {
      hostId, instanceName,
      installMethod = 'npm', channel = 'stable', requestedVersion,
      gatewayPort = 18789, gatewayBind = 'tailnet',
      gatewayAuthMode = 'token', gatewayToken,
      tailscaleServe = 'off', daemonRuntime = 'node', installDaemon = true,
      auth = {}, modelDefault,
    } = req.body

    if (!hostId || !instanceName) {
      return res.status(400).json({ error: 'hostId and instanceName are required', code: 'invalid-params' })
    }
    if (!auth.choice) {
      return res.status(400).json({ error: 'auth.choice is required', code: 'invalid-params' })
    }

    console.log(`[Deploy API] 收到部署请求 hostId=${hostId} instanceName=${instanceName} channel=${channel} method=${installMethod} authChoice=${auth.choice}`)

    // 校验主机存在且 TailScale 在线
    const db = (await import('./db.js')).default
    const { rows: hostRows } = await db.query(
      'SELECT id, tailscale_ip, tailscale_online, status FROM hosts WHERE id=$1',
      [hostId],
    )
    const host = hostRows[0]
    if (!host) return res.status(404).json({ error: 'Host not found', code: 'host-not-found' })
    if (!host.tailscale_online || !host.tailscale_ip) {
      return res.status(409).json({ error: 'Host TailScale offline', code: 'host-not-ready' })
    }

    // 检查该主机是否已有活跃实例（deploying/running/stopped 均阻止重新部署，failed 允许重试）
    const existing = await repo.listInstances({ page: 1, pageSize: 200 })
    const activeInst = existing.items.find(
      i => i.hostId === hostId && ['deploying', 'running', 'stopped'].includes(i.status),
    )
    const failedInst = existing.items.find(
      i => i.hostId === hostId && i.status === 'failed',
    )
    if (activeInst) {
      return res.status(409).json({ error: 'Instance already exists for this host', code: 'instance-exists' })
    }
    if (failedInst) {
      return res.status(409).json({
        error: '该主机已有部署失败的实例，请在实例详情页点击"重试部署"，或先删除该实例再重新部署',
        code: 'instance-failed-exists',
        failedInstanceId: failedInst.id,
      })
    }

    // 提取并加密 Provider API Key
    const actualToken = gatewayToken || crypto.randomBytes(32).toString('hex')
    const providerKey = auth.anthropicApiKey || auth.openaiApiKey || auth.geminiApiKey ||
      auth.zaiApiKey || auth.moonshotApiKey || auth.custom?.apiKey || null

    const instanceId = await repo.createInstance({
      hostId, instanceName, installMethod, channel, requestedVersion,
      gatewayPort, gatewayBind, gatewayAuthMode,
      gatewayTokenCipher: encryptField(actualToken),
      tailscaleServe, daemonRuntime,
      authChoice: auth.choice,
      authProviderKeyCipher: providerKey ? encryptField(providerKey) : null,
      authProviderKeyHint: providerKey ? makeHint(providerKey) : null,
      authCustomBaseUrl: auth.custom?.baseUrl || null,
      authCustomModelId: auth.custom?.modelId || null,
      authCustomCompatibility: auth.custom?.compatibility || null,
      modelDefault: modelDefault || null,
    })

    const operator = getOperator(req)
    const sseToken = createSseToken('dep', instanceId, req.ip)
    const deploymentId = await repo.createDeployment({
      instanceId, kind: 'deploy', sessionId: sseToken, operator,
    })
    sseSessions.get(sseToken).deploymentId = deploymentId

    // 异步启动部署，不阻塞响应
    startDeploySession(instanceId, deploymentId, sseToken, operator).catch(err => {
      console.error('[OpenClaw Deploy] Fatal error:', err.message)
    })

    console.log(`[Deploy API] 部署会话已创建 instanceId=${instanceId} deploymentId=${deploymentId} sseSession=${sseToken}`)
    res.status(201).json({
      instanceId, deploymentId, sseSession: sseToken,
      streamUrl: `/api/openclaw-instances/deploy/stream?session=${sseToken}`,
    })
  } catch (err) {
    console.error('[OpenClaw Deploy] Error:', err)
    res.status(500).json({ error: err.message, code: 'internal' })
  }
})

// ── 部署事件历史（支持增量拉取） ──────────────────────────────────
router.get('/deployments/:depId/events', async (req, res) => {
  try {
    const { afterId, limit } = req.query
    const result = await repo.listEvents(req.params.depId, {
      afterId: parseInt(afterId) || 0,
      limit: parseInt(limit) || 1000,
    })
    res.json(result)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// ── npm 版本列表（必须在 /:id 之前注册，否则 'versions' 被当作 UUID） ────
/** GET /versions — 返回缓存的 npm 版本列表 */
router.get('/versions', async (req, res) => {
  try {
    const { channel } = req.query
    const data = await getCachedVersions({ channel, limit: 30 })
    res.json(data)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/** POST /versions/refresh — 手动触发重新从 npm 拉取版本列表 */
router.post('/versions/refresh', async (req, res) => {
  try {
    const ok = await fetchAndCacheVersions()
    if (!ok) return res.status(502).json({ error: 'Failed to fetch from npm registry' })
    const data = await getCachedVersions({ limit: 30 })
    res.json({ ok: true, ...data })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// ── 删除实例（仅限 failed/stopped 状态） ─────────────────────────
router.delete('/:id', async (req, res) => {
  try {
    const inst = await repo.getInstance(req.params.id)
    if (!inst) return res.status(404).json({ error: 'Not found' })
    if (!['failed', 'stopped'].includes(inst.status)) {
      return res.status(409).json({
        error: `只能删除 failed 或 stopped 状态的实例，当前状态为 '${inst.status}'`,
        code: 'invalid-status',
      })
    }
    await repo.deleteInstance(req.params.id)
    await writeOcAuditLog(inst.hostId, OC_ACTIONS.UNINSTALL, getOperator(req), {
      instanceId: req.params.id, action: 'delete',
    })
    sseBus.emitGlobal('instance.deleted', { instanceId: req.params.id })
    console.log(`[Instance] 删除实例 id=${req.params.id} name=${inst.instanceName} operator=${getOperator(req)}`)
    res.json({ ok: true })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// ── 实例详情 ──────────────────────────────────────────────────────
router.get('/:id', async (req, res) => {
  try {
    const inst = await repo.getInstance(req.params.id)
    if (!inst) return res.status(404).json({ error: 'Not found' })
    res.json(inst)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// ── 取消当前活跃部署 ──────────────────────────────────────────────
router.post('/:id/deploy/cancel', async (req, res) => {
  try {
    const active = await repo.getActiveDeployment(req.params.id)
    if (!active) return res.status(404).json({ error: 'No active deployment' })
    await cancelDeploySession(active.id)
    await repo.updateDeployment(active.id, {
      status: 'cancelled', finished_at: new Date().toISOString(),
    })
    await repo.updateInstance(req.params.id, { status: 'failed' })
    sseBus.emit(active.sessionId, 'deployment.cancelled', { stage: active.stage })
    res.status(202).json({ deploymentId: active.id })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// ── 重试部署 ──────────────────────────────────────────────────────
router.post('/:id/deploy/retry', async (req, res) => {
  try {
    const inst = await repo.getInstanceWithSecrets(req.params.id)
    if (!inst) return res.status(404).json({ error: 'Not found' })
    if (!['failed', 'deploying', 'uninstalled'].includes(inst.status)) {
      return res.status(409).json({
        error: `当前状态 '${inst.status}' 不允许重新部署，只有 failed/deploying/uninstalled 状态可重试`,
        code: 'invalid-status',
      })
    }
    // 若存在活跃部署会话（deploying 卡死场景），先取消再重建
    const activeDeployment = await repo.getActiveDeployment(inst.id)
    if (activeDeployment) {
      await cancelDeploySession(activeDeployment.id)
      await repo.updateDeployment(activeDeployment.id, {
        status: 'cancelled', error_code: 'retry-override', finished_at: new Date().toISOString(),
      })
      console.log(`[Deploy Retry] 已取消活跃会话 deploymentId=${activeDeployment.id}`)
    }
    const operator = getOperator(req)
    const sseToken = createSseToken('dep', req.params.id, req.ip)
    const deploymentId = await repo.createDeployment({
      instanceId: req.params.id, kind: 'deploy', sessionId: sseToken, operator,
    })
    sseSessions.get(sseToken).deploymentId = deploymentId
    await repo.updateInstance(req.params.id, { status: 'deploying' })
    startDeploySession(req.params.id, deploymentId, sseToken, operator).catch(console.error)
    res.status(201).json({
      instanceId: req.params.id, deploymentId, sseSession: sseToken,
      streamUrl: `/api/openclaw-instances/deploy/stream?session=${sseToken}`,
    })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// ── 运维动作（restart/start/stop/update/uninstall/backup/doctor/health） ──
router.post('/:id/action/:op', async (req, res) => {
  const { id, op } = req.params
  const body = req.body || {}
  const operator = getOperator(req)

  try {
    const instRow = await repo.getInstanceWithSecrets(id)
    if (!instRow) return res.status(404).json({ error: 'Not found' })

    // health 为同步快速操作，直接返回结果
    if (op === 'health') {
      const result = await checkHealth(instRow)
      if (result.ok) await repo.updateInstance(id, { last_health_at: new Date().toISOString() })
      await writeOcAuditLog(instRow.host_id, OC_ACTIONS.HEALTH, operator, { instanceId: id, ok: result.ok })
      return res.json({ ok: result.ok, raw: result.raw, at: new Date().toISOString() })
    }

    // 其余动作均为长时操作，通过 SSE 流推送进度
    const sseToken = createSseToken('op', id, req.ip)
    const kind = ['update', 'uninstall', 'backup', 'doctor'].includes(op) ? op : 'restart'
    const deploymentId = await repo.createDeployment({
      instanceId: id, kind, sessionId: sseToken, operator,
    })
    sseSessions.get(sseToken).deploymentId = deploymentId

    // 异步执行，不阻塞响应
    const runOp = async () => {
      try {
        await repo.updateDeployment(deploymentId, { status: 'running', stage: op })
        sseBus.emitStageStart(sseToken, op)

        if (op === 'restart' || op === 'start' || op === 'stop') {
          // Gateway 生命周期控制（同步短命令）
          const fn = op === 'restart' ? restartGateway : op === 'start' ? startGateway : stopGateway
          const result = await fn(instRow)
          sseBus.emitLog(sseToken, 'stdout', op, result.stdout)
          if (result.code === 0) {
            await repo.updateDeployment(deploymentId, {
              status: 'success', stage: 'done', exit_code: 0,
              finished_at: new Date().toISOString(),
            })
            sseBus.emit(sseToken, 'deployment.succeeded', { instanceId: id })
            await writeOcAuditLog(instRow.host_id, OC_ACTIONS.RESTART, operator, { instanceId: id })
          } else {
            throw new Error(result.stderr || 'Command failed')
          }

        } else if (op === 'update') {
          // 版本更新（流式）
          const stream = await updateOpenClaw(instRow, body)
          stream.on('stdout', (d) => sseBus.emitLog(sseToken, 'stdout', 'update', d.toString()))
          stream.on('stderr', (d) => sseBus.emitLog(sseToken, 'stderr', 'update', d.toString()))
          stream.on('close', async (code) => {
            if (code === 0) {
              await repo.updateDeployment(deploymentId, {
                status: 'success', stage: 'done', exit_code: 0,
                finished_at: new Date().toISOString(),
              })
              sseBus.emit(sseToken, 'deployment.succeeded', { instanceId: id })
              await writeOcAuditLog(instRow.host_id, OC_ACTIONS.UPDATE, operator, { instanceId: id })
            } else {
              await repo.updateDeployment(deploymentId, {
                status: 'failed', exit_code: code,
                finished_at: new Date().toISOString(),
              })
              sseBus.emit(sseToken, 'deployment.failed', { errorCode: 'update-failed', stage: 'update' })
            }
          })

        } else if (op === 'uninstall') {
          // 卸载前要求用户输入实例名称确认
          if (body.confirm !== instRow.instance_name) {
            throw new Error('Confirmation name mismatch')
          }
          const stream = await uninstallOpenClaw(instRow, body.scope)
          stream.on('stdout', (d) => sseBus.emitLog(sseToken, 'stdout', 'uninstall', d.toString()))
          stream.on('close', async (code) => {
            await repo.updateInstance(id, { status: 'uninstalled' })
            await repo.updateDeployment(deploymentId, {
              status: code === 0 ? 'success' : 'failed',
              exit_code: code, finished_at: new Date().toISOString(),
            })
            sseBus.emit(sseToken, code === 0 ? 'deployment.succeeded' : 'deployment.failed', { instanceId: id })
            sseBus.emitGlobal('instance.status-changed', { instanceId: id, from: instRow.status, to: 'uninstalled' })
            await writeOcAuditLog(instRow.host_id, OC_ACTIONS.UNINSTALL, operator, { instanceId: id })
          })

        } else if (op === 'backup') {
          // 备份（同步等待，结果写入 meta）
          const result = await createRemoteBackup(instRow, body, operator)
          await repo.updateDeployment(deploymentId, {
            status: 'success', stage: 'done', exit_code: 0,
            finished_at: new Date().toISOString(), meta: result,
          })
          sseBus.emitLog(sseToken, 'stdout', 'backup', JSON.stringify(result))
          sseBus.emit(sseToken, 'deployment.succeeded', { instanceId: id, ...result })
          await writeOcAuditLog(instRow.host_id, OC_ACTIONS.BACKUP_CREATE, operator, {
            instanceId: id, filename: result.filename,
          })

        } else if (op === 'doctor') {
          // 诊断（同步等待）
          const result = await runDoctor(instRow, body)
          await repo.updateDeployment(deploymentId, {
            status: result.code === 0 ? 'success' : 'failed',
            exit_code: result.code, finished_at: new Date().toISOString(),
          })
          sseBus.emitLog(sseToken, 'stdout', 'doctor', result.stdout)
          sseBus.emit(sseToken, result.code === 0 ? 'deployment.succeeded' : 'deployment.failed', { instanceId: id })
          await writeOcAuditLog(instRow.host_id, OC_ACTIONS.DOCTOR, operator, { instanceId: id })
        }
      } catch (err) {
        await repo.updateDeployment(deploymentId, {
          status: 'failed', error_message: err.message,
          finished_at: new Date().toISOString(),
        })
        sseBus.emit(sseToken, 'deployment.failed', {
          errorCode: 'op-error', errorMessage: err.message, stage: op,
        })
      }
    }
    runOp().catch(console.error)

    res.json({
      opId: deploymentId, sseSession: sseToken,
      streamUrl: `/api/openclaw-instances/deploy/stream?session=${sseToken}`,
    })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// ── 部署历史列表 ──────────────────────────────────────────────────
router.get('/:id/deployments', async (req, res) => {
  try {
    const result = await repo.listDeployments(req.params.id, {
      page: parseInt(req.query.page) || 1,
      pageSize: Math.min(parseInt(req.query.pageSize) || 20, 100),
      kind: req.query.kind,
      status: req.query.status,
    })
    res.json(result)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// ── 备份列表 ──────────────────────────────────────────────────────
router.get('/:id/backups', async (req, res) => {
  try {
    const items = await repo.listBackups(req.params.id)
    res.json({ items })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// ── 备份文件下载 ──────────────────────────────────────────────────
router.get('/:id/backups/:bkId/download', async (req, res) => {
  try {
    const backup = await repo.getBackup(req.params.bkId)
    if (!backup || backup.instanceId !== req.params.id) {
      return res.status(404).json({ error: 'Not found' })
    }
    const localPath = backup.localPath.startsWith('/')
      ? backup.localPath
      : join(process.env.BACKUP_ROOT || join(os.homedir(), '.openclaw-admin', 'backups'), backup.localPath)
    if (!existsSync(localPath)) return res.status(404).json({ error: 'File not found on disk' })
    res.set({
      'Content-Type': 'application/gzip',
      'Content-Disposition': `attachment; filename="${backup.filename}"`,
    })
    createReadStream(localPath).pipe(res)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// ── 备份软删除 / 硬删除 ───────────────────────────────────────────
router.delete('/:id/backups/:bkId', async (req, res) => {
  try {
    const backup = await repo.getBackup(req.params.bkId)
    if (!backup || backup.instanceId !== req.params.id) {
      return res.status(404).json({ error: 'Not found' })
    }
    if (req.query.hardDelete === 'true') {
      await repo.hardDeleteBackup(req.params.bkId)
    } else {
      await repo.softDeleteBackup(req.params.bkId)
    }
    await writeOcAuditLog(null, OC_ACTIONS.BACKUP_DELETE, getOperator(req), {
      instanceId: req.params.id, backupId: req.params.bkId,
    })
    res.json({ ok: true })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// ── 设为默认 Gateway：同时触发后端动态切换 ──────────────────────────
router.post('/:id/set-default', async (req, res) => {
  try {
    const instRow = await repo.getInstanceWithSecrets(req.params.id)
    if (!instRow) return res.status(404).json({ error: 'Not found' })
    // 先写 DB 标记（持久化用户选择）
    await repo.setDefaultGateway(req.params.id)
    await writeOcAuditLog(instRow.host_id, OC_ACTIONS.SET_DEFAULT, getOperator(req), { instanceId: req.params.id })
    sseBus.emitGlobal('instance.default-changed', { instanceId: req.params.id })

    // 触发后端实际连接切换（manager 内部会断开旧连接 → 构建 URL → 建立新连接）
    try {
      const { url } = await gatewayManager.switchToInstance(req.params.id)
      sseBus.emitGlobal('gateway.switched', { instanceId: req.params.id, url, state: 'connecting' })
      res.json({ ok: true, gatewayUrl: url, switched: true })
    } catch (switchErr) {
      console.error('[set-default] switchToInstance failed:', switchErr.message)
      // DB 标记已写入，但连接失败；返回 502 让前端提示用户
      res.status(502).json({ ok: false, error: `Failed to connect: ${switchErr.message}`, switched: false })
    }
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// ── 取消默认 Gateway：同时断开后端连接 ─────────────────────────────
router.post('/:id/unset-default', async (req, res) => {
  try {
    await repo.setDefaultGateway(null)
    await writeOcAuditLog(null, OC_ACTIONS.UNSET_DEFAULT, getOperator(req), { instanceId: req.params.id })
    sseBus.emitGlobal('instance.default-changed', { instanceId: req.params.id })

    // 若当前活跃的正是此实例，则断开
    if (gatewayManager.getActiveInstanceId() === req.params.id) {
      try {
        await gatewayManager.disconnectActive()
        sseBus.emitGlobal('gateway.switched', { instanceId: null, url: null, state: 'disconnected' })
      } catch (e) {
        console.warn('[unset-default] disconnectActive error:', e.message)
      }
    }
    res.json({ ok: true })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// ── 查询当前活跃 Gateway（后端实际连接的是哪个实例）──────────────
router.get('/active', (req, res) => {
  res.json({
    instanceId: gatewayManager.getActiveInstanceId(),
    state: gatewayManager.isActive() ? 'connected' : 'disconnected',
  })
})

// ── 仅切换连接（不改默认标记，用于临时查看其他实例）────────────────
router.post('/:id/connect', async (req, res) => {
  try {
    const instRow = await repo.getInstanceWithSecrets(req.params.id)
    if (!instRow) return res.status(404).json({ error: 'Not found' })
    const { url } = await gatewayManager.switchToInstance(req.params.id)
    sseBus.emitGlobal('gateway.switched', { instanceId: req.params.id, url, state: 'connecting' })
    res.json({ ok: true, gatewayUrl: url, switched: true })
  } catch (err) {
    console.error('[connect] failed:', err.message)
    res.status(502).json({ ok: false, error: err.message })
  }
})

// ── 断开当前活跃 Gateway（不改默认标记）────────────────────────────
router.post('/disconnect', async (req, res) => {
  try {
    await gatewayManager.disconnectActive()
    sseBus.emitGlobal('gateway.switched', { instanceId: null, url: null, state: 'disconnected' })
    res.json({ ok: true })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// ── 快速轮询订阅控制 ──────────────────────────────────────────────
router.post('/:id/observe', (req, res) => {
  addFastPoll(req.params.id)
  res.json({ ok: true })
})

router.delete('/:id/observe', (req, res) => {
  removeFastPoll(req.params.id)
  res.json({ ok: true })
})

// 模块加载时启动轮询器
startPoller()

// 启动时若版本表为空则立即拉取，之后每 24h 刷新一次
getVersionCount().then((count) => {
  if (count === 0) fetchAndCacheVersions().catch(console.warn)
}).catch(console.warn)
setInterval(() => fetchAndCacheVersions().catch(console.warn), 24 * 60 * 60 * 1000)

export default router
