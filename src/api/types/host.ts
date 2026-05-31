export type HostStatus = 'online' | 'offline' | 'unknown'
export type HostAuthType = 'password' | 'key'

export interface HostRecord {
  id: string
  name: string
  ip: string
  sshPort: number
  osType: string | null
  cloudProvider: string | null
  tags: string[]
  description: string | null
  authType: HostAuthType
  sshUser: string | null
  /** 脱敏后为 '***'，无凭证为 null */
  sshPassword: string | null
  /** 脱敏后为 '***'，无凭证为 null */
  sshKey: string | null
  status: HostStatus
  lastCheckAt: string | null
  createdAt: string
  updatedAt: string
  // TailScale 关联字段（迁移 003 追加，旧记录默认值见 database.md）
  tailscaleDeviceId: string | null
  tailscaleIp: string | null
  tailscaleHostname: string | null
  tailscaleTags: string[]
  tailscaleOnline: boolean
  tailscaleLastSeen: string | null
  preferredConnectIp: 'public' | 'tailscale'
  connectMode: 'ssh' | 'tailscale_ssh'
  provisionedVia: 'manual' | 'provision-ssh' | 'provision-script-public' | 'provision-script-download'
}

export interface HostFormData {
  name: string
  ip: string
  sshPort: number
  osType: string
  cloudProvider: string
  tags: string[]
  description: string
  authType: HostAuthType
  sshUser: string
  /** 空字符串表示保持原值不变 */
  sshPassword: string
  /** 空字符串表示保持原值不变 */
  sshKey: string
}

export interface HostListResult {
  items: HostRecord[]
  total: number
}

export interface HostTestResult {
  success: boolean
  latency: number | null
  error: string | null
}

export interface HostSystemInfo {
  hostname: string
  os: string
  kernel: string | null
  cpuModel: string
  cpuCores: number | null
  memTotal: number | null       // 字节
  memFree: number | null        // 字节
  memUsed: number | null        // 字节
  memUsagePercent: number | null
  disk: {
    total: string | null
    used: string | null
    usagePercent: number | null
  }
  uptime: string
  uptimeSeconds: number | null
  loadAvg: string | null
  collectedAt: string
}

export interface HostAuditLog {
  id: number
  hostId: string
  action: string
  operator: string
  detail: string | null
  createdAt: string
}

export interface HostAuditListResult {
  items: HostAuditLog[]
  total: number
}
