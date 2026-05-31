import { defineStore } from 'pinia'
import { useAuthStore } from '@/stores/auth'
import { ref } from 'vue'
import { openclawInstancesApi } from '@/api/openclaw-instances'
import type {
  OpenClawInstance,
  DeployRequest,
  DeployResponse,
  Deployment,
  OcBackup,
} from '@/api/types/openclaw-instance'

export const useOpenClawInstanceStore = defineStore('openclawInstance', () => {
  /** 实例列表 */
  const instances = ref<OpenClawInstance[]>([])
  /** 列表总数（用于分页） */
  const total = ref(0)
  /** 列表加载状态 */
  const loading = ref(false)
  /** 当前详情页实例 */
  const currentInstance = ref<OpenClawInstance | null>(null)
  /** 当前实例的部署历史 */
  const currentDeployments = ref<Deployment[]>([])
  /** 当前实例的备份列表 */
  const currentBackups = ref<OcBackup[]>([])
  /** 后端当前活跃 Gateway 的实例 ID（null = 未连接任何 Gateway） */
  const activeGatewayInstanceId = ref<string | null>(null)
  /** 后端当前 Gateway 连接状态（由 SSE 事件驱动更新） */
  const activeGatewayState = ref<'connected' | 'connecting' | 'disconnected'>('disconnected')

  /** 全局 SSE 事件源，用于监听所有实例状态变更 */
  let globalEventSource: EventSource | null = null

  /** 加载实例列表（默认包含已卸载实例，允许用户重新安装） */
  async function loadList(params?: Parameters<typeof openclawInstancesApi.list>[0]) {
    loading.value = true
    try {
      const data = await openclawInstancesApi.list({ includeUninstalled: true, ...params })
      instances.value = data.items || []
      total.value = data.total || 0
    } finally {
      loading.value = false
    }
  }

  /** 加载单个实例详情 */
  async function loadInstance(id: string) {
    const data = await openclawInstancesApi.get(id)
    currentInstance.value = data
    return data
  }

  /** 发起部署，返回 SSE 流会话信息 */
  async function deploy(payload: DeployRequest): Promise<DeployResponse> {
    return openclawInstancesApi.deploy(payload)
  }

  /** 取消进行中的部署 */
  async function cancelDeploy(instanceId: string) {
    return openclawInstancesApi.cancelDeploy(instanceId)
  }

  /** 重试失败的部署 */
  async function retryDeploy(instanceId: string, overrides?: Partial<DeployRequest>) {
    return openclawInstancesApi.retryDeploy(instanceId, overrides)
  }

  /** 执行运维操作（restart/update/backup/doctor 等） */
  async function runAction(instanceId: string, op: string, body?: unknown) {
    return openclawInstancesApi.action(instanceId, op, body)
  }

  /** 加载实例的部署历史 */
  async function loadDeployments(instanceId: string) {
    const data = await openclawInstancesApi.listDeployments(instanceId)
    currentDeployments.value = data.items || []
    return data
  }

  /** 加载实例的备份列表 */
  async function loadBackups(instanceId: string): Promise<OcBackup[]> {
    const data = await openclawInstancesApi.listBackups(instanceId)
    currentBackups.value = data.items || []
    return data.items || []
  }

  /** 将指定实例设为 Admin 默认 Gateway，并同步更新本地状态；后端会自动切换连接 */
  async function setDefault(instanceId: string) {
    const result = await openclawInstancesApi.setDefault(instanceId)
    instances.value.forEach(i => { i.isDefaultGateway = i.id === instanceId })
    if (currentInstance.value?.id === instanceId) currentInstance.value.isDefaultGateway = true
    // 后端已开始切换，乐观更新本地状态；最终由 gateway.switched SSE 事件确认
    if (result?.switched) {
      activeGatewayInstanceId.value = instanceId
      activeGatewayState.value = 'connecting'
    }
    return result
  }

  /** 取消指定实例的默认 Gateway 标记；若当前活跃的正是此实例，后端会断开连接 */
  async function unsetDefault(instanceId: string) {
    const result = await openclawInstancesApi.unsetDefault(instanceId)
    instances.value.forEach(i => { if (i.id === instanceId) i.isDefaultGateway = false })
    if (currentInstance.value?.id === instanceId) currentInstance.value.isDefaultGateway = false
    if (activeGatewayInstanceId.value === instanceId) {
      activeGatewayInstanceId.value = null
      activeGatewayState.value = 'disconnected'
    }
    return result
  }

  /** 仅切换后端连接到指定实例（不改默认标记） */
  async function connectInstance(instanceId: string) {
    const result = await openclawInstancesApi.connect(instanceId)
    if (result?.switched) {
      activeGatewayInstanceId.value = instanceId
      activeGatewayState.value = 'connecting'
    }
    return result
  }

  /** 断开后端当前活跃 Gateway 连接 */
  async function disconnectActive() {
    const result = await openclawInstancesApi.disconnect()
    activeGatewayInstanceId.value = null
    activeGatewayState.value = 'disconnected'
    return result
  }

  /** 拉取后端当前活跃 Gateway 信息（页面初始化时调用一次） */
  async function loadActiveGateway() {
    try {
      const data = await openclawInstancesApi.getActive()
      activeGatewayInstanceId.value = data.instanceId
      activeGatewayState.value = data.state
    } catch {
      activeGatewayInstanceId.value = null
      activeGatewayState.value = 'disconnected'
    }
  }

  /** 删除实例（仅限 failed/stopped 状态），同时从本地列表中移除 */
  async function deleteInstance(instanceId: string) {
    const result = await openclawInstancesApi.deleteInstance(instanceId)
    instances.value = instances.value.filter(i => i.id !== instanceId)
    if (currentInstance.value?.id === instanceId) currentInstance.value = null
    total.value = Math.max(0, total.value - 1)
    return result
  }

  /** 订阅全局实例状态变更 SSE 事件，用于列表页实时更新 */
  function subscribeGlobalEvents() {
    if (globalEventSource) return
    // 订阅时立即拉取后端活跃 Gateway 状态（避免等待下一次事件触发）
    loadActiveGateway()
    // EventSource 不支持自定义 Header，通过 ?token= 查询参数传递认证 token
    const token = useAuthStore().getToken()
    const url = token
      ? `/api/openclaw-instances/events?token=${encodeURIComponent(token)}`
      : '/api/openclaw-instances/events'
    const es = new EventSource(url)
    globalEventSource = es

    // 实例状态变更事件
    es.addEventListener('instance.status-changed', (e) => {
      const data = JSON.parse((e as MessageEvent).data)
      const inst = instances.value.find(i => i.id === data.instanceId)
      if (inst) inst.status = data.to
      const cur = currentInstance.value
      if (cur !== null && cur.id === data.instanceId) cur.status = data.to
    })

    // 健康检查事件
    es.addEventListener('instance.health', (e) => {
      const data = JSON.parse((e as MessageEvent).data)
      const inst = instances.value.find(i => i.id === data.instanceId)
      if (inst && data.lastHealthAt) inst.lastHealthAt = data.lastHealthAt
    })

    // 默认 Gateway 变更事件
    es.addEventListener('instance.default-changed', (e) => {
      const data = JSON.parse((e as MessageEvent).data)
      instances.value.forEach(i => { i.isDefaultGateway = i.id === data.instanceId })
    })

    // 后端 Gateway 切换事件：由 gatewayManager 触发，表示后端实际连接状态变化
    es.addEventListener('gateway.switched', (e) => {
      const data = JSON.parse((e as MessageEvent).data) as {
        instanceId: string | null
        url: string | null
        state: 'connected' | 'connecting' | 'disconnected'
      }
      activeGatewayInstanceId.value = data.instanceId
      activeGatewayState.value = data.state
    })
  }

  /** 关闭全局 SSE 连接 */
  function unsubscribeGlobalEvents() {
    globalEventSource?.close()
    globalEventSource = null
  }

  return {
    instances,
    total,
    loading,
    currentInstance,
    currentDeployments,
    currentBackups,
    activeGatewayInstanceId,
    activeGatewayState,
    loadList,
    loadInstance,
    deploy,
    cancelDeploy,
    retryDeploy,
    runAction,
    loadDeployments,
    loadBackups,
    setDefault,
    unsetDefault,
    connectInstance,
    disconnectActive,
    loadActiveGateway,
    deleteInstance,
    subscribeGlobalEvents,
    unsubscribeGlobalEvents,
  }
})
