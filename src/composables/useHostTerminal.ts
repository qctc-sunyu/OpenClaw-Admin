/**
 * SSH Web Terminal composable
 * 封装与后端 /api/hosts/:id/terminal/* 接口的交互逻辑
 * 供 HostTerminalTab.vue 使用
 */
import { ref, onUnmounted } from 'vue'
import { createTerminalSession, closeTerminalSession } from '@/api/hosts'
import { useAuthStore } from '@/stores/auth'

export function useHostTerminal(hostId: string) {
  const sessionId = ref<string | null>(null)
  const connected = ref(false)
  const error = ref<string | null>(null)
  let eventSource: EventSource | null = null
  let outputCallback: ((data: string) => void) | null = null
  let closeCallback: (() => void) | null = null

  function getToken(): string | null {
    const authStore = useAuthStore()
    return authStore.getToken() || null
  }

  function authHeaders(): Record<string, string> {
    const token = getToken()
    return token ? { Authorization: `Bearer ${token}` } : {}
  }

  /** 建立 SSH 会话并连接 SSE 输出流 */
  async function connect() {
    if (connected.value) return

    error.value = null
    try {
      const sid = await createTerminalSession(hostId)
      sessionId.value = sid

      // EventSource 不支持自定义 Header，改用 URL query 参数传 token
      const url = new URL(`/api/hosts/${hostId}/terminal/${sid}/stream`, window.location.origin)
      const token = getToken()
      if (token) url.searchParams.set('token', token)

      eventSource = new EventSource(url.toString())

      eventSource.onmessage = (e) => {
        try {
          const event = JSON.parse(e.data)
          if (event.type === 'output' && outputCallback) {
            outputCallback(atob(event.data))
          } else if (event.type === 'close') {
            disconnect()
            closeCallback?.()
          }
        } catch (_) {}
      }

      eventSource.onerror = () => {
        if (connected.value) {
          error.value = 'SSE 连接已断开'
          disconnect()
        }
      }

      connected.value = true
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err)
    }
  }

  /** 断开并清理会话 */
  async function disconnect() {
    connected.value = false

    if (eventSource) {
      eventSource.close()
      eventSource = null
    }

    if (sessionId.value) {
      const sid = sessionId.value
      sessionId.value = null
      try {
        await closeTerminalSession(hostId, sid)
      } catch (_) {}
    }
  }

  /** 向 SSH 会话发送键盘输入 */
  async function sendInput(data: string) {
    if (!sessionId.value || !connected.value) return
    try {
      await fetch(`/api/hosts/${hostId}/terminal/${sessionId.value}/input`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ data }),
      })
    } catch (_) {}
  }

  /** 通知后端调整终端窗口大小 */
  async function resize(cols: number, rows: number) {
    if (!sessionId.value || !connected.value) return
    try {
      await fetch(`/api/hosts/${hostId}/terminal/${sessionId.value}/resize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ cols, rows }),
      })
    } catch (_) {}
  }

  /** 注册终端输出回调 */
  function onOutput(cb: (data: string) => void) {
    outputCallback = cb
  }

  /** 注册连接关闭回调 */
  function onClose(cb: () => void) {
    closeCallback = cb
  }

  onUnmounted(() => {
    disconnect()
  })

  return { sessionId, connected, error, connect, disconnect, sendInput, resize, onOutput, onClose }
}
