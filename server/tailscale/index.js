/**
 * TailScale 模块路由入口
 * 挂载到 /api/tailscale（需认证），由 server/index.js 注册
 * Phase 1-3：账号配置 + 设备管理 + Auth Key + ACL + DNS + 网络概览 + 审计日志
 */
import { Router } from 'express'
import * as accountRepo from './repository/account.js'
import * as authKeyRepo from './repository/auth-key.js'
import * as aclSnapshotRepo from './repository/acl-snapshot.js'
import * as tokenRepo from './repository/provision-token.js'
import { getClient, UpgradeRequiredError } from './api-client.js'
import { writeAudit, listAuditLogs } from './audit.js'
import { runSshProvision } from './provision.js'
import { getClient as getTsClient } from './api-client.js'
import { subscribe } from './sse-bus.js'
import { renderScript, getDownloadFilename } from './scripts.js'

const router = Router()

function getOperator(req) {
  return req.user || 'admin'
}

function handleError(res, err) {
  if (err.code === 'not-configured') {
    return res.status(400).json({ success: false, error: 'not-configured', message: 'Tailscale account not configured' })
  }
  if (err instanceof UpgradeRequiredError) {
    return res.status(403).json({ success: false, error: 'upgrade-required', message: err.message })
  }
  console.error('[TailScale]', err.message)
  return res.status(err.status || 500).json({ success: false, error: err.message })
}

// ── 账号配置 ──────────────────────────────────────────────────────────────

router.get('/account', async (req, res) => {
  try {
    const account = await accountRepo.getAccountPublic()
    res.json({ success: true, data: account })
  } catch (err) {
    handleError(res, err)
  }
})

router.put('/account', async (req, res) => {
  try {
    const { tailnet, apiKey, baseUrl = 'https://api.tailscale.com' } = req.body
    if (!tailnet || !apiKey) {
      return res.status(400).json({ success: false, error: 'tailnet and apiKey are required' })
    }

    // 验证凭证有效性
    const verifyUrl = `${baseUrl}/api/v2/tailnet/${encodeURIComponent(tailnet)}/devices?fields=default`
    const verifyRes = await fetch(verifyUrl, {
      headers: { Authorization: `Bearer ${apiKey}` },
    })
    if (verifyRes.status === 401) {
      return res.status(400).json({ success: false, error: 'invalid-api-key', message: 'API Key 无效' })
    }
    if (verifyRes.status === 404) {
      return res.status(400).json({ success: false, error: 'tailnet-not-found', message: 'Tailnet 不存在' })
    }
    if (!verifyRes.ok && verifyRes.status !== 403) {
      return res.status(400).json({ success: false, error: 'verify-failed', message: `验证失败: ${verifyRes.status}` })
    }

    await accountRepo.upsertAccount({ tailnet, apiKey, baseUrl })
    await accountRepo.setVerifiedAt()
    const account = await accountRepo.getAccountPublic()

    await writeAudit('account.configure', getOperator(req), 'account', { tailnet, hint: account.apiKeyHint }, 'success', null, req.ip)
    res.json({ success: true, data: account })
  } catch (err) {
    await writeAudit('account.configure', getOperator(req), 'account', {}, 'failure', err.message, req.ip)
    handleError(res, err)
  }
})

router.post('/account/verify', async (req, res) => {
  try {
    const client = await getClient()
    await client.listDevices()
    await accountRepo.setVerifiedAt()
    await writeAudit('account.verify', getOperator(req), 'account', {}, 'success', null, req.ip)
    res.json({ success: true, data: await accountRepo.getAccountPublic() })
  } catch (err) {
    await writeAudit('account.verify', getOperator(req), 'account', {}, 'failure', err.message, req.ip)
    handleError(res, err)
  }
})

router.delete('/account', async (req, res) => {
  try {
    await accountRepo.deleteAccount()
    await writeAudit('account.delete', getOperator(req), 'account', {}, 'success', null, req.ip)
    res.json({ success: true })
  } catch (err) {
    handleError(res, err)
  }
})

// ── 网络概览 ──────────────────────────────────────────────────────────────

