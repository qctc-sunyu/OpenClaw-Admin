# 前端设计

## 路由

在 `src/router/routes.ts` 紧跟 `TailScale` 折叠组之后插入 3 条路由:

```ts
{
  path: 'openclaw-instances',
  name: 'OpenClawInstances',
  component: () => import('@/views/openclaw-instances/OpenClawInstancesPage.vue'),
  meta: { titleKey: 'routes.openclawInstances', icon: 'CubeOutline', gateway: 'openclaw' },
},
{
  path: 'openclaw-instances/deploy',
  name: 'OpenClawInstanceDeploy',
  component: () => import('@/views/openclaw-instances/DeployWizardPage.vue'),
  meta: { titleKey: 'routes.openclawInstanceDeploy', hidden: true },
},
{
  path: 'openclaw-instances/:id',
  name: 'OpenClawInstanceDetail',
  component: () => import('@/views/openclaw-instances/OpenClawInstanceDetailPage.vue'),
  meta: { titleKey: 'routes.openclawInstanceDetail', hidden: true },
},
```

i18n 键需要在 `src/i18n/messages/zh-CN.ts` 和 `en-US.ts` 的 `routes` 字段补齐:
`openclawInstances='OpenClaw 实例'`、`openclawInstanceDetail='实例详情'`、`openclawInstanceDeploy='部署 OpenClaw'`。

`AppSidebar.vue` 会自动拾取(约定)。为了视觉一致,保持图标 `CubeOutline`,与"主机管理 ServerOutline"、"TailScale CloudOutline"区分。

## Store

`src/stores/openclawInstance.ts`,Pinia composition style:

```ts
export const useOpenClawInstanceStore = defineStore('openclawInstance', () => {
  const instances = ref<OpenClawInstance[]>([])
  const total = ref(0)
  const loading = ref(false)
  const currentInstance = ref<OpenClawInstance | null>(null)
  const currentDeployments = ref<Deployment[]>([])
  const healthBroadcast = ref<Map<string, HealthUpdate>>(new Map())

  async function loadList(params: ListParams) { /* … */ }
  async function loadInstance(id: string) { /* … */ }
  async function deploy(payload: DeployRequest): Promise<DeployResponse> { /* … */ }
  async function cancelDeploy(instanceId: string) { /* … */ }
  async function retryDeploy(instanceId: string, overrides?: Partial<DeployRequest>) { /* … */ }
  async function runAction(instanceId: string, op: ActionOp, body: any) { /* … */ }
  async function setDefault(instanceId: string) { /* … */ }
  async function unsetDefault(instanceId: string) { /* … */ }
  function subscribeGlobalEvents() { /* EventSource 到 /api/openclaw-instances/events */ }
  function unsubscribeGlobalEvents() { /* … */ }

  return { instances, total, loading, currentInstance, currentDeployments, healthBroadcast,
    loadList, loadInstance, deploy, cancelDeploy, retryDeploy, runAction,
    setDefault, unsetDefault, subscribeGlobalEvents, unsubscribeGlobalEvents }
})
```

`subscribeGlobalEvents()` 在用户登录后由 `DefaultLayout.vue` 挂一次,实例状态实时更新无需页面轮询。

## TypeScript 类型

`src/api/types/openclaw-instance.ts`:

```ts
export type InstanceStatus = 'pending' | 'deploying' | 'running' | 'stopped' | 'failed' | 'uninstalled'
export type Channel = 'stable' | 'beta' | 'dev'
export type GatewayBind = 'loopback' | 'lan' | 'tailnet'
export type GatewayAuthMode = 'token' | 'password' | 'none'
export type TailScaleServe = 'off' | 'serve' | 'funnel'
export type DaemonRuntime = 'node' | 'bun'
export type AuthChoice = 'apiKey' | 'openai-api-key' | 'gemini-api-key'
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

export interface OpenClawInstance {
  id: string
  hostId: string
  host: HostBrief
  instanceName: string
  installMethod: 'npm' | 'git'
  version: string | null
  requestedVersion: string | null
  channel: Channel
  gatewayPort: number
  gatewayBind: GatewayBind
  gatewayAuthMode: GatewayAuthMode
  gatewayTokenHint: string | null
  tailscaleServe: TailScaleServe
  daemonRuntime: DaemonRuntime
  authChoice: AuthChoice | null
  authProviderKeyHint: string | null
  modelDefault: string | null
  status: InstanceStatus
  isDefaultGateway: boolean
  lastHealthAt: string | null
  createdAt: string
  updatedAt: string
  latestDeployment?: {
    id: string
    kind: string
    status: 'pending' | 'running' | 'success' | 'failed' | 'cancelled'
    stage: string
    startedAt: string
  }
}

export interface DeployRequest {
  hostId: string
  instanceName: string
  installMethod: 'npm' | 'git'
  channel: Channel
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

export type ActionOp = 'restart' | 'update' | 'uninstall' | 'backup' | 'doctor' | 'health'
```

