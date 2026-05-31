# 主机管理模块 — 前端设计

## 目录结构

```
src/
├── api/
│   └── hosts.ts                      # 封装 /api/hosts/* HTTP 调用
├── types/
│   └── host.ts                       # 所有类型定义
├── stores/
│   ├── host.ts                       # 主机 CRUD 状态
│   └── host-monitor.ts               # 实时监控 SSE 订阅（Phase 2）
├── composables/
│   └── useHostTerminal.ts            # Web 终端生命周期封装
├── views/hosts/
│   ├── HostsPage.vue                 # 主机列表页（主入口）
│   ├── HostFormDrawer.vue            # 新增/编辑抽屉
│   ├── HostDetailPage.vue            # 主机详情容器（Tab 导航）
│   ├── HostOverviewTab.vue           # 系统概览 Tab（Phase 1）
│   ├── HostTerminalTab.vue           # Web 终端 Tab（Phase 1）
│   ├── HostAuditTab.vue              # 审计日志 Tab（Phase 1）
│   ├── HostMonitorTab.vue            # 实时监控 Tab（Phase 2）
│   ├── HostProcessesTab.vue          # 进程管理 Tab（Phase 2）
│   ├── HostFilesTab.vue              # SFTP 文件浏览 Tab（Phase 3）
│   └── components/
│       ├── HostStatusBadge.vue       # 在线状态徽标
│       ├── HostAuthTypeTag.vue       # 认证方式标签
│       ├── MetricGaugeCard.vue       # 指标仪表盘卡片（Phase 2）
│       └── MetricLineChart.vue       # ECharts 折线图（Phase 2）
```

---

## 路由配置

在 `src/router/routes.ts` 主布局子路由中新增：

```typescript
{
  path: 'hosts',
  name: 'Hosts',
  component: () => import('@/views/hosts/HostsPage.vue'),
  meta: {
    titleKey: 'routes.hosts',
    icon: 'ServerOutline',
    gateway: 'host',
  }
},
{
  path: 'hosts/:id',
  name: 'HostDetail',
  component: () => import('@/views/hosts/HostDetailPage.vue'),
  meta: {
    titleKey: 'routes.hostDetail',
    hidden: true,
    gateway: 'host',
  }
},
```

---

## 类型定义（`src/types/host.ts`）

```typescript
// 主机记录（列表/详情返回）
export interface HostRecord {
  id: string
  name: string
  hostname: string
  port: number
  username: string
  authType: 'password' | 'privateKey'
  hasPassword: boolean
  hasPrivateKey: boolean
  osType: 'linux' | 'darwin' | 'windows' | 'other'
  osDistro?: string
  arch?: string
  cloudProvider: string
  region?: string
  groupName?: string
  tags: string[]
  description?: string
  lastStatus: 'online' | 'offline' | 'unknown'
  lastConnectedAt?: number
  lastError?: string
  createdAt: number
  updatedAt: number
}

// 表单数据（新增/编辑提交）
export interface HostFormData {
  name: string
  hostname: string
  port: number
  username: string
  authType: 'password' | 'privateKey'
  password?: string       // 空字符串 = 保持原值
  privateKey?: string     // 空字符串 = 保持原值
  passphrase?: string
  osType: 'linux' | 'darwin' | 'windows' | 'other'
  cloudProvider: string
  region?: string
  groupName?: string
  tags: string[]
  description?: string
}

// 系统信息
export interface HostSystemInfo {
  hostname: string
  kernel: string
  distro: string
  arch: string
  uptime: number
  uptimeHuman: string
  cpuModel: string
  cpuCores: number
  memTotal: number
  timezone: string
  loadAvg: [number, number, number]
}

// 资源指标（Phase 2）
export interface HostMetricsSnapshot {
  cpuPercent: number
  memUsed: number
  memTotal: number
  memPercent: number
  diskUsed: number
  diskTotal: number
  diskPercent: number
  load1: number
  load5: number
  load15: number
  netRx: number
  netTx: number
  sampledAt: number
}

// 审计日志条目
export interface HostAuditLog {
  id: string
  hostId: string
  action: string
  actor?: string
  detail: Record<string, unknown>
  status: 'success' | 'failure'
  error?: string
  createdAt: number
}

// 进程信息（Phase 2）
export interface HostProcess {
  pid: number
  user: string
  cpuPercent: number
  memPercent: number
  command: string
  status: string
}
```

---

## Store 设计

### `src/stores/host.ts`