router.get('/overview', async (req, res) => {
  try {
    const client = await getClient()
    const devicesData = await client.listDevices()
    const devices = devicesData?.devices || []

    const now = Date.now()
    const sevenDaysAgo = now - 7 * 24 * 60 * 60 * 1000
    const fiveMinAgo = now - 5 * 60 * 1000

    const deviceOnline = devices.filter((d) => d.lastSeen && new Date(d.lastSeen).getTime() > fiveMinAgo).length
    const devicePending = devices.filter((d) => !d.authorized).length
    const recentJoined = devices
      .filter((d) => d.created && new Date(d.created).getTime() > sevenDaysAgo)
      .slice(0, 10)
      .map((d) => ({ id: d.id, name: d.name || d.hostname, ts: d.created }))

    res.json({
      success: true,
      data: {
        deviceTotal: devices.length,
        deviceOnline,
        deviceOffline: devices.length - deviceOnline,
        devicePending,
        recentJoined,
        authKeyExpiringSoon: [],
        aclLastModifiedAt: null,
        magicDnsEnabled: null,
        hasPendingSubnetApprovals: devices.some(
          (d) => (d.advertisedRoutes || []).some((r) => !(d.enabledRoutes || []).includes(r))
        ),
      },
    })
  } catch (err) {
    handleError(res, err)
  }
})

// ── 设备管理（Phase 1 只读）────────────────────────────────────────────

function mapDevice(d) {
  const now = Date.now()
  const fiveMinAgo = now - 5 * 60 * 1000
  return {
    id: d.id,
    nodeId: d.nodeId || d.id,
    hostname: d.name || d.hostname,
    os: d.os,
    clientVersion: d.clientVersion,
    addresses: d.addresses || [],
    tags: d.tags || [],
    authorized: d.authorized ?? true,
    tailscaleSshEnabled: d.tailscaleSSHEnabled ?? false,
    advertisedRoutes: d.advertisedRoutes || [],
    enabledRoutes: d.enabledRoutes || [],
    keyExpiryDisabled: d.keyExpiryDisabled ?? false,
    lastSeen: d.lastSeen,
    online: d.lastSeen ? new Date(d.lastSeen).getTime() > fiveMinAgo : false,
  }
}

router.get('/devices', async (req, res) => {
  try {
    const client = await getClient()
    const data = await client.listDevices()
    let devices = (data?.devices || []).map(mapDevice)

    const { search = '', tag = '', online } = req.query
    if (search) {
      const q = search.toLowerCase()
      devices = devices.filter(
        (d) => d.hostname.toLowerCase().includes(q) || d.addresses.some((a) => a.includes(q))
      )
    }
    if (tag) devices = devices.filter((d) => d.tags.includes(tag))
    if (online === 'true') devices = devices.filter((d) => d.online)
    else if (online === 'false') devices = devices.filter((d) => !d.online)

    res.json({ success: true, data: { items: devices, total: devices.length } })
  } catch (err) {
    handleError(res, err)
  }
})

router.get('/devices/:id', async (req, res) => {
  try {
    const client = await getClient()
    const d = await client.getDevice(req.params.id)
    res.json({ success: true, data: { ...mapDevice(d), raw: d } })
  } catch (err) {
    handleError(res, err)
  }
})

// Phase 2 — 设备写操作

router.patch('/devices/:id', async (req, res) => {
  try {
    const { id } = req.params
    const { name, tags } = req.body
    const client = await getClient()
    if (name !== undefined) await client.renameDevice(id, name)
    if (tags !== undefined) await client.setDeviceTags(id, tags)
    await writeAudit('device.rename', getOperator(req), id, { name, tags }, 'success', null, req.ip)
    const d = await client.getDevice(id)
    res.json({ success: true, data: mapDevice(d) })
  } catch (err) {
    await writeAudit('device.rename', getOperator(req), req.params.id, {}, 'failure', err.message, req.ip)
    handleError(res, err)
  }
})

router.delete('/devices/:id', async (req, res) => {
  try {
    const { id } = req.params
    const client = await getClient()
    await client.deleteDevice(id)
    await writeAudit('device.delete', getOperator(req), id, {}, 'success', null, req.ip)
    res.json({ success: true })
  } catch (err) {
    await writeAudit('device.delete', getOperator(req), req.params.id, {}, 'failure', err.message, req.ip)
    handleError(res, err)
  }
})

