/**
 * Provision SSE 流订阅 Composable
 * 封装 EventSource，监听 phase/log/delivered/device-joined/done/error 事件
 * 方式 A 使用 session 参数，方式 B/C 使用 token 参数
 */
import { ref, onUnmounted } from 'vue'

export type ProvisionPhase =
  | 'idle' | 'connecting' | 'installing' | 'joining' | 'waiting' | 'done' | 'error'

export interface ProvisionResult {
  deviceId?: string
  tailscaleIp?: string
  hostId?: string
  hostname?: string
}

export interface ProvisionStreamOpts {
  token?: string    // 方式 B/C
  session?: string  // 方式 A
}

export function useProvisionStream(opts: ProvisionStreamOpts) {
  const phase = ref<ProvisionPhase>('idle')
  const logs = ref<string[]>([])
  const result = ref<ProvisionResult | null>(null)
  const error = ref<string | null>(null)

  let es: EventSource | null = null

  function start() {
    const key = opts.token || opts.session
    if (!key) return

    const param = opts.token ? `token=${key}` : `session=${key}`

    phase.value = 'idle'
    logs.value = []
    result.value = null
    error.value = null

    es = new EventSource(`/api/tailscale/provision/stream?${param}`)

    es.addEventListener('phase', (e) => {
      try {
        const data = JSON.parse((e as MessageEvent).data)
        phase.value = data.phase as ProvisionPhase
      } catch { /* ignore parse errors */ }
    })

    es.addEventListener('log', (e) => {
      try {
        const data = JSON.parse((e as MessageEvent).data)
        if (data.line) logs.value = [...logs.value, data.line]
      } catch { /* ignore */ }
    })

    es.addEventListener('delivered', () => {
      if (phase.value === 'idle') phase.value = 'waiting'
    })

    es.addEventListener('device-joined', (e) => {
      try {
        result.value = JSON.parse((e as MessageEvent).data)
        phase.value = 'done'
      } catch { /* ignore */ }
    })

    es.addEventListener('done', (e) => {
      try {
        result.value = JSON.parse((e as MessageEvent).data)
        phase.value = 'done'
        es?.close()
      } catch { /* ignore */ }
    })

    es.addEventListener('error', (e) => {
      try {
        const data = JSON.parse((e as MessageEvent).data)
        error.value = data.message || '安装失败'
      } catch {
        error.value = '连接中断'
      }
      phase.value = 'error'
      es?.close()
    })

    es.onerror = () => {
      if (phase.value !== 'done' && phase.value !== 'error') {
        error.value = 'SSE 连接中断'
        phase.value = 'error'
      }
      es?.close()
    }
  }

  function stop() {
    es?.close()
    es = null
  }

  onUnmounted(stop)

  return { phase, logs, result, error, start, stop }
}
