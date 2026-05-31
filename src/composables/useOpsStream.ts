import { ref, onBeforeUnmount } from 'vue'
import type { StreamEvent } from './useDeploymentStream'
import { useAuthStore } from '@/stores/auth'

/**
 * 订阅运维操作 SSE 流（restart/update/backup/doctor 等），
 * 相比 useDeploymentStream 更轻量，不处理阶段步进
 * @param sseSession 后端返回的 SSE 会话 ID
 */
export function useOpsStream(sseSession: string) {
  const events = ref<StreamEvent[]>([])
  const done = ref(false)
  const failed = ref<{ errorCode: string; errorMessage?: string } | null>(null)

  // EventSource 不支持自定义 Header，通过 &token= 查询参数传递认证 token
  const token = useAuthStore().getToken()
  const tokenParam = token ? `&token=${encodeURIComponent(token)}` : ''
  const es = new EventSource(`/api/openclaw-instances/deploy/stream?session=${encodeURIComponent(sseSession)}${tokenParam}`)

  // 日志行事件
  es.addEventListener('log', (e) => {
    const data = JSON.parse((e as MessageEvent).data)
    events.value.push({ type: 'log', stage: data.stage || '', stream: data.stream, line: data.line })
  })

  // 操作成功完成
  es.addEventListener('deployment.succeeded', (e) => {
    const data = JSON.parse((e as MessageEvent).data)
    done.value = true
    events.value.push({ type: 'deployment.succeeded', stage: 'done', data })
    es.close()
  })

  // 操作失败
  es.addEventListener('deployment.failed', (e) => {
    const data = JSON.parse((e as MessageEvent).data)
    failed.value = { errorCode: data.errorCode, errorMessage: data.errorMessage }
    events.value.push({ type: 'deployment.failed', stage: data.stage || '', data })
    es.close()
  })

  // 组件卸载时关闭连接，避免内存泄漏
  onBeforeUnmount(() => {
    if (!done.value) es.close()
  })

  return { events, done, failed }
}