router.post('/devices/:id/expire-key', async (req, res) => {
  try {
    const { id } = req.params
    const client = await getClient()
    await client.expireDeviceKey(id)
    await writeAudit('device.expire_key', getOperator(req), id, {}, 'success', null, req.ip)
    res.json({ success: true })
  } catch (err) {
    await writeAudit('device.expire_key', getOperator(req), req.params.id, {}, 'failure', err.message, req.ip)
    handleError(res, err)
  }
})

router.post('/devices/:id/authorize', async (req, res) => {
  try {
    const { id } = req.params
    const client = await getClient()
    await client.authorizeDevice(id)
    await writeAudit('device.authorize', getOperator(req), id, {}, 'success', null, req.ip)
    res.json({ success: true })
  } catch (err) {
    await writeAudit('device.authorize', getOperator(req), req.params.id, {}, 'failure', err.message, req.ip)
    handleError(res, err)
  }
})

router.post('/devices/:id/routes', async (req, res) => {
  try {
    const { id } = req.params
    const { routes = [] } = req.body
    const client = await getClient()
    await client.setDeviceRoutes(id, routes)
    await writeAudit('device.set_routes', getOperator(req), id, { routes }, 'success', null, req.ip)
    res.json({ success: true })
  } catch (err) {
    await writeAudit('device.set_routes', getOperator(req), req.params.id, {}, 'failure', err.message, req.ip)
    handleError(res, err)
  }
})

// ── Auth Keys ─────────────────────────────────────────────────────────────

router.get('/auth-keys', async (req, res) => {
  try {
    const includeRevoked = req.query.includeRevoked === 'true'
    const keys = await authKeyRepo.listAuthKeys({ includeRevoked })
    // 同步展示即将过期
    const expiring = await authKeyRepo.getExpiringSoonKeys(7)
    res.json({ success: true, data: { items: keys, expiringSoon: expiring, total: keys.length } })
  } catch (err) {
    handleError(res, err)
  }
})

router.post('/auth-keys', async (req, res) => {
  try {
    const {
      description,
      reusable = false,
      ephemeral = false,
      preauthorized = true,
      tags = [],
      expirySeconds = 86400,
    } = req.body
    const client = await getClient()

    // 调 Tailscale API 创建 key
    const tsResult = await client.createAuthKey({ description, reusable, ephemeral, preauthorized, tags, expirySeconds })
    const rawKey = tsResult.key
    const tsKeyId = tsResult.id
    const expiresAt = tsResult.expires ? new Date(tsResult.expires) : null

    // 本地镜像（加密存储明文，供一次性展示）
    const localKey = await authKeyRepo.createAuthKey({
      tsKeyId,
      description,
      reusable,
      ephemeral,
      preauthorized,
      tags,
      expiresAt,
      rawKey,
      purpose: 'manual',
      createdBy: getOperator(req),
    })

    await writeAudit('authkey.create', getOperator(req), tsKeyId, { description, tags, reusable, ephemeral }, 'success', null, req.ip)

    res.json({ success: true, data: { ...localKey, rawKey, tsKeyId, expiresAt } })
  } catch (err) {
    await writeAudit('authkey.create', getOperator(req), null, {}, 'failure', err.message, req.ip)
    handleError(res, err)
  }
})

router.get('/auth-keys/:id/reveal', async (req, res) => {
  try {
    const { id } = req.params
    const plainKey = await authKeyRepo.revealAndClear(id)
    if (!plainKey) {
      return res.status(404).json({ success: false, error: 'already-revealed', message: '该密钥已展示过，请重新创建' })
    }
    await writeAudit('authkey.reveal', getOperator(req), id, {}, 'success', null, req.ip)
    res.json({ success: true, data: { rawKey: plainKey } })
  } catch (err) {
    handleError(res, err)
  }
})

