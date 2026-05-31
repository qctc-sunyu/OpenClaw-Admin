/**
 * 主机管理 API 客户端
 * 封装对 /api/hosts/* 的所有 HTTP 请求
 */
import type {
  HostRecord,
  HostFormData,
  HostListResult,
  HostTestResult,
  HostSystemInfo,
  HostAuditListResult,
} from '@/api/types'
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
    throw new Error(json.error || `Request failed: ${res.status}`)
  }
  return json.data
}

/** 获取主机列表 */
export function fetchHosts(params?: {
  search?: string
  page?: number
  pageSize?: number
}): Promise<HostListResult> {
  const query = new URLSearchParams()
  if (params?.search) query.set('search', params.search)
  if (params?.page) query.set('page', String(params.page))
  if (params?.pageSize) query.set('pageSize', String(params.pageSize))
  const qs = query.toString()
  return request<HostListResult>(`/api/hosts${qs ? `?${qs}` : ''}`)
}

/** 获取单个主机 */
export function fetchHost(id: string): Promise<HostRecord> {
  return request<HostRecord>(`/api/hosts/${id}`)
}

/** 创建主机 */
export function createHost(data: HostFormData): Promise<HostRecord> {
  return request<HostRecord>('/api/hosts', {
    method: 'POST',
    body: JSON.stringify(data),
  })
}

/** 更新主机 */
export function updateHost(id: string, data: Partial<HostFormData>): Promise<HostRecord> {
  return request<HostRecord>(`/api/hosts/${id}`, {
    method: 'PUT',
    body: JSON.stringify(data),
  })
}

/** 删除主机 */
export async function deleteHost(id: string): Promise<void> {
  const res = await fetch(`/api/hosts/${id}`, {
    method: 'DELETE',
    headers: getAuthHeaders(),
  })
  const json = await res.json()
  if (!json.success) throw new Error(json.error || 'Delete failed')
}

/** 临时连接测试（用表单数据直接测试，不保存主机） */
export function testHostConnection(data: Partial<HostFormData>): Promise<HostTestResult> {
  return request<HostTestResult>('/api/hosts/test', {
    method: 'POST',
    body: JSON.stringify(data),
  })
}

/** 测试已保存主机的 SSH 连接 */
export function testSavedHostConnection(id: string): Promise<HostTestResult> {
  return request<HostTestResult>(`/api/hosts/${id}/test`, { method: 'POST' })
}

/** 采集远程主机系统信息 */
export function fetchSystemInfo(id: string): Promise<HostSystemInfo> {
  return request<HostSystemInfo>(`/api/hosts/${id}/system-info`)
}

/** 获取主机审计日志 */
export function fetchAuditLogs(
  id: string,
  params?: { page?: number; pageSize?: number }
): Promise<HostAuditListResult> {
  const query = new URLSearchParams()
  if (params?.page) query.set('page', String(params.page))
  if (params?.pageSize) query.set('pageSize', String(params.pageSize))
  const qs = query.toString()
  return request<HostAuditListResult>(`/api/hosts/${id}/audit${qs ? `?${qs}` : ''}`)
}

/** 创建 SSH Shell 会话，返回 sessionId */
export async function createTerminalSession(hostId: string): Promise<string> {
  const data = await request<{ sessionId: string }>(`/api/hosts/${hostId}/terminal`, {
    method: 'POST',
  })
  return data.sessionId
}

/** 关闭 SSH Shell 会话 */
export async function closeTerminalSession(hostId: string, sessionId: string): Promise<void> {
  await fetch(`/api/hosts/${hostId}/terminal/${sessionId}`, {
    method: 'DELETE',
    headers: getAuthHeaders(),
  })
}
