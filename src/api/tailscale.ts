/**
 * TailScale 模块前端 API 客户端
 * 封装对 /api/tailscale/* 的所有请求，统一 { success, data, error } 信封处理
 */
import type {
  TailscaleAccount,
  TailscaleDevice,
  TailscaleOverview,
  TailscaleAuthKey,
  TailscaleAcl,
  TailscaleAclSnapshot,
  TailscaleDns,
  TailscaleAuditLog,
  SaveAccountInput,
  CreateAuthKeyInput,
  DeviceQuery,
} from './types/tailscale'
import { useAuthStore } from '@/stores/auth'

function getAuthHeaders(): Record<string, string> {
  const authStore = useAuthStore()
  const token = authStore.getToken()
  return token ? { Authorization: `Bearer ${token}` } : {}
}

async function request<T>(url: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...getAuthHeaders(),
      ...(options.headers as Record<string, string>),
    },
  })
  const json = await res.json()
  if (!json.success) {
    const err: Error & { code?: string; status?: number } = new Error(json.message || json.error || 'Request failed')
    err.code = json.error
    err.status = res.status
    throw err
  }
  return json.data as T
}

// ── 账号配置 ──────────────────────────────────────────────────────────────

export async function getAccount(): Promise<TailscaleAccount | null> {
  return request<TailscaleAccount | null>('/api/tailscale/account')
}

export async function saveAccount(input: SaveAccountInput): Promise<TailscaleAccount> {
  return request<TailscaleAccount>('/api/tailscale/account', {
    method: 'PUT',
    body: JSON.stringify(input),
  })
}

export async function verifyAccount(): Promise<TailscaleAccount> {
  return request<TailscaleAccount>('/api/tailscale/account/verify', { method: 'POST' })
}

export async function deleteAccount(): Promise<void> {
  await request<void>('/api/tailscale/account', { method: 'DELETE' })
}

// ── 网络概览 ──────────────────────────────────────────────────────────────

export async function getOverview(): Promise<TailscaleOverview> {
  return request<TailscaleOverview>('/api/tailscale/overview')
}

// ── 设备 ──────────────────────────────────────────────────────────────────

export async function listDevices(query: DeviceQuery = {}): Promise<{ items: TailscaleDevice[]; total: number }> {
  const params = new URLSearchParams()
  if (query.search) params.set('search', query.search)
  if (query.tag) params.set('tag', query.tag)
  if (query.online !== undefined) params.set('online', query.online)
  const qs = params.toString()
  return request<{ items: TailscaleDevice[]; total: number }>(
    `/api/tailscale/devices${qs ? `?${qs}` : ''}`
  )
}

export async function getDevice(id: string): Promise<TailscaleDevice & { raw: unknown }> {
  return request<TailscaleDevice & { raw: unknown }>(`/api/tailscale/devices/${id}`)
}

// Phase 2 — 设备写操作