router.delete('/auth-keys/:id', async (req, res) => {
  try {
    const { id } = req.params
    const localKey = await authKeyRepo.getAuthKeyById(id)
    if (!localKey) {
      return res.status(404).json({ success: false, error: 'not-found' })
    }

    const client = await getClient()
    // 从 Tailscale 侧撤销
    await client.deleteAuthKey(localKey.tsKeyId).catch(() => {/* 已撤销则忽略 */})
    // 本地标记撤销
    await authKeyRepo.revokeAuthKey(id)

    await writeAudit('authkey.delete', getOperator(req), localKey.tsKeyId, {}, 'success', null, req.ip)
    res.json({ success: true })
  } catch (err) {
    await writeAudit('authkey.delete', getOperator(req), req.params.id, {}, 'failure', err.message, req.ip)
    handleError(res, err)
  }
})

// ── ACL ───────────────────────────────────────────────────────────────────

router.get('/acl', async (req, res) => {
  try {
    const client = await getClient()
    const { content, etag } = await client.getAcl()
    res.json({ success: true, data: { content, etag, fetchedAt: new Date().toISOString() } })
  } catch (err) {
    handleError(res, err)
  }
})

router.put('/acl', async (req, res) => {
  try {
    const { content, etag, comment } = req.body
    if (!content) return res.status(400).json({ success: false, error: 'content required' })

    const client = await getClient()

    // 保存前先 validate
    const validation = await client.validateAcl(content)
    if (!validation.valid) {
      return res.status(400).json({ success: false, error: 'acl-invalid', errors: validation.errors })
    }

    // 保存到 Tailscale（ETag 乐观锁）
    const result = await client.updateAcl(content, etag || null)

    // 本地快照记录
    await aclSnapshotRepo.insertSnapshot({
      etag: result.etag,
      content,
      comment: comment || null,
      operator: getOperator(req),
      source: 'save',
    })

    await writeAudit('acl.update', getOperator(req), 'acl', { comment }, 'success', null, req.ip)
    res.json({ success: true, data: { etag: result.etag } })
  } catch (err) {
    // ETag 冲突
    if (err.status === 412) {
      return res.status(412).json({ success: false, error: 'etag-conflict', message: '他人已修改 ACL，请重新拉取' })
    }
    await writeAudit('acl.update', getOperator(req), 'acl', {}, 'failure', err.message, req.ip)
    handleError(res, err)
  }
})

router.post('/acl/validate', async (req, res) => {
  try {
    const { content } = req.body
    if (!content) return res.status(400).json({ success: false, error: 'content required' })
    const client = await getClient()
    const result = await client.validateAcl(content)
    res.json({ success: true, data: result })
  } catch (err) {
    handleError(res, err)
  }
})

router.post('/acl/preview', async (req, res) => {
  try {
    const { content, src, dst, proto = 'tcp', port } = req.body
    if (!content || !src || !dst || !port) {
      return res.status(400).json({ success: false, error: 'content, src, dst, port required' })
    }
    const client = await getClient()
    const result = await client.previewAcl(content, { src, dst, proto, port })
    res.json({ success: true, data: result })
  } catch (err) {
    handleError(res, err)
  }
})

router.get('/acl/snapshots', async (req, res) => {
  try {
    const page = parseInt(req.query.page || '1', 10)
    const limit = parseInt(req.query.limit || '20', 10)
    const result = await aclSnapshotRepo.listSnapshots({ page, limit })
    res.json({ success: true, data: result })
  } catch (err) {
    handleError(res, err)
  }
})

router.get('/acl/snapshots/:id', async (req, res) => {
  try {
    const snapshot = await aclSnapshotRepo.getSnapshot(parseInt(req.params.id, 10))
    if (!snapshot) return res.status(404).json({ success: false, error: 'not-found' })
    res.json({ success: true, data: snapshot })
  } catch (err) {
    handleError(res, err)
  }
})

