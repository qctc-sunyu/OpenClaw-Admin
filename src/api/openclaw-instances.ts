import type {
  OpenClawInstance,
  DeployRequest,
  DeployResponse,
  Deployment,
  DeploymentEvent,
  OcBackup,
} from '@/api/types/openclaw-instance'
import { useAuthStore } from '@/stores/auth'

const BASE = '/api/openclaw-instances'

function authHeaders(): Record<string, string> {
  const token = useAuthStore().getToken()
  return token ? { Authorization: `Bearer ${token}` } : {}
}

/** 通用 GET 请求，支持查询参数 */
async function get<T = unknown>(path: string, params?: Record<string, string | number | boolean | undefined>): Promise<T> {
  const url = new URL(BASE + path, window.location.origin)
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v))
    }
  }
  const res = await fetch(url.toString(), { headers: { ...authHeaders() } })
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }))
    throw new Error(err.error || res.statusText)
  }
  return res.json()
}

/** 通用 POST 请求 */
async function post<T = unknown>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(BASE + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders() },
    body: body ? JSON.stringify(body) : undefined,
  })
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }))
    throw new Error(err.error || res.statusText)
  }
  return res.json()
}

/** 通用 DELETE 请求 */
async function del<T = unknown>(path: string): Promise<T> {
  const res = await fetch(BASE + path, { method: 'DELETE', headers: { ...authHeaders() } })
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }))
    throw new Error(err.error || res.statusText)
  }
  return res.json()
}

/** OpenClaw 实例管理 API 客户端 */
export const openclawInstancesApi = {
  /** 获取实例列表，支持过滤和分页 */
  list: (params?: {
    q?: string
    status?: string
    channel?: string
    page?: number
    pageSize?: number
    includeUninstalled?: boolean
  }) => get<{ items: OpenClawInstance[]; total: number }>('/', params as Record<string, string | number | boolean | undefined>),

  /** 获取单个实例详情 */
  get: (id: string) => get<OpenClawInstance>(`/${id}`),

  /** 发起部署请求，返回 SSE 流会话信息 */
  deploy: (body: DeployRequest) => post<DeployResponse>('/deploy', body),

  /** 取消正在进行的部署 */
  cancelDeploy: (id: string) => post(`/${id}/deploy/cancel`),

  /** 重试上次失败的部署，可选传入参数覆盖 */
  retryDeploy: (id: string, body?: Partial<DeployRequest>) => post<DeployResponse>(`/${id}/deploy/retry`, body),

  /** 执行运维操作（restart/start/stop/update/uninstall/backup/doctor/health） */
  action: (id: string, op: string, body?: unknown) => post(`/${id}/action/${op}`, body),

  /** 获取实例的部署历史记录 */
  listDeployments: (id: string, params?: { page?: number; pageSize?: number; kind?: string; status?: string }) =>
    get<{ items: Deployment[]; total: number }>(`/${id}/deployments`, params as Record<string, string | number | boolean | undefined>),

  /** 获取指定部署的日志事件 */
  listEvents: (depId: string, params?: { afterId?: number; limit?: number }) =>
    get<{ items: DeploymentEvent[] }>(`/deployments/${depId}/events`, params as Record<string, string | number | boolean | undefined>),

  /** 获取实例的备份列表 */
  listBackups: (id: string) => get<{ items: OcBackup[] }>(`/${id}/backups`),

  /** 删除指定备份，hardDelete=true 时同时删除磁盘文件 */
  deleteBackup: (id: string, bkId: string, hard = false) =>
    del(`/${id}/backups/${bkId}${hard ? '?hardDelete=true' : ''}`),

  /** 将此实例设为 Admin 默认 Gateway，后端会同步触发连接切换 */
  setDefault: (id: string) =>
    post<{ ok: boolean; gatewayUrl?: string; switched?: boolean }>(`/${id}/set-default`),

  /** 取消此实例的默认 Gateway 标记，若当前活跃的正是此实例则后端会断开连接 */
  unsetDefault: (id: string) => post(`/${id}/unset-default`),

  /** 查询后端当前活跃 Gateway（实际连接的是哪个实例） */
  getActive: () =>
    get<{ instanceId: string | null; state: 'connected' | 'disconnected' }>('/active'),

  /** 仅切换后端连接到指定实例（不改默认标记，重启后不会恢复） */
  connect: (id: string) =>
    post<{ ok: boolean; gatewayUrl?: string; switched?: boolean }>(`/${id}/connect`),

  /** 断开后端当前活跃 Gateway（不改默认标记） */
  disconnect: () => post<{ ok: boolean }>('/disconnect'),

  /** 删除实例（仅限 failed/stopped 状态） */
  deleteInstance: (id: string) => del<{ ok: boolean }>(`/${id}`),

  /** 订阅单个实例的状态变更事件 */
  observe: (id: string) => post(`/${id}/observe`),

  /** 取消订阅单个实例的状态变更事件 */
  unobserve: (id: string) => del(`/${id}/observe`),

  /** 获取 npm 版本列表（来自缓存，后端定时刷新） */
  getVersions: (channel?: string) =>
    get<{ items: Array<{ version: string; channel: string; publishedAt: string | null }>; distTags: Record<string, string>; fetchedAt: string | null }>(
      '/versions',
      channel ? { channel } : undefined,
    ),

  /** 手动触发从 npm 重新拉取版本列表 */
  refreshVersions: () => post('/versions/refresh'),
}
