/**
 * Tailscale REST API 薄客户端（自研）
 * 基于 Node 内置 fetch，统一 Bearer Token 认证
 * 通过 getClient() 获取已配置的客户端实例（从 ts_account 表读取凭证）
 */
import { getAccount } from './repository/account.js'

/** 单飞 Map：避免同一 URL 并发重复 GET 请求 */
const inflight = new Map()

export class UpgradeRequiredError extends Error {
  constructor(message) {
    super(message)
    this.name = 'UpgradeRequiredError'
    this.code = 'upgrade-required'
  }
}

class TailscaleClient {
  constructor(baseUrl, apiKey, tailnet) {
    this.baseUrl = baseUrl.replace(/\/$/, '')
    this.apiKey = apiKey
    this.tailnet = tailnet
  }

  _url(path) {
    const p = path.replace('{t}', encodeURIComponent(this.tailnet))
    return `${this.baseUrl}/api/v2${p}`
  }

  _headers(extra = {}) {
    return {
      'Authorization': `Bearer ${this.apiKey}`,
      'Content-Type': 'application/json',
      ...extra,
    }
  }

  async _doFetch(url, options, attempt = 0) {
    const res = await fetch(url, options)

    if (res.status === 429 && attempt < 3) {
      const wait = parseInt(res.headers.get('Retry-After') || '5', 10) * 1000 * (attempt + 1)
      await new Promise((r) => setTimeout(r, wait))
      return this._doFetch(url, options, attempt + 1)
    }

    if (res.status === 403) {
      const body = await res.json().catch(() => ({}))
      if (body.message?.toLowerCase().includes('not available') || body.message?.toLowerCase().includes('upgrade')) {
        throw new UpgradeRequiredError(body.message || 'Feature requires upgrade')
      }
    }

    if (!res.ok) {
      const body = await res.json().catch(() => ({ message: res.statusText }))
      const err = new Error(body.message || `Tailscale API error ${res.status}`)
      err.status = res.status
      err.body = body
      throw err
    }

    if (res.status === 204) return null
    return res.json()
  }

  async _fetch(url, options) {
    const method = options.method || 'GET'
    if (method !== 'GET') return this._doFetch(url, options)

    // GET 请求单飞
    const key = url
    if (inflight.has(key)) return inflight.get(key)
    const promise = this._doFetch(url, options)
    inflight.set(key, promise)
    promise.finally(() => inflight.delete(key)).catch(() => {}) // 防止丢弃的 finally 链产生未捕获拒绝
    return promise
  }

  async get(path, extraHeaders = {}) {
    return this._fetch(this._url(path), { method: 'GET', headers: this._headers(extraHeaders) })
  }