router.post('/acl/snapshots/:id/restore', async (req, res) => {
  try {
    const snapshot = await aclSnapshotRepo.getSnapshot(parseInt(req.params.id, 10))
    if (!snapshot) return res.status(404).json({ success: false, error: 'not-found' })

    const client = await getClient()

    // 回滚前先 validate
    const validation = await client.validateAcl(snapshot.content)
    if (!validation.valid) {
      return res.status(400).json({ success: false, error: 'acl-invalid', errors: validation.errors })
    }

    // 获取当前 ETag
    const { etag: currentEtag } = await client.getAcl()
    const result = await client.updateAcl(snapshot.content, currentEtag)

    // 记录回滚快照
    await aclSnapshotRepo.insertSnapshot({
      etag: result.etag,
      content: snapshot.content,
      comment: `回滚自快照 #${snapshot.id}`,
      operator: getOperator(req),
      source: 'restore',
    })

    await writeAudit('acl.restore', getOperator(req), 'acl', { snapshotId: snapshot.id }, 'success', null, req.ip)
    res.json({ success: true, data: { etag: result.etag } })
  } catch (err) {
    if (err.status === 412) {
      return res.status(412).json({ success: false, error: 'etag-conflict', message: '他人已修改 ACL，请重新拉取' })
    }
    await writeAudit('acl.restore', getOperator(req), 'acl', {}, 'failure', err.message, req.ip)
    handleError(res, err)
  }
})

// ── DNS ───────────────────────────────────────────────────────────────────

router.get('/dns', async (req, res) => {
  try {
    const client = await getClient()
    const [prefs, ns, sp] = await Promise.all([
      client.getDnsPreferences().catch(() => null),
      client.getDnsNameservers().catch(() => null),
      client.getDnsSearchPaths().catch(() => null),
    ])
    res.json({
      success: true,
      data: {
        magicDns: prefs?.magicDNS ?? false,
        nameservers: ns?.dns || [],
        searchPaths: sp?.searchPaths || [],
      },
    })
  } catch (err) {
    handleError(res, err)
  }
})

router.put('/dns/magic', async (req, res) => {
  try {
    const { enabled } = req.body
    if (typeof enabled !== 'boolean') {
      return res.status(400).json({ success: false, error: 'enabled (boolean) required' })
    }
    const client = await getClient()
    await client.setDnsPreferences({ magicDNS: enabled })
    await writeAudit('dns.update_magic', getOperator(req), 'dns', { enabled }, 'success', null, req.ip)
    res.json({ success: true })
  } catch (err) {
    await writeAudit('dns.update_magic', getOperator(req), 'dns', {}, 'failure', err.message, req.ip)
    handleError(res, err)
  }
})

router.put('/dns/nameservers', async (req, res) => {
  try {
    const { servers = [] } = req.body
    const client = await getClient()
    await client.setDnsNameservers(servers)
    await writeAudit('dns.update_nameservers', getOperator(req), 'dns', { servers }, 'success', null, req.ip)
    res.json({ success: true })
  } catch (err) {
    await writeAudit('dns.update_nameservers', getOperator(req), 'dns', {}, 'failure', err.message, req.ip)
    handleError(res, err)
  }
})

router.put('/dns/search-paths', async (req, res) => {
  try {
    const { paths = [] } = req.body
    const client = await getClient()
    await client.setDnsSearchPaths(paths)
    await writeAudit('dns.update_search_paths', getOperator(req), 'dns', { paths }, 'success', null, req.ip)
    res.json({ success: true })
  } catch (err) {
    await writeAudit('dns.update_search_paths', getOperator(req), 'dns', {}, 'failure', err.message, req.ip)
    handleError(res, err)
  }
})

// ── Provisioning（方式 A / B / C）────────────────────────────────────────

/** SSE 流：前端 EventSource 订阅安装进度 */
router.get('/provision/stream', (req, res) => {
  const { token, session } = req.query
  const key = token || session
  if (!key) return res.status(400).json({ error: 'token or session required' })

  res.setHeader('Content-Type', 'text/event-stream')
  res.setHeader('Cache-Control', 'no-cache')
  res.setHeader('Connection', 'keep-alive')
  res.setHeader('X-Accel-Buffering', 'no')
  res.flushHeaders()

  const heartbeat = setInterval(() => res.write(': heartbeat\n\n'), 20000)
  res.on('close', () => clearInterval(heartbeat))
  subscribe(key, res)
})

/** 方式 A：SSH 自动接入 */
router.post('/provision/ssh', async (req, res) => {
  try {
    const { hostId, tags = [], enableSsh = true, sudoStrategy = 'root', sudoPassword } = req.body
    if (!hostId) return res.status(400).json({ success: false, error: 'hostId required' })

    const { sessionId } = runSshProvision(hostId, { tags, enableSsh, sudoStrategy, sudoPassword }, getOperator(req))

    res.json({
      success: true,
      data: { sessionId, streamUrl: `/api/tailscale/provision/stream?session=${sessionId}` },
    })
  } catch (err) {
    handleError(res, err)
  }
})

