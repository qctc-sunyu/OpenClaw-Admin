export type InstanceStatus = 'pending' | 'deploying' | 'running' | 'stopped' | 'failed' | 'uninstalled'
export type OcChannel = 'stable' | 'beta' | 'dev'
export type GatewayBind = 'loopback' | 'lan' | 'tailnet'
export type GatewayAuthMode = 'token' | 'password' | 'none'
export type TailScaleServe = 'off' | 'serve' | 'funnel'
export type DaemonRuntime = 'node' | 'bun'
export type AuthChoice =
  | 'apiKey' | 'openai-api-key' | 'gemini-api-key'
  | 'zai-coding-global' | 'zai-coding-cn' | 'zai-global' | 'zai-cn'
  | 'moonshot-api-key' | 'mistral-api-key' | 'synthetic-api-key'
  | 'opencode-zen' | 'opencode-go' | 'ollama'
  | 'custom-api-key' | 'lmstudio' | 'skip'

export interface HostBrief {
  id: string
  name: string
  ip: string
  tailscaleIp: string | null
  tailscaleOnline: boolean
  sshPort: number
}

export interface LatestDeployment {
  id: string
  kind: string
  status: 'pending' | 'running' | 'success' | 'failed' | 'cancelled'
  stage: string
  startedAt: string
  finishedAt?: string | null
}

export interface OpenClawInstance {
  id: string
  hostId: string
  host?: HostBrief
  instanceName: string
  installMethod: 'npm' | 'git'
  version: string | null
  requestedVersion: string | null
  channel: OcChannel
  gatewayPort: number
  gatewayBind: GatewayBind
  gatewayAuthMode: GatewayAuthMode
  gatewayTokenHint: string | null
  tailscaleServe: TailScaleServe
  workspacePath: string | null
  stateDir: string | null
  daemonRuntime: DaemonRuntime
  authChoice: AuthChoice | null
  authProviderKeyHint: string | null
  authCustomBaseUrl: string | null
  authCustomModelId: string | null
  authCustomCompatibility: 'openai' | 'anthropic' | null
  modelDefault: string | null
  status: InstanceStatus
  isDefaultGateway: boolean
  lastHealthAt: string | null
  lastVersionCheckedAt: string | null
  notes: string | null
  createdAt: string
  updatedAt: string
  latestDeployment?: LatestDeployment
  deploymentsCount?: number
  backupsCount?: number
}

export interface DeployRequest {
  hostId: string
  instanceName: string
  installMethod: 'npm' | 'git'
  channel: OcChannel
  requestedVersion: string | null
  gatewayPort: number
  gatewayBind: GatewayBind
  gatewayAuthMode: GatewayAuthMode
  gatewayToken: string | null
  tailscaleServe: TailScaleServe
  daemonRuntime: DaemonRuntime
  installDaemon: boolean
  auth: {
    choice: AuthChoice
    anthropicApiKey?: string
    openaiApiKey?: string
    geminiApiKey?: string
    zaiApiKey?: string
    moonshotApiKey?: string
    mistralApiKey?: string
    syntheticApiKey?: string
    custom?: {
      baseUrl: string
      modelId: string
      apiKey: string
      compatibility: 'openai' | 'anthropic'
      providerId?: string
    }
  }
  modelDefault: string | null
}

export interface DeployResponse {
  instanceId: string
  deploymentId: string
  sseSession: string
  streamUrl: string
}

export interface Deployment {
  id: string
  instanceId: string
  kind: string
  sessionId: string
  stage: string
  status: 'pending' | 'running' | 'success' | 'failed' | 'cancelled'
  exitCode: number | null
  errorCode: string | null
  errorMessage: string | null
  startedAt: string
  finishedAt: string | null
  operator: string
  meta: Record<string, unknown>
}

export interface DeploymentEvent {
  id: number
  ts: string
  stream: 'stdout' | 'stderr' | 'meta' | 'stage'
  stage: string | null
  content: string
}

export interface OcBackup {
  id: string
  instanceId: string
  filename: string
  sizeBytes: number
  localPath: string
  checksumSha256: string
  createdAt: string
  createdBy: string
}

export type ActionOp = 'restart' | 'start' | 'stop' | 'update' | 'uninstall' | 'backup' | 'doctor' | 'health'

export interface ActionResponse {
  opId: string
  sseSession: string
  streamUrl: string
}

export interface HealthResponse {
  ok: boolean
  raw?: Record<string, unknown>
  at: string
}