`src/api/types/index.ts` re-export:`export * from './openclaw-instance'`。

## 页面组件

### `OpenClawInstancesPage.vue`

布局与 `HostsPage.vue` 对称:顶部 Header(标题 + 数量 tag + 搜索 + "部署实例"按钮)+ NDataTable。

列:

| 列 | 渲染 |
|----|------|
| 实例名 | `<a @click="router.push(\`/openclaw-instances/${row.id}\`)">` |
| 主机 | 主机名 + TailScale IP 的小字 |
| 版本 | 版本号 + 通道 tag |
| 绑定 | `gatewayBind` tag;`tailnet` 用 `info` 色 |
| 状态 | `InstanceStatusBadge` |
| 默认 | `is_default_gateway=true` 时显示金色 star |
| 最后健康 | 相对时间 `5 分钟前` |
| 操作 | 按钮组:详情 / 重启 / 升级 / 备份 / 卸载 |

右上角"部署实例"按钮打开 `DeployWizardDrawer.vue`(也可以是独立路由页)。

### `DeployWizardDrawer.vue`

使用 naive-ui `NDrawer` + `NSteps`,4 步:

1. **选主机**:显示所有 `tailscaleOnline=true` 的主机卡片(grid 两列),已有实例的置灰。点击选中。
2. **安装参数**:表单(版本通道 radio + 精确版本 input + 安装方式 radio + 实例名 input)。
3. **Gateway 配置**:
   - 端口 number input(默认 18789)
   - 绑定 radio(`loopback`/`lan`/`tailnet`,默认 tailnet;`tailnet` 卡片展示主机的 TailScale IP 作为最终地址)
   - 认证模式 radio(默认 token;`Gateway Token` 输入框下方一个"生成"按钮)
   - TailScale 暴露 radio(默认 off)
   - daemon 运行时 radio(默认 node)
4. **模型 & Auth**:
   - Provider 下拉(列出所有 AuthChoice)
   - 根据 Provider 切换字段组(Anthropic/OpenAI → 单 API Key 字段,Custom → 4 字段)
   - API Key 字段用 `type=password` 输入 + 眼睛按钮切换显隐
   - 下拉 "默认模型":根据 Provider 推荐常见模型(Anthropic → `claude-sonnet-4-6`、OpenAI → `gpt-5.4`),允许用户输入自定义

每步底部"上一步/下一步";最后一步变"开始部署"。

**表单校验**:用 `zod` schema 或 naive-ui 自带 rules;`auth.choice` 与字段联动校验。

提交后拿到 `{instanceId, deploymentId, sseSession}` → 关闭抽屉 → `router.push('/openclaw-instances/'+instanceId)?sseSession=...` → 详情页自动打开 `DeployStageStepper` + `OpsConsole`。

**防表单泄密**:
- 所有 `apiKey` 绑到 local `ref`(不进 Pinia 持久化);
- 提交后立即 `form.auth = resetDefaults()`,不保留明文;
- 不调用 `sessionStorage.setItem`;
- 出错时"重新填写"保留 host/版本/gateway 配置,但清空 auth。

### `OpenClawInstanceDetailPage.vue`

布局与 `HostDetailPage.vue` 同风格:顶部返回 + 实例名 + 状态 badge + 默认星;基本信息小卡片(主机、版本、Gateway URL、最后健康);NTabs(概览 / 配置 / 运维 / 备份 / 日志);可折叠 `OpsConsole` 实时日志。url query `?sseSession=xxx` 存在时自动订阅该 session 并展开 OpsConsole。

### Tab 组件

**`InstanceOverviewTab.vue`**
- 继承 `HostOverviewTab.vue` 的 `info-grid` 视觉。
- 4 张卡:基本信息、Gateway、Auth / Model、部署溯源(最近 deployment 的 wrapperPid/nodeVersion/onboardSummary)。
- Gateway URL 带"复制"按钮;Token 只展示 hint,旁边"查看完整 Token"按钮二次确认。

**`InstanceConfigTab.vue`**
- 只读展示 `openclaw.json` 的关键段(通过 `openclaw config print --json` 远端拉取)。
- 底部"运行 doctor"按钮,连到 `POST /action/doctor`;"自动修复"额外传 `fix=true`。

