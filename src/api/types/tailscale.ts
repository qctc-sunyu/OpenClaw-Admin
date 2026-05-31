/** TailScale 模块 TypeScript 类型定义 */

export interface TailscaleAccount {
  id: number
  tailnet: string
  apiKeyHint: string | null
  accountType: 'personal' | 'starter' | 'premium' | 'enterprise'
  baseUrl: string
  verifiedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface TailscaleDevice {
  id: string
  nodeId: string
  hostname: string
  os: string
  clientVersion: string
  addresses: string[]
  tags: string[]
  authorized: boolean
  tailscaleSshEnabled: boolean
  advertisedRoutes: string[]
  enabledRoutes: string[]
  keyExpiryDisabled: boolean
  lastSeen: string | null
  online: boolean
  linkedHost?: { id: string; name: string } | null
}

export interface TailscaleOverview {
  deviceTotal: number
  deviceOnline: number
  deviceOffline: number
  devicePending: number
  recentJoined: Array<{ id: string; name: string; ts: string }>
  authKeyExpiringSoon: Array<{ id: string; description: string; expiresAt: string }>
  aclLastModifiedAt: string | null
  magicDnsEnabled: boolean | null
  hasPendingSubnetApprovals: boolean
}

export interface TailscaleAuthKey {
  id: string
  tsKeyId: string
  description: string | null
  reusable: boolean
  ephemeral: boolean
  preauthorized: boolean
  tags: string[]
  purpose: 'manual' | 'provision-ssh' | 'provision-script' | 'batch'
  expiresAt: string | null
  revokedAt: string | null
  revealable: boolean
  createdBy: string | null
  createdAt: string
}

export interface TailscaleAcl {
  content: string
  etag: string | null
  fetchedAt: string
}

export interface TailscaleAclSnapshot {
  id: number
  etag: string | null
  comment: string | null
  operator: string | null
  source: 'save' | 'restore' | 'baseline'
  contentPreview: string
  createdAt: string
}

export interface TailscaleDns {
  magicDns: boolean
  nameservers: string[]
  searchPaths: string[]
}

export interface TailscaleAuditLog {
  id: number
  action: string
  operator: string | null
  target: string | null
  detail: Record<string, unknown>
  status: 'success' | 'failure'
  error: string | null
  requestIp: string | null
  createdAt: string
}

export interface SaveAccountInput {
  tailnet: string
  apiKey: string
  baseUrl?: string
}

export interface CreateAuthKeyInput {
  description?: string
  reusable?: boolean
  ephemeral?: boolean
  preauthorized?: boolean
  tags?: string[]
  expirySeconds?: number
}

export interface DeviceQuery {
  search?: string
  tag?: string
  online?: 'true' | 'false'
  page?: number
  pageSize?: number
}
