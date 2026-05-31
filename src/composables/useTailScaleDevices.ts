/**
 * 设备列表带轮询的 composable
 * 封装 30s 定时刷新逻辑，组件 unmount 时自动清理
 */
import { ref, onMounted, onUnmounted } from 'vue'
import { useTailscaleStore } from '@/stores/tailscale'
import type { TailscaleDevice, DeviceQuery } from '@/api/types/tailscale'
import { listDevices } from '@/api/tailscale'

export function useTailScaleDevices(query: DeviceQuery = {}, pollInterval = 30_000) {
  const store = useTailscaleStore()
  const devices = ref<TailscaleDevice[]>([])
  const total = ref(0)
  const loading = ref(false)
  const error = ref<string | null>(null)
  let timer: ReturnType<typeof setInterval> | null = null

  async function load() {
    if (!store.isConfigured) return
    loading.value = true
    error.value = null
    try {
      const result = await listDevices(query)
      devices.value = result.items
      total.value = result.total
    } catch (err: unknown) {
      error.value = err instanceof Error ? err.message : 'Failed to load devices'
    } finally {
      loading.value = false
    }
  }

  onMounted(async () => {
    await load()
    timer = setInterval(load, pollInterval)
  })

  onUnmounted(() => {
    if (timer !== null) {
      clearInterval(timer)
      timer = null
    }
  })

  return { devices, total, loading, error, refresh: load }
}