**`InstanceOpsTab.vue`**
- 垂直卡片列表:重启 / 升级 / 备份 / 卸载 / 设为默认 Gateway。
- 每卡都有:动作描述 + 参数表单 + 确认按钮 + 最近一次结果摘要。
- 升级卡的参数表单展示当前版本 + 目标通道 + 精确版本;"预览"按钮先跑 `dryRun=true`。
- 卸载卡特别:二次弹窗,输入实例名才能点击确认。
- 设为默认卡:toggle;切换后弹 modal"已切换 Admin 上游 Gateway,原有 Chat 会话将断开重连"。

**`InstanceBackupsTab.vue`**
- 表格:时间 / 大小 / 校验和(mono) / 创建者 / 操作(下载/删除)。
- 顶部"立即备份"按钮打开小抽屉,勾选是否包含 workspace。
- 下载走 `/backups/:bkId/download` 的 302 重定向或 blob 流式。

**`InstanceLogsTab.vue`**
- 左侧时间线列表(deployment + ops),按 `started_at` 倒序;条目着色按 `status`。
- 右侧选中条目的完整 event stream,用 `OpsConsole` 只读模式渲染;支持搜索高亮。
- "下载原始日志"按钮,产出 `deployment-<depId>.log`。

## 共享组件

### `InstanceStatusBadge.vue`
与 `HostStatusBadge.vue` 同构;颜色:running=success、deploying=info、stopped=warning、failed=error、uninstalled=default。

### `ChannelTag.vue`
`stable` = default、`beta` = info、`dev` = warning。

### `DeployStageStepper.vue`
水平 5 步 NSteps,每步接受 `{stage, status, durationMs}`;`status='active'` 加转圈。

### `OpsConsole.vue`
xterm 风格的只读日志面板:
- 虚拟滚动(> 5000 行启用);
- 颜色编码:stderr 红、stdout 常规、meta/stage 斜体灰、错误行(`::error::` 前缀)加亮;
- 按钮:暂停滚动、跳底部、搜索、下载。
- 复用 `HostTerminalTab.vue` 的 xterm 配色常量。

## Composable

### `useDeploymentStream.ts`

```ts
export function useDeploymentStream(sseSession: string) {
  const events = ref<StreamEvent[]>([])
  const stages = reactive<Record<string, StageState>>({})
  const done = ref(false)
  const failed = ref<{ errorCode: string; errorMessage: string } | null>(null)

  const es = new EventSource(`/api/openclaw-instances/deploy/stream?session=${sseSession}`)
  es.addEventListener('stage.start', (e) => { ... })
  es.addEventListener('stage.end', (e) => { ... })
  es.addEventListener('log', (e) => { ... })
  es.addEventListener('deployment.succeeded', (e) => { done.value = true })
  es.addEventListener('deployment.failed', (e) => { failed.value = JSON.parse(e.data) })
  onBeforeUnmount(() => es.close())
  return { events, stages, done, failed }
}
```

支持 `lastEventId` 断线重连:`es.url + '&lastEventId=' + lastId` 自动由浏览器标准重连机制处理。

### `useOpsStream.ts`

与 `useDeploymentStream` 相同结构,仅 session 前缀不同。可合并成一个 `useServerStream.ts`。

## i18n 文案

在 `zh-CN.ts` / `en-US.ts` 增加 `openclawInstances` 对象:

```ts
openclawInstances: {
  pageTitle: 'OpenClaw 实例',
  deployButton: '部署实例',
  emptyState: '还没有任何 OpenClaw 实例,选择一台已接入 TailScale 的主机开始部署。',
  wizard: { step1: '选择主机', step2: '安装参数', step3: 'Gateway 配置', step4: '模型与 Auth' },
  ops: { restart: '重启', update: '升级', uninstall: '卸载', backup: '备份', doctor: '诊断', health: '健康检查' },
  status: { running: '运行中', deploying: '部署中', stopped: '已停止', failed: '失败', uninstalled: '已卸载' },
}
```

## UX 细节

- **主机 TailScale 离线时**:向导 Step 1 该卡片灰化 + 旁边红色 "TailScale 离线";悬浮 tooltip "请先在主机详情页等待 TailScale 上线"。
- **部署进行中用户离开页面**:不主动断 SSE,后端依然运行;用户回来能继续看进度(靠 lastEventId 续传)。
- **同主机已部署**:直接跳详情而不是新建。
- **敏感字段复制**:Gateway Token/API Key 复制按钮点击前弹"将复制凭据到剪贴板,确认?"。
- **黑暗模式**:所有颜色走 naive-ui 主题变量,不硬编码。

## 与现有 "OpenClaw 管理(Gateway 客户端)" 页面的集成

在 `ConnectionStatus.vue` 顶部指示当前 `OPENCLAW_WS_URL` 来源;若是某个实例设为默认,显示实例名 + 快捷跳转到详情页。反向地,详情页的"设为默认"按钮 tooltip 指向 `ConnectionStatus.vue` 在顶部的位置。
