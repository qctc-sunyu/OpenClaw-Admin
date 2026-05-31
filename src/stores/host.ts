import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { HostRecord, HostFormData, HostSystemInfo, HostAuditLog } from '@/api/types'
import {
  fetchHosts,
  fetchHost,
  createHost,
  updateHost,
  deleteHost,
  testSavedHostConnection,
  fetchSystemInfo,
  fetchAuditLogs,
} from '@/api/hosts'

export const useHostStore = defineStore('host', () => {
  const hosts = ref<HostRecord[]>([])
  const total = ref(0)
  const loading = ref(false)
  const currentHost = ref<HostRecord | null>(null)
  const systemInfo = ref<HostSystemInfo | null>(null)
  const auditLogs = ref<HostAuditLog[]>([])
  const auditTotal = ref(0)
  const error = ref<string | null>(null)

  /** 加载主机列表 */
  async function loadHosts(params?: { search?: string; page?: number; pageSize?: number }) {
    loading.value = true
    error.value = null
    try {
      const result = await fetchHosts(params)
      hosts.value = result.items
      total.value = result.total
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err)
    } finally {
      loading.value = false
    }
  }

  /** 加载单个主机详情 */
  async function loadHost(id: string) {
    loading.value = true
    error.value = null
    try {
      currentHost.value = await fetchHost(id)
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err)
    } finally {
      loading.value = false
    }
  }

  /** 创建主机 */
  async function addHost(data: HostFormData): Promise<HostRecord> {
    const host = await createHost(data)
    hosts.value.unshift(host)
    total.value += 1
    return host
  }

  /** 更新主机 */
  async function editHost(id: string, data: Partial<HostFormData>): Promise<HostRecord> {
    const updated = await updateHost(id, data)
    const idx = hosts.value.findIndex((h) => h.id === id)
    if (idx !== -1) hosts.value[idx] = updated
    if (currentHost.value?.id === id) currentHost.value = updated
    return updated
  }

  /** 删除主机 */
  async function removeHost(id: string) {
    await deleteHost(id)
    hosts.value = hosts.value.filter((h) => h.id !== id)
    total.value = Math.max(0, total.value - 1)
    if (currentHost.value?.id === id) currentHost.value = null
  }

  /** 测试已保存主机的连接，并更新列表中的状态 */
  async function testConnection(id: string) {
    const result = await testSavedHostConnection(id)
    const newStatus = result.success ? ('online' as const) : ('offline' as const)
    const idx = hosts.value.findIndex((h) => h.id === id)
    if (idx !== -1) hosts.value[idx] = { ...hosts.value[idx], status: newStatus } as typeof hosts.value[0]
    if (currentHost.value?.id === id) {
      currentHost.value = { ...currentHost.value, status: newStatus }
    }
    return result
  }

  /** 加载系统信息 */
  async function loadSystemInfo(id: string) {
    systemInfo.value = null
    systemInfo.value = await fetchSystemInfo(id)
  }

  /** 加载审计日志 */
  async function loadAuditLogs(id: string, params?: { page?: number; pageSize?: number }) {
    const result = await fetchAuditLogs(id, params)
    auditLogs.value = result.items
    auditTotal.value = result.total
  }

  return {
    hosts,
    total,
    loading,
    currentHost,
    systemInfo,
    auditLogs,
    auditTotal,
    error,
    loadHosts,
    loadHost,
    addHost,
    editHost,
    removeHost,
    testConnection,
    loadSystemInfo,
    loadAuditLogs,
  }
})
