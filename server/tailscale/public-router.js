/**
 * TailScale 公开路由（无需认证）
 * 挂载到 /provision/*，通过 token 本身鉴权（不经过 requireAuth）
 * 包含：方式 B curl 端点、方式 C 下载端点、脚本执行回调
 * 安全策略见 api.md §9 / security.md §3
 */
import { Router } from 'express'
import * as tokenRepo from './repository/provision-token.js'
import { renderScript, getDownloadFilename } from './scripts.js'
import { writeAudit } from './audit.js'
import { emit as sseBusEmit } from './sse-bus.js'

const router = Router()

/** 获取 Admin 公开 Base URL（优先 ADMIN_PUBLIC_BASE_URL 环境变量） */
function getAdminBaseUrl(req) {
  return process.env.ADMIN_PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`
}

// ── 方式 B：curl | bash 执行脚本 ────────────────────────────────────────────

router.get('/:token/install.sh', async (req, res) => {
  const { token } = req.params
  try {
    const record = await tokenRepo.validateToken(token, ['pending', 'delivered'])
    if (!record) {
      return res.status(410).type('text').send('# 此链接已过期或已使用，请重新生成接入脚本。\n')
    }
    if (record.deliveryMethod !== 'script-public') {
      return res.status(404).type('text').send('# 不支持的请求方式\n')
    }

    // 首次访问：pending → delivered
    if (record.status === 'pending') {
      await tokenRepo.markDelivered(token)
      sseBusEmit(token, 'delivered', { token: token.slice(0, 8) })
    }

    const script = await renderScript({
      token,
      hostnameHint: record.hostnameHint || 'openclaw-host',
      tags: record.tags,
      authKeyId: record.authKeyId,
      adminBaseUrl: getAdminBaseUrl(req),
      osHint: record.osHint,
    })

    await writeAudit('provision.download', 'public', token, { method: 'script-public' }, 'success')

    res.setHeader('Content-Type', 'text/x-shellscript')
    res.setHeader('Cache-Control', 'no-store')
    res.send(script)
  } catch (err) {
    console.error('[Public] install.sh error:', err.message)
    res.status(500).type('text').send(`# 服务器错误: ${err.message}\n`)
  }
})

// ── 方式 C：浏览器下载脚本文件 ───────────────────────────────────────────────

router.get('/:token/download', async (req, res) => {
  const { token } = req.params
  try {
    const record = await tokenRepo.validateToken(token, ['pending', 'delivered'])
    if (!record) {
      return res.status(410).type('text').send('# 此链接已过期或已使用，请重新生成接入脚本。\n')
    }
    if (record.deliveryMethod !== 'script-download') {
      return res.status(404).type('text').send('# 不支持的请求方式\n')
    }

    // 首次下载：pending → delivered
    if (record.status === 'pending') {
      await tokenRepo.markDelivered(token)
      sseBusEmit(token, 'delivered', { token: token.slice(0, 8) })
    }

    // 下载计数（超 10 次记审计告警）
    const count = await tokenRepo.incrementDownloadCount(token)
    if (count > 10) {
      await writeAudit('provision.download', 'public', token,
        { method: 'script-download', count, warning: 'excessive-downloads' }, 'success')
    }

    const script = await renderScript({
      token,
      hostnameHint: record.hostnameHint || 'openclaw-host',
      tags: record.tags,
      authKeyId: record.authKeyId,
      adminBaseUrl: getAdminBaseUrl(req),
      osHint: record.osHint,
    })

    const filename = getDownloadFilename(token)
    res.setHeader('Content-Type', 'application/x-sh')
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`)
    res.setHeader('Cache-Control', 'no-store')
    res.send(script)
  } catch (err) {
    console.error('[Public] download error:', err.message)
    res.status(500).type('text').send(`# 服务器错误: ${err.message}\n`)
  }
})

// ── 脚本执行回调（仅保存 payload，poller 负责匹配设备）────────────────────

router.post('/:token/callback', async (req, res) => {
  const { token } = req.params
  try {
    const record = await tokenRepo.validateToken(token, ['pending', 'delivered', 'used'])
    if (!record) {
      return res.status(410).json({ error: 'token expired or invalid' })
    }

    const { status, hostname, tailscaleIp } = req.body
    await tokenRepo.saveCallback(token, {
      status,
      hostname,
      tailscaleIp,
      receivedAt: new Date().toISOString(),
    })
    await writeAudit('provision.callback', 'public', token, { status, hostname, tailscaleIp }, 'success')

    res.json({ ok: true })
  } catch (err) {
    console.error('[Public] callback error:', err.message)
    res.status(500).json({ error: err.message })
  }
})

export default router