export async function patchDevice(
  id: string,
  data: { name?: string; tags?: string[] }
): Promise<TailscaleDevice> {
  return request<TailscaleDevice>(`/api/tailscale/devices/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  })
}

export async function deleteDevice(id: string): Promise<void> {
  await request<void>(`/api/tailscale/devices/${id}`, { method: 'DELETE' })
}

export async function expireDeviceKey(id: string): Promise<void> {
  await request<void>(`/api/tailscale/devices/${id}/expire-key`, { method: 'POST' })
}

export async function authorizeDevice(id: string): Promise<void> {
  await request<void>(`/api/tailscale/devices/${id}/authorize`, { method: 'POST' })
}

export async function setDeviceRoutes(id: string, routes: string[]): Promise<void> {
  await request<void>(`/api/tailscale/devices/${id}/routes`, {
    method: 'POST',
    body: JSON.stringify({ routes }),
  })
}

// ── Auth Keys ──────────────────────────────────────────────────────────────

export async function listAuthKeys(includeRevoked = false): Promise<{
  items: TailscaleAuthKey[]
  expiringSoon: TailscaleAuthKey[]
  total: number
}> {
  return request<{ items: TailscaleAuthKey[]; expiringSoon: TailscaleAuthKey[]; total: number }>(
    `/api/tailscale/auth-keys${includeRevoked ? '?includeRevoked=true' : ''}`
  )
}

export async function createAuthKey(
  input: CreateAuthKeyInput
): Promise<TailscaleAuthKey & { rawKey: string }> {
  return request<TailscaleAuthKey & { rawKey: string }>('/api/tailscale/auth-keys', {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

export async function revealAuthKey(id: string): Promise<{ rawKey: string }> {
  return request<{ rawKey: string }>(`/api/tailscale/auth-keys/${id}/reveal`)
}

export async function deleteAuthKey(id: string): Promise<void> {
  await request<void>(`/api/tailscale/auth-keys/${id}`, { method: 'DELETE' })
}

// ── ACL ────────────────────────────────────────────────────────────────────

export async function getAcl(): Promise<TailscaleAcl> {
  return request<TailscaleAcl>('/api/tailscale/acl')
}

export async function saveAcl(data: {
  content: string
  etag?: string | null
  comment?: string
}): Promise<{ etag: string | null }> {
  return request<{ etag: string | null }>('/api/tailscale/acl', {
    method: 'PUT',
    body: JSON.stringify(data),
  })
}

export async function validateAcl(content: string): Promise<{
  valid: boolean
  errors?: string[]
}> {
  return request<{ valid: boolean; errors?: string[] }>('/api/tailscale/acl/validate', {
    method: 'POST',
    body: JSON.stringify({ content }),
  })
}

export async function previewAcl(data: {
  content: string
  src: string
  dst: string
  proto?: string
  port: number | string
}): Promise<{ accept: boolean; matchedRule?: number }> {
  return request<{ accept: boolean; matchedRule?: number }>('/api/tailscale/acl/preview', {
    method: 'POST',
    body: JSON.stringify(data),
  })
}

export async function listAclSnapshots(page = 1, limit = 20): Promise<{
  items: TailscaleAclSnapshot[]
  total: number
}> {
  return request<{ items: TailscaleAclSnapshot[]; total: number }>(
    `/api/tailscale/acl/snapshots?page=${page}&limit=${limit}`
  )
}

export async function getAclSnapshot(id: number): Promise<TailscaleAclSnapshot & { content: string }> {
  return request<TailscaleAclSnapshot & { content: string }>(`/api/tailscale/acl/snapshots/${id}`)
}

export async function restoreAclSnapshot(id: number): Promise<{ etag: string | null }> {
  return request<{ etag: string | null }>(`/api/tailscale/acl/snapshots/${id}/restore`, {
    method: 'POST',
  })
}

// ── DNS ────────────────────────────────────────────────────────────────────

export async function getDns(): Promise<TailscaleDns> {
  return request<TailscaleDns>('/api/tailscale/dns')
}

export async function setDnsMagic(enabled: boolean): Promise<void> {
  await request<void>('/api/tailscale/dns/magic', {
    method: 'PUT',
    body: JSON.stringify({ enabled }),
  })
}

export async function setDnsNameservers(servers: string[]): Promise<void> {
  await request<void>('/api/tailscale/dns/nameservers', {
    method: 'PUT',
    body: JSON.stringify({ servers }),
  })
}

export async function setDnsSearchPaths(paths: string[]): Promise<void> {
  await request<void>('/api/tailscale/dns/search-paths', {
    method: 'PUT',
    body: JSON.stringify({ paths }),
  })
}

// ── 审计日志 ──────────────────────────────────────────────────────────────

export async function listAuditLogs(params: {
  action?: string
  target?: string
  page?: number
  pageSize?: number
} = {}): Promise<{ items: TailscaleAuditLog[]; total: number }> {
  const qs = new URLSearchParams()
  if (params.action) qs.set('action', params.action)
  if (params.target) qs.set('target', params.target)
  if (params.page) qs.set('page', String(params.page))
  if (params.pageSize) qs.set('pageSize', String(params.pageSize))
  return request<{ items: TailscaleAuditLog[]; total: number }>(
    `/api/tailscale/audit${qs.toString() ? `?${qs}` : ''}`
  )
}