```typescript
export const useHostStore = defineStore('host', () => {
  const hosts = ref<HostRecord[]>([])
  const total = ref(0)
  const loading = ref(false)

  async function fetchHosts(params?: HostListParams): Promise<void>
  async function getHost(id: string): Promise<HostRecord>
  async function createHost(data: HostFormData): Promise<HostRecord>
  async function updateHost(id: string, data: HostFormData): Promise<HostRecord>
  async function deleteHost(id: string): Promise<void>
  async function testConnection(idOrPayload: string | HostFormData): Promise<{ ok: boolean; latency?: number; message: string }>

  return { hosts, total, loading, fetchHosts, getHost, createHost, updateHost, deleteHost, testConnection }
})
```

### `src/stores/host-monitor.ts`（Phase 2）

```typescript
export const useHostMonitorStore = defineStore('host-monitor', () => {
  const activeHostId = ref<string | null>(null)
  const latestMetrics = ref<HostMetricsSnapshot | null>(null)
  const metricsHistory = ref<HostMetricsSnapshot[]>([])  // 环形缓冲，最多 60 条

  function subscribe(hostId: string): void    // 建立 SSE 连接
  function unsubscribe(): void                // 关闭 SSE（页面离开时调用）

  return { activeHostId, latestMetrics, metricsHistory, subscribe, unsubscribe }
})
```

---

## 页面交互设计

### `HostsPage.vue` — 主机列表页

**布局：**
- 顶部：搜索框 + 分组下拉 + 状态过滤 + 「新增主机」按钮
- 主体：`n-data-table`，支持分页

**表格列：** 名称、主机地址、端口、用户名、认证方式、OS、分组、标签、状态、最近连接时间、操作

**操作列：** 连接测试 | 编辑 | 进入详情 | 删除（二次确认）

**状态徽标：**
- `online` → 绿色脉冲点
- `offline` → 灰色静止点
- `unknown` → 黄色问号

---

### `HostFormDrawer.vue` — 新增/编辑抽屉

**表单分组：**

1. **基础信息**：展示名称、主机地址、SSH 端口（默认 22）、用户名
2. **认证方式**（radio 切换）：
   - 密码：密码输入框，编辑时占位提示「留空保持原密码」
   - 私钥：多行文本（粘贴 PEM 私钥）+ 密码短语
3. **「连接测试」按钮**：保存前可提前验证配置
4. **主机元信息**（可折叠）：OS 类型、云服务商、地域、分组、标签、备注

---

### `HostDetailPage.vue` — 主机详情容器

顶部：主机名称 + 地址 + 状态徽标 + 「编辑」按钮

**Phase 1 Tab：**
- 「系统概览」— HostOverviewTab
- 「终端」— HostTerminalTab
- 「审计日志」— HostAuditTab

**Phase 2 追加：**
- 「监控」— HostMonitorTab
- 「进程」— HostProcessesTab

**Phase 3 追加：**
- 「文件」— HostFilesTab

---

### `HostOverviewTab.vue`

Phase 1：
- 系统信息卡片（发行版、内核、架构、运行时间、时区、CPU 型号、核数、内存总量）
- 「刷新系统信息」按钮

Phase 2 追加：
- CPU / 内存 / 磁盘仪表盘卡片（`MetricGaugeCard.vue`）
- 当前负载均值

---

### `HostTerminalTab.vue`（Phase 1）

复用 `@xterm/xterm` + SSE 模式，与现有 `TerminalPage.vue` 架构一致：

1. 进入 Tab → 调用 `POST /api/hosts/:id/terminal/open` 获取 `sessionId`
2. 建立 `EventSource` 订阅终端输出流
3. xterm 用户输入 → `POST /api/hosts/terminal/:sessionId/input`
4. `onUnmounted` → `DELETE /api/hosts/terminal/:sessionId`
5. 每 30 秒发送心跳保活

---

### `HostMonitorTab.vue`（Phase 2）

- 进入 Tab → `useHostMonitorStore().subscribe(hostId)`
- 离开 Tab → `unsubscribe()`
- ECharts 折线图：CPU / 内存 / 磁盘 / 负载，共享时间轴
- 历史窗口：最近 60 个点（~10 分钟，10s/点）

---

### `HostAuditTab.vue`（Phase 1）

- 分页表格：时间、操作类型、操作人、状态、详情
- 支持 action / status 过滤
- 失败记录红色标注，详情可折叠展示 JSON

---

## ECharts 引入方案（Phase 2）

```bash
npm install echarts
```

按需引入，减少 bundle 体积：

```typescript
import { use } from 'echarts/core'
import { LineChart } from 'echarts/charts'
import { GridComponent, TooltipComponent, LegendComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
use([LineChart, GridComponent, TooltipComponent, LegendComponent, CanvasRenderer])
```

封装 `MetricLineChart.vue` 接收 `series` + `timestamps` props，
内部管理 ECharts 实例生命周期，各 Tab 直接传数据使用。
