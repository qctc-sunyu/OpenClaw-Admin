/**
 * TailScale 全局状态管理（Pinia）
 * 管理账号配置、设备列表、网络概览等核心状态
 */
import { ref, computed } from 'vue'
import { defineStore } from 'pinia'
import type { TailscaleAccount, TailscaleDevice, TailscaleOverview, DeviceQuery } from '@/api/types/tailscale'
import * as api from '@/api/tailscale'

export const useTailscaleStore = defineStore('tailscale', () => {
  const account = ref<TailscaleAccount | null>(null)
  const overview = ref<TailscaleOverview | null>(null)
  const devices = ref<TailscaleDevice[]>([])
  const devicesLoadedAt = ref<number>(0)
  const loading = ref(false)

  const isConfigured = computed(() => !!account.value)

  async function fetchAccount(): Promise<void> {
    try {
      account.value = await api.getAccount()
    } catch {
      account.value = null
    }
  }

  async function saveAccount(input: { tailnet: string; apiKey: string; baseUrl?: string }): Promise<void> {
    account.value = await api.saveAccount(input)
  }

  async function verifyAccount(): Promise<void> {
    account.value = await api.verifyAccount()
  }

  async function removeAccount(): Promise<void> {
    await api.deleteAccount()
    account.value = null
    overview.value = null
    devices.value = []
  }

  async function fetchOverview(): Promise<void> {
    overview.value = await api.getOverview()
  }

  async function fetchDevices(params: DeviceQuery = {}): Promise<TailscaleDevice[]> {
    loading.value = true
    try {
      const result = await api.listDevices(params)
      devices.value = result.items
      devicesLoadedAt.value = Date.now()
      return result.items
    } finally {
      loading.value = false
    }
  }

  return {
    account,
    overview,
    devices,
    devicesLoadedAt,
    loading,
    isConfigured,
    fetchAccount,
    saveAccount,
    verifyAccount,
    removeAccount,
    fetchOverview,
    fetchDevices,
  }
})