  async post(path, body, extraHeaders = {}) {
    return this._fetch(this._url(path), {
      method: 'POST',
      headers: this._headers(extraHeaders),
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
  }

  async put(path, body, extraHeaders = {}) {
    return this._fetch(this._url(path), {
      method: 'PUT',
      headers: this._headers(extraHeaders),
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
  }

  async patch(path, body, extraHeaders = {}) {
    return this._fetch(this._url(path), {
      method: 'PATCH',
      headers: this._headers(extraHeaders),
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
  }

  async delete(path) {
    return this._fetch(this._url(path), { method: 'DELETE', headers: this._headers() })
  }

  // ── 设备 ──────────────────────────────────────────────────────────────────

  async listDevices() {
    return this.get('/tailnet/{t}/devices')
  }

  async getDevice(deviceId) {
    return this.get(`/device/${deviceId}`)
  }

  async deleteDevice(deviceId) {
    return this.delete(`/device/${deviceId}`)
  }

  async renameDevice(deviceId, name) {
    return this.post(`/device/${deviceId}/name`, { name })
  }

  async setDeviceTags(deviceId, tags) {
    return this.post(`/device/${deviceId}/tags`, { tags })
  }

  async expireDeviceKey(deviceId) {
    return this.post(`/device/${deviceId}/expire`)
  }

  async authorizeDevice(deviceId) {
    return this.post(`/device/${deviceId}/authorized`, { authorized: true })
  }

  async setDeviceRoutes(deviceId, routes) {
    return this.post(`/device/${deviceId}/routes`, { routes })
  }

  // ── Auth Keys ─────────────────────────────────────────────────────────────

  async listAuthKeys() {
    return this.get('/tailnet/{t}/keys')
  }

  /** @param {{reusable,ephemeral,preauthorized,tags,expirySeconds,description}} opts */
  async createAuthKey({ reusable = false, ephemeral = false, preauthorized = false, tags = [], expirySeconds = 86400, description } = {}) {
    const body = {
      capabilities: {
        devices: { create: { reusable, ephemeral, preauthorized, tags } },
      },
      expirySeconds,
    }
    if (description) body.description = description
    return this.post('/tailnet/{t}/keys', body)
  }

  async deleteAuthKey(keyId) {
    return this.delete(`/tailnet/{t}/keys/${keyId}`)
  }

  // ── ACL ───────────────────────────────────────────────────────────────────

  /** 获取当前 ACL HuJSON + ETag */
  async getAcl() {
    const url = this._url('/tailnet/{t}/acl')
    const res = await fetch(url, {
      method: 'GET',
      headers: { ...this._headers(), Accept: 'application/hujson' },
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({}))
      const err = new Error(body.message || `Tailscale ACL GET error ${res.status}`)
      err.status = res.status
      throw err
    }
    const etag = res.headers.get('ETag') || null
    const content = await res.text()
    return { content, etag }
  }

  async updateAcl(content, etag) {
    const url = this._url('/tailnet/{t}/acl')
    const headers = {
      ...this._headers({ 'Content-Type': 'application/hujson' }),
      ...(etag ? { 'If-Match': etag } : {}),
    }
    const res = await fetch(url, { method: 'PUT', headers, body: content })
    if (!res.ok) {
      const body = await res.json().catch(() => ({}))
      const err = new Error(body.message || `Tailscale ACL update error ${res.status}`)
      err.status = res.status
      err.body = body
      throw err
    }
    return { etag: res.headers.get('ETag') || null }
  }

  async validateAcl(content) {
    const url = this._url('/tailnet/{t}/acl/validate')
    const res = await fetch(url, {
      method: 'POST',
      headers: { ...this._headers(), 'Content-Type': 'application/hujson' },
      body: content,
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({}))
      return { valid: false, errors: body.errors || [body.message] }
    }
    return { valid: true }
  }

  async previewAcl(content, { src, dst, proto = 'tcp', port }) {
    return this.post('/tailnet/{t}/acl/preview', {
      type: 'ipport',
      previewFor: { src, dst: `${dst}:${port}` },
      acl: content,
    })
  }

  // ── DNS ───────────────────────────────────────────────────────────────────

  async getDnsPreferences() {
    return this.get('/tailnet/{t}/dns/preferences')
  }

  async setDnsPreferences(body) {
    return this.post('/tailnet/{t}/dns/preferences', body)
  }

  async getDnsNameservers() {
    return this.get('/tailnet/{t}/dns/nameservers')
  }

  async setDnsNameservers(dns) {
    return this.post('/tailnet/{t}/dns/nameservers', { dns })
  }

  async getDnsSearchPaths() {
    return this.get('/tailnet/{t}/dns/searchpaths')
  }

  async setDnsSearchPaths(searchPaths) {
    return this.post('/tailnet/{t}/dns/searchpaths', { searchPaths })
  }
}

/**
 * 从 ts_account 读取凭证，返回已配置的 TailscaleClient
 * 未配置时抛出 code='not-configured' 错误
 */
export async function getClient() {
  const account = await getAccount()
  if (!account) {
    const err = new Error('Tailscale account not configured')
    err.code = 'not-configured'
    throw err
  }
  return new TailscaleClient(account.baseUrl, account.apiKeyPlain, account.tailnet)
}