/** 方式 B / C：生成接入脚本 */
router.post('/provision/script', async (req, res) => {
  try {
    const { hostnameHint, tags = [], osHint = 'auto', deliveryMethod, expiresIn = 600 } = req.body
    if (!deliveryMethod || !['script-public', 'script-download'].includes(deliveryMethod)) {
      return res.status(400).json({ success: false, error: 'deliveryMethod must be script-public or script-download' })
    }

    const client = await getClient()
    const tsResult = await client.createAuthKey({
      reusable: false, ephemeral: false, preauthorized: true, tags,
      expirySeconds: expiresIn, description: `provision-script-${(hostnameHint || 'unknown').replace(/[^a-zA-Z0-9\-_ ]/g, '')}`,
    })
    const expiresAt = tsResult.expires ? new Date(tsResult.expires) : null

    const localKey = await authKeyRepo.createAuthKey({
      tsKeyId: tsResult.id, description: `provision-script-${(hostnameHint || 'unknown').replace(/[^a-zA-Z0-9\-_ ]/g, '')}`,
      reusable: false, ephemeral: false, preauthorized: true, tags, expiresAt,
      rawKey: tsResult.key, purpose: 'provision-script', createdBy: getOperator(req),
    })

    const tokenRecord = await tokenRepo.createToken({
      hostnameHint: hostnameHint || null, tags, authKeyId: localKey.id,
      deliveryMethod, osHint, expiresInSeconds: expiresIn, createdBy: getOperator(req),
    })

    const adminBaseUrl = process.env.ADMIN_PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`
    const scriptOpts = { token: tokenRecord.token, hostnameHint: hostnameHint || 'openclaw-host', tags, authKeyId: localKey.id, adminBaseUrl, osHint }
    const scriptPreview = await renderScript(scriptOpts).then(s => s.split('\n').slice(0, 20).join('\n') + '\n...').catch(() => '')
    const streamUrl = `/api/tailscale/provision/stream?token=${tokenRecord.token}`

    let data = { token: tokenRecord.token, expiresAt: tokenRecord.expiresAt, streamUrl, scriptPreview }
    if (deliveryMethod === 'script-public') {
      data.installCommand = `curl -fsSL ${adminBaseUrl}/provision/${tokenRecord.token}/install.sh | sudo bash`
      data.downloadUrl = null
    } else {
      data.installCommand = null
      data.downloadUrl = `/provision/${tokenRecord.token}/download`
      data.downloadFilename = getDownloadFilename(tokenRecord.token)
    }

    await writeAudit('provision.create', getOperator(req), tokenRecord.token, { hostnameHint, method: deliveryMethod }, 'success', null, req.ip)
    res.json({ success: true, data })
  } catch (err) {
    handleError(res, err)
  }
})

/** 查询 token 状态 */
router.get('/provision/:token/status', async (req, res) => {
  try {
    const record = await tokenRepo.getToken(req.params.token)
    if (!record) return res.status(404).json({ success: false, error: 'not-found' })
    res.json({ success: true, data: { status: record.status, deliveredAt: record.deliveredAt, usedAt: record.usedAt, hostId: record.hostId, tsDeviceId: record.tsDeviceId } })
  } catch (err) { handleError(res, err) }
})

/** 撤销 token */
router.delete('/provision/:token', async (req, res) => {
  try {
    await tokenRepo.revokeToken(req.params.token)
    await writeAudit('provision.revoke', getOperator(req), req.params.token, {}, 'success', null, req.ip)
    res.json({ success: true })
  } catch (err) { handleError(res, err) }
})

// ── 审计日志 ──────────────────────────────────────────────────────────────

router.get('/audit', async (req, res) => {
  try {
    const { action, target, page = '1', pageSize = '50' } = req.query
    const result = await listAuditLogs({
      action: action || undefined,
      target: target || undefined,
      page: parseInt(page, 10),
      pageSize: parseInt(pageSize, 10),
    })
    res.json({ success: true, data: result })
  } catch (err) {
    handleError(res, err)
  }
})

export default router
