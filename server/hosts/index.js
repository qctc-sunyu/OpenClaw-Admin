/**
 * 主机管理路由模块
 * 挂载到 /api/hosts，提供主机 CRUD、连接测试、系统信息、Web Terminal、审计日志接口
 * 由 server/index.js 通过 app.use('/api/hosts', authMiddleware, hostsRouter) 注册
 */
import { Router } from 'express'
import * as repo from './repository.js'
import * as audit from './audit.js'
import {
  testConnection,
  getSystemInfo,
  createShellSession,
  writeToSession,
  resizeSession,
  attachSseClient,
  closeSession,
} from './ssh-manager.js'
import { writeAudit as writeTsAudit } from '../tailscale/audit.js'

const router = Router()

/** 从请求中提取操作人名称 */
function getOperator(req) {
  return req.user || 'admin'
}

// ─── 主机列表 ────────────────────────────────────────────────────────────────

router.get('/', async (req, res) => {
  try {
    const { search = '', page = '1', pageSize = '20' } = req.query
    const result = await repo.findAll({
      search,
      page: parseInt(page, 10),
      pageSize: parseInt(pageSize, 10),
    })
    res.json({ success: true, data: result })
  } catch (err) {
    console.error('[Hosts] List error:', err.message)
    res.status(500).json({ success: false, error: err.message })
  }
})

// ─── 临时连接测试（用表单数据直接测试，不保存）─────────────────────────────
// 必须在 /:id 之前注册，避免路由冲突

router.post('/test', async (req, res) => {
  try {
    const result = await testConnection(req.body)
    res.json({ success: true, data: result })
  } catch (err) {
    res.status(500).json({ success: false, error: err.message })
  }
})

// ─── 创建主机 ────────────────────────────────────────────────────────────────

router.post('/', async (req, res) => {
  try {
    const host = await repo.create(req.body)
    await audit.writeAuditLog(host.id, 'create', getOperator(req), `创建主机 ${host.name} (${host.ip})`)
    res.status(201).json({ success: true, data: host })
  } catch (err) {
    console.error('[Hosts] Create error:', err.message)
    res.status(500).json({ success: false, error: err.message })
  }
})

// ─── 获取单个主机 ────────────────────────────────────────────────────────────

router.get('/:id', async (req, res) => {
  try {
    const host = await repo.findById(req.params.id)
    if (!host) return res.status(404).json({ success: false, error: 'Host not found' })
    res.json({ success: true, data: host })
  } catch (err) {
    res.status(500).json({ success: false, error: err.message })
  }
})

// ─── 更新主机 ────────────────────────────────────────────────────────────────

router.put('/:id', async (req, res) => {
  try {
    const host = await repo.update(req.params.id, req.body)
    if (!host) return res.status(404).json({ success: false, error: 'Host not found' })
    await audit.writeAuditLog(host.id, 'update', getOperator(req), `更新主机 ${host.name}`)
    res.json({ success: true, data: host })
  } catch (err) {
    console.error('[Hosts] Update error:', err.message)
    res.status(500).json({ success: false, error: err.message })
  }
})

// ─── 删除主机 ────────────────────────────────────────────────────────────────

router.delete('/:id', async (req, res) => {
  try {
    const host = await repo.findById(req.params.id)
    if (!host) return res.status(404).json({ success: false, error: 'Host not found' })
    // 先写审计日志再删除主机——ON DELETE CASCADE 会级联删 audit log，之后再插入会触发 FK 约束
    await audit.writeAuditLog(req.params.id, 'delete', getOperator(req), `删除主机 ${host.name} (${host.ip})`)
    await repo.remove(req.params.id)
    res.json({ success: true })
  } catch (err) {
    console.error('[Hosts] Delete error:', err.message)
    res.status(500).json({ success: false, error: err.message })
  }
})

// ─── 测试已保存主机的连接 ─────────────────────────────────────────────────────

router.post('/:id/test', async (req, res) => {
  try {
    const host = await repo.findById(req.params.id, true)
    if (!host) return res.status(404).json({ success: false, error: 'Host not found' })

    const result = await testConnection(host)
    await repo.updateStatus(req.params.id, result.success ? 'online' : 'offline')
    await audit.writeAuditLog(
      req.params.id, 'test', getOperator(req),
      result.success ? `连接成功，延迟 ${result.latency}ms` : `连接失败：${result.error}`
    )
    res.json({ success: true, data: result })
  } catch (err) {
    res.status(500).json({ success: false, error: err.message })
  }
})

// ─── 采集系统信息 ────────────────────────────────────────────────────────────

router.get('/:id/system-info', async (req, res) => {
  try {
    const host = await repo.findById(req.params.id, true)
    if (!host) return res.status(404).json({ success: false, error: 'Host not found' })

    const info = await getSystemInfo(host)
    res.json({ success: true, data: info })
  } catch (err) {
    console.error('[Hosts] System info error:', err.message)
    res.status(500).json({ success: false, error: err.message })
  }
})

// ─── 审计日志 ────────────────────────────────────────────────────────────────

router.get('/:id/audit', async (req, res) => {
  try {
    const { page = '1', pageSize = '50' } = req.query
    const result = await audit.listAuditLogs(req.params.id, {
      page: parseInt(page, 10),
      pageSize: parseInt(pageSize, 10),
    })
    res.json({ success: true, data: result })
  } catch (err) {
    res.status(500).json({ success: false, error: err.message })
  }
})

