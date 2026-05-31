import { ref, reactive, onBeforeUnmount } from 'vue'
import { useAuthStore } from '@/stores/auth'

/** 部署流中的单条事件 */
export interface StreamEvent {
  id?: number
  type: string
  stage: string
  stream?: 'stdout' | 'stderr'
  line?: string
  content?: string
  data?: Record<string, unknown>
  ts?: string
}

/** 单个部署阶段的状态 */
export interface StageState {
  status: 'pending' | 'active' | 'ok' | 'fail'
  startedAt?: string
  durationMs?: number
}

/**
 * 订阅部署 SSE 流，解析各类事件并暴露响应式状态
 * @param sseSession 后端返回的 SSE 会话 ID
 */
export function useDeploymentStream(sseSession: string) {
  const events = ref<StreamEvent[]>([])
  const stages = reactive<Record<string, StageState>>({})
  const done = ref(false)
  const failed = ref<{ errorCode: string; errorMessage?: string; stage?: string } | null>(null)
  const currentStage = ref('preflight')
  const meta = reactive<Record<string, string>>({})

  // EventSource 不支持自定义 Header，通过 &token= 查询参数传递认证 token
  const token = useAuthStore().getToken()
  const tokenParam = token ? `&token=${encodeURIComponent(token)}` : ''
  const es = new EventSource(`/api/openclaw-instances/deploy/stream?session=${encodeURIComponent(sseSession)}${tokenParam}`)

  // 阶段开始事件
  es.addEventListener('stage.start', (e) => {
    const data = JSON.parse((e as MessageEvent).data)
    currentStage.value = data.stage
    stages[data.stage] = { status: 'active', startedAt: data.at }
    events.value.push({ type: 'stage.start', stage: data.stage, ts: data.at })
  })

  // 阶段结束事件
  es.addEventListener('stage.end', (e) => {
    const data = JSON.parse((e as MessageEvent).data)
    const stage = stages[data.stage]
    if (stage) {
      stage.status = data.status === 'ok' ? 'ok' : 'fail'
      stage.durationMs = data.durationMs
    }
    events.value.push({ type: 'stage.end', stage: data.stage, data })
  })

  // 日志行事件
  es.addEventListener('log', (e) => {
    const data = JSON.parse((e as MessageEvent).data)
    events.value.push({ type: 'log', stage: data.stage, stream: data.stream, line: data.line })
  })

  // 元数据事件（如安装路径、版本号等）
  es.addEventListener('meta', (e) => {
    const data = JSON.parse((e as MessageEvent).data)
    Object.assign(meta, data)
    events.value.push({ type: 'meta', stage: currentStage.value, data })
  })

  // 部署成功
  es.addEventListener('deployment.succeeded', (e) => {
    const data = JSON.parse((e as MessageEvent).data)
    done.value = true
    events.value.push({ type: 'deployment.succeeded', stage: 'done', data })
    es.close()
  })

  // 部署失败
  es.addEventListener('deployment.failed', (e) => {
    const data = JSON.parse((e as MessageEvent).data)
    failed.value = { errorCode: data.errorCode, errorMessage: data.errorMessage, stage: data.stage }
    events.value.push({ type: 'deployment.failed', stage: data.stage || currentStage.value, data })
    es.close()
  })

  // 部署被取消
  es.addEventListener('deployment.cancelled', (e) => {
    const data = JSON.parse((e as MessageEvent).data)
    failed.value = { errorCode: 'cancelled', stage: data.stage }
    es.close()
  })

  es.onerror = () => {
    // 断线重连由浏览器自动处理，此处仅记录
    if (!done.value && !failed.value) {
      console.warn('[useDeploymentStream] SSE 连接异常，等待浏览器自动重连')
    }
  }

  // 组件卸载时关闭连接，避免内存泄漏
  onBeforeUnmount(() => {
    if (!done.value) es.close()
  })

  return { events, stages, done, failed, currentStage, meta }
}