// ─── Web Terminal：创建 SSH Shell 会话 ───────────────────────────────────────

router.post('/:id/terminal', async (req, res) => {
  try {
    const host = await repo.findById(req.params.id, true)
    if (!host) return res.status(404).json({ success: false, error: 'Host not found' })

    const { sessionId } = await createShellSession(host, req.params.id)
    await audit.writeAuditLog(req.params.id, 'terminal', getOperator(req), `打开终端会话 ${sessionId}`)
    res.json({ success: true, data: { sessionId } })
  } catch (err) {
    console.error('[Hosts] Terminal create error:', err.message)
    res.status(500).json({ success: false, error: err.message })
  }
})

// ─── Web Terminal：SSE 输出流 ─────────────────────────────────────────────────

router.get('/:id/terminal/:sessionId/stream', (req, res) => {
  const { sessionId } = req.params

  res.setHeader('Content-Type', 'text/event-stream')
  res.setHeader('Cache-Control', 'no-cache')
  res.setHeader('Connection', 'keep-alive')
  res.setHeader('X-Accel-Buffering', 'no')
  res.flushHeaders()

  const detach = attachSseClient(sessionId, res)
  if (!detach) {
    res.write(`data: ${JSON.stringify({ type: 'error', error: 'Session not found' })}\n\n`)
    return res.end()
  }

  const heartbeat = setInterval(() => {
    try { res.write(': ping\n\n') } catch (_) {}
  }, 20000)

  req.on('close', () => {
    clearInterval(heartbeat)
    detach()
  })
})

// ─── Web Terminal：发送输入 ───────────────────────────────────────────────────

router.post('/:id/terminal/:sessionId/input', (req, res) => {
  try {
    const { data } = req.body
    writeToSession(req.params.sessionId, data)
    res.json({ success: true })
  } catch (err) {
    res.status(400).json({ success: false, error: err.message })
  }
})

// ─── Web Terminal：调整窗口大小 ───────────────────────────────────────────────

router.post('/:id/terminal/:sessionId/resize', (req, res) => {
  try {
    const { cols, rows } = req.body
    resizeSession(req.params.sessionId, cols, rows)
    res.json({ success: true })
  } catch (err) {
    res.status(400).json({ success: false, error: err.message })
  }
})

// ─── Web Terminal：关闭会话 ───────────────────────────────────────────────────

router.delete('/:id/terminal/:sessionId', (req, res) => {
  closeSession(req.params.sessionId)
  res.json({ success: true })
})

// ─── TailScale 绑定端点 ──────────────────────────────────────────────────────

function getOperatorFromReq(req) {
  return req.user || 'admin'
}

/** 手动将主机与 Tailscale 设备绑定 */
router.post('/:id/tailscale/link', async (req, res) => {
  try {
    const { tailscaleDeviceId } = req.body
    if (!tailscaleDeviceId) {
      return res.status(400).json({ success: false, error: 'tailscaleDeviceId required' })
    }

    // 从 Tailscale API 取设备信息（通过 tailscale 模块）
    let ip = null, hostname = null, tags = []
    try {
      const { getClient } = await import('../tailscale/api-client.js')
      const client = await getClient()
      const device = await client.getDevice(tailscaleDeviceId)
      ip = device.addresses?.[0] || null
      hostname = device.hostname || device.name || null
      tags = device.tags || []
    } catch { /* 无法获取时仍允许绑定 */ }

    const updated = await repo.linkTailscaleDevice(req.params.id, {
      deviceId: tailscaleDeviceId,
      ip,
      hostname,
      tags,
    })
    if (!updated) return res.status(404).json({ success: false, error: 'Host not found' })

    await writeTsAudit('host.link', getOperatorFromReq(req), tailscaleDeviceId,
      { hostId: req.params.id }, 'success', null, req.ip)
    res.json({ success: true, data: updated })
  } catch (err) {
    await writeTsAudit('host.link', 'unknown', req.params.id, {}, 'failure', err.message, req.ip)
    res.status(500).json({ success: false, error: err.message })
  }
})

/** 解绑主机与 Tailscale 设备 */
router.delete('/:id/tailscale/link', async (req, res) => {
  try {
    const updated = await repo.unlinkTailscaleDevice(req.params.id)
    if (!updated) return res.status(404).json({ success: false, error: 'Host not found' })
    await writeTsAudit('host.unlink', getOperatorFromReq(req), req.params.id, {}, 'success', null, req.ip)
    res.json({ success: true, data: updated })
  } catch (err) {
    res.status(500).json({ success: false, error: err.message })
  }
})

/** 切换主机连接偏好（公网 IP vs TailScale IP） */
router.patch('/:id/connect', async (req, res) => {
  try {
    const { preferredConnectIp, connectMode } = req.body
    const updated = await repo.updateConnectPreference(req.params.id, { preferredConnectIp, connectMode })
    if (!updated) return res.status(404).json({ success: false, error: 'Host not found' })
    res.json({ success: true, data: updated })
  } catch (err) {
    res.status(500).json({ success: false, error: err.message })
  }
})

export default router
