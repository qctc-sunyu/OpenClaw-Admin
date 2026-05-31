# TailScale 模块 — 前端设计

## 整体原则

- 技术栈：Vue 3 + TypeScript + Naive UI + Pinia + Vue Router（与现有项目一致）
- 编辑器：Monaco Editor（ACL HuJSON 编辑）
- QR 码：`qrcode`（npm，<4KB gzipped）
- 字段命名：后端 snake_case → 前端 camelCase，转换在 `src/api/tailscale.ts` 层完成
- 所有 API 调用包装 `{success, data, error}` 信封，出错统一 `NMessage.error(error)` 提示

---

## 1. 路由与侧栏（决策 D1 = b）

本模块在 `openclaw` gateway 分组下新增**可折叠父菜单** `TailScale`，子项 6 个。

### 1.1 路由追加（`src/router/routes.ts`）

```ts
// 父级 mock 路由（仅用于菜单聚合，不对应实际页面）
{
  path: 'tailscale',
  name: 'TailScale',
  redirect: { name: 'TailScaleOverview' },
  meta: {
    titleKey: 'routes.tailscale',
    icon: 'CloudOutline',
    gateway: 'openclaw',
    isGroup: true,           // 新增约定：父菜单标识
  },
  children: [
    { path: '',           name: 'TailScaleOverview',     component: () => import('@/views/tailscale/TailScaleOverviewPage.vue'),       meta: { titleKey: 'routes.tailscaleOverview',  icon: 'StatsChartOutline',     gateway: 'openclaw' } },
    { path: 'devices',    name: 'TailScaleDevices',      component: () => import('@/views/tailscale/TailScaleDevicesPage.vue'),        meta: { titleKey: 'routes.tailscaleDevices',   icon: 'LaptopOutline',         gateway: 'openclaw' } },
    { path: 'devices/:id',name: 'TailScaleDeviceDetail', component: () => import('@/views/tailscale/TailScaleDeviceDetailPage.vue'),   meta: { titleKey: 'routes.tailscaleDeviceDetail', hidden: true,             gateway: 'openclaw' } },
    { path: 'auth-keys',  name: 'TailScaleAuthKeys',     component: () => import('@/views/tailscale/TailScaleAuthKeysPage.vue'),       meta: { titleKey: 'routes.tailscaleAuthKeys',  icon: 'KeyOutline',            gateway: 'openclaw' } },
    { path: 'acl',        name: 'TailScaleAcl',          component: () => import('@/views/tailscale/TailScaleAclPage.vue'),            meta: { titleKey: 'routes.tailscaleAcl',       icon: 'DocumentTextOutline',   gateway: 'openclaw' } },
    { path: 'dns',        name: 'TailScaleDns',          component: () => import('@/views/tailscale/TailScaleDnsPage.vue'),            meta: { titleKey: 'routes.tailscaleDns',       icon: 'GlobeOutline',          gateway: 'openclaw' } },
    { path: 'settings',   name: 'TailScaleSettings',     component: () => import('@/views/tailscale/TailScaleSettingsPage.vue'),       meta: { titleKey: 'routes.tailscaleSettings',  icon: 'CogOutline',            gateway: 'openclaw' } },
  ],
}
```

### 1.2 `AppSidebar.vue` 需调整点

现有侧栏逻辑仅扁平读取 `mainRoute.children`，需升级为支持 `isGroup` 嵌套：

```ts
// 伪代码思路
function buildMenu(children) {
  return children
    .filter(c => !c.meta?.hidden && matchGateway(c))
    .map(c => {
      if (c.meta?.isGroup && c.children) {
        return {
          type: 'group' as const,
          label: t(c.meta.titleKey),
          key: c.name,
          icon: renderIcon(c.meta.icon),
          children: buildMenu(c.children),  // 递归
        }
      }
      return {
        label: t(c.meta.titleKey),
        key: c.name,
        icon: renderIcon(c.meta.icon),
      }
    })
}
```

使用 Naive UI `NMenu` 自身的 `children` 字段天然支持折叠父菜单。
默认折叠状态可以通过 `defaultExpandedKeys` 配置。

### 1.3 i18n 键值

`src/i18n/messages/zh-CN.ts` 与 `en-US.ts` 新增：

```ts
routes: {
  // ... 已有
  tailscale: 'TailScale',
  tailscaleOverview: '网络概览',
  tailscaleDevices: '设备管理',
  tailscaleDeviceDetail: '设备详情',
  tailscaleAuthKeys: '接入密钥',
  tailscaleAcl: '访问规则',
  tailscaleDns: 'DNS 配置',
  tailscaleSettings: '设置',
}

tailscale: {
  // 大量功能文案，按页面分命名空间
  overview: { ... },
  devices: { ... },
  authKeys: { ... },
  acl: { ... },
  dns: { ... },
  settings: { ... },
  provision: { ... },
  concepts: { ... },
}
```

完整 i18n 清单见本文末尾附录 A。

---

## 2. 目录结构

```
src/views/tailscale/
├── TailScaleOverviewPage.vue        # 网络概览
├── TailScaleDevicesPage.vue         # 设备列表
├── TailScaleDeviceDetailPage.vue    # 设备详情
├── TailScaleAuthKeysPage.vue        # Auth Key 管理
├── TailScaleAclPage.vue             # ACL 编辑
├── TailScaleDnsPage.vue             # DNS 配置
├── TailScaleSettingsPage.vue        # 账号配置
└── components/
    ├── ConceptHintCard.vue          # 通用新手扫盲卡（顶部）
    ├── DeviceTable.vue              # 设备表格（列表+概览共用）
    ├── DeviceStatusTag.vue          # 在线 / 离线 / 待审批
    ├── AuthKeyFormDrawer.vue        # 新建 Auth Key 抽屉（含属性 Tooltip）
    ├── AuthKeyRevealModal.vue       # 一次性明文展示（复制+倒计时）
    ├── AclEditor.vue                # Monaco 编辑器包装
    ├── AclSnapshotDrawer.vue        # 本地版本历史列表
    ├── AclDiffViewer.vue            # 两版本 Diff
    ├── AclPreviewPanel.vue          # dry-run 访问测试
    ├── ProvisionSshDrawer.vue       # 方式 A 安装日志（SSE）
    ├── ProvisionScriptModal.vue     # 方式 B/C 脚本生成结果
    ├── ProvisionWaitingCard.vue     # 等待设备接入卡（SSE）
    └── UpgradeRequiredTip.vue       # 通用"需升级账号"提示
```

### 2.1 数据层

```
src/api/
├── tailscale.ts            # HTTP 客户端（对应 api.md 所有端点）
├── types/
│   └── tailscale.ts        # TS 类型定义

src/stores/
└── tailscale.ts            # Pinia store

src/composables/
├── useTailScaleDevices.ts  # 设备列表缓存 + 轮询 hook
├── useProvisionStream.ts   # SSE 订阅（接入流程专用）
└── useAclEditor.ts         # ACL 编辑器状态管理
```

---

## 3. 页面详细设计

### 3.1 `TailScaleSettingsPage.vue` — 账号配置

**进入场景**：首次访问 TailScale 任何子菜单时，若 `ts_account` 为空，自动重定向到此页。

**布局**：

```
┌─────────────────────────────────────────────────────────┐
│ 顶部：ConceptHintCard "什么是 Tailnet？如何获取 API Key？" │
├─────────────────────────────────────────────────────────┤
│ 三步引导（NSteps）：                                      │
│   1. 填写 Tailnet 名称  →  2. 填写 API Key  →  3. 验证  │
├─────────────────────────────────────────────────────────┤
│ 当前凭证卡片（已配置时）：                                │
│   Tailnet: alice@github                                 │
│   API Key: tskey-api-abcd…1234 ✓ 已验证                 │
│   上次验证: 2026-04-21 14:30                            │
│   [重新验证] [撤销并重新配置]                             │
├─────────────────────────────────────────────────────────┤
│ 危险区：                                                  │
│   [清空配置]（红色按钮，二次确认）                        │
└─────────────────────────────────────────────────────────┘
```

**字段交互**：
- `tailnet` 输入框带"如何查询？"超链接（展开说明 + 截图步骤）
- `apiKey` 输入框带 `show/hide` 切换；提交前提示"提交后将加密存储，且不可再次查看"
- 三步引导完成后显示 `NResult` 成功页 + 引导跳转到 Overview

### 3.2 `TailScaleOverviewPage.vue` — 网络概览

**布局**（Naive UI `NGrid`）：

```
┌──────┬──────┬──────┬──────┐
│ 12   │  8   │  4   │  1   │   4 张 NStatistic 卡片
│ 总设 │ 在线 │ 离线 │ 待批 │
│ 备数 │ 数   │ 数   │ 准   │
└──────┴──────┴──────┴──────┘
┌──────────────────┬──────────────────┐
│ 最近接入（7天）   │ 即将过期 Auth Key │  左右两列
│ NList：主机名 + 时│ NList：描述+剩余  │
│ 间  + 快捷查看    │ 时间 + 续期入口   │
└──────────────────┴──────────────────┘
┌─────────────────────────────────────┐
│ Tailnet 健康清单（NDescriptions）    │
│  - MagicDNS 状态:  已启用             │
│  - 待审批设备:     1 台（跳转）       │
│  - ACL 最后修改:   2 天前（跳转）    │
└─────────────────────────────────────┘
```

- 卡片点击后跳到 Devices 页并自动按 `online/offline/pending` 过滤。

### 3.3 `TailScaleDevicesPage.vue` — 设备列表

**布局**：

```
顶部工具栏：
[搜索框]  [tag 多选]  [在线状态]  [已授权] ＋右侧 [刷新] [添加主机(方式B/C)]

表格：
| Hostname | TS IP | OS | Tags | 状态 | 最后在线 | 关联主机 | 操作 |
|          |       |    | chip | tag  |          | 跳转     | 菜单 |

操作菜单：
  - 查看详情
  - 重命名
  - 管理 Tags
  - 批准接入（未批准时）
  - 强制下线
  - 从 Tailnet 移除（危险）
  - 绑定到现有主机
```

- 列排序、分页、筛选状态写入 URL（沿用项目模式）
- 每行左侧状态点：绿=在线 / 灰=离线 / 黄=待批准

### 3.4 `TailScaleDeviceDetailPage.vue` — 设备详情

**布局**（`NTabs`）：

```
Tab 1: 基本信息（NDescriptions）
  - hostname、ts ip、os、client 版本、最后在线
  - tags（NDynamicTags 编辑）
  - "复制 SSH 命令" 按钮（自动填 tailscale SSH 语法）

Tab 2: 路由 & Exit Node
  - 申请中的 routes（带审批按钮）
  - 已启用的 routes
  - Exit Node 启用开关

Tab 3: 关联主机
  - 若已关联：展示主机卡片 + 跳转按钮 + 解绑
  - 若未关联：下拉选择已有主机 + 绑定

Tab 4: 原始 JSON
  - Monaco 只读，方便调试
```

### 3.5 `TailScaleAuthKeysPage.vue` — Auth Key 管理

**表格列**：描述 / 属性徽章（R/E/P）/ tags / 有效期剩余 / 操作

**新建流程**：
1. 点击"新建 Auth Key" → 打开 `AuthKeyFormDrawer`
2. 表单字段：
   - 描述（非必填）
   - 四个开关：`reusable` / `ephemeral` / `preauthorized` / `keyExpiryDisabled`
   - tags 多选（联动 ACL tagOwners）
   - expirySeconds 下拉：1h / 1d / 7d / 30d / 90d
3. 提交成功后关闭抽屉，立即打开 `AuthKeyRevealModal`：
   - 展示明文 `tskey-auth-...` 等宽字体
   - 复制按钮（点击触发 `navigator.clipboard.writeText` + `NMessage` 提示）
   - 倒计时 60 秒自动关闭（关闭时后端接口 `POST /reveal/consumed` 清空明文）

### 3.6 `TailScaleAclPage.vue` — ACL 编辑

**布局**：

```
┌──────────────────────────────────────────┬──────────────┐
│                                          │ 右侧侧栏：    │
│                                          │              │
│    Monaco Editor（HuJSON 高亮）          │ [Validate]   │
│    content:{                             │ [Preview] ▼  │
│      tagOwners:{...}                     │              │
│      acls:[...]                          │ [Save] (主)  │
│      ssh:[...]                           │              │
│    }                                     │ [模板库]     │
│                                          │ [历史版本]   │
│                                          │              │
│                                          │ ETag:xxx     │
│                                          │ 上次修改:    │
│                                          │              │
└──────────────────────────────────────────┴──────────────┘
底部：Preview 结果（折叠 / 展开）
```

- Validate：调用 `POST /acl/validate`，错误返回时 Monaco 红线下划
- Preview：`AclPreviewPanel` 输入 src/dst/port → 显示 accept/deny
- 历史版本：`AclSnapshotDrawer` 列表 → 双击查看 diff → 回滚按钮（二次确认）
- Save 前强制 Validate 成功 + 二次确认对话框（红色警示 "ACL 错误会让你锁在网络外"）
- ETag 冲突时弹窗："他人已修改，请重新拉取 / 合并"

### 3.7 `TailScaleDnsPage.vue` — DNS 配置

**三个卡片**（`NCard`）垂直堆叠：
1. MagicDNS 开关（带说明）
2. Global Nameservers：`NDynamicInput` 列表，输入校验 IP
3. Search Domains：`NDynamicInput` 列表

每个修改独立保存按钮；修改后即时写入。

---

## 4. 主机模块的改动

### 4.1 `HostsPage.vue`

表格新增列：

```
| 主机名 | IP/端口 | 用户 | ... | TailScale | 操作 |
                                     │
                                     ├─ 未关联：灰色图标
                                     ├─ 已关联在线：绿色 + 显示 TS IP
                                     └─ 已关联离线：橙色
```

顶部工具栏按钮由"新增主机"改为下拉：
- **SSH 接入主机**（原逻辑）
- **通过脚本接入（无公网 IP）** → 打开 `ProvisionScriptModal`（deliveryMethod=script-public）
- **下载接入脚本**（方式 C） → 打开 `ProvisionScriptModal`（deliveryMethod=script-download）

### 4.2 `HostFormDrawer.vue`

在 SSH 凭证区块下方新增可折叠的 **"TailScale 集成"** 折叠面板：

```
☐ 自动安装 TailScale 并加入 Tailnet

（勾选后显示）
├─ Tags: [tag:server] [tag:openclaw-admin] (多选 chip)
├─ ☑ 启用 Tailscale SSH（推荐）
├─ sudo 策略:
│   ○ root 用户（无需 sudo）
│   ○ 已配置 NOPASSWD sudo
│   ○ 输入 sudo 密码：[________]（不落盘）
├─ Auth Key:
│   ○ 自动生成一次性 key（推荐）
│   ● 使用已有 key：[下拉选择]
└─ [保存并安装] 按钮

```

保存时：
1. 先调 `POST /api/hosts` 创建主机（状态 `provisioned_via='manual'`）
2. 再调 `POST /api/tailscale/provision/ssh`，返回 `streamUrl`
3. 自动打开 `ProvisionSshDrawer`（以抽屉方式占据主机列表右侧）展示实时日志
4. 日志完成后关闭抽屉，刷新主机列表

### 4.3 `HostDetailPage.vue`

新增 Tab `TailScale 信息`：

```
Tab: TailScale
  ┌─ 已关联卡片 ──────────────────────┐
  │  TS IP:         100.64.1.5        │
  │  MagicDNS:      web01.xxx.ts.net  │
  │  Tags:          tag:server ...    │
  │  状态:          ● 在线             │
  │  最后通信:      2 分钟前           │
  │                                    │
  │  [复制 tailscale ssh 命令]         │
  │  [跳转设备详情] [解绑] [强制下线]  │
  └───────────────────────────────────┘

  连接偏好（NRadioGroup）：
    ○ 公网 IP            ● TailScale IP
  连接模式（NRadioGroup）：
    ○ 标准 SSH（用 DB 凭证） ● Tailscale SSH（无凭证）
  [保存修改]
```

- 未关联时：下拉选择设备 + 手动绑定按钮

---

## 5. Pinia Store（`src/stores/tailscale.ts`）

```ts
interface TailscaleAccount {
  tailnet: string
  apiKeyHint: string
  accountType: 'personal' | 'starter' | 'premium' | 'enterprise'
  verifiedAt: string | null
}

interface TailscaleOverview { /* 对应 api.md 2.1 */ }

export const useTailscaleStore = defineStore('tailscale', () => {
  const account = ref<TailscaleAccount | null>(null)
  const overview = ref<TailscaleOverview | null>(null)
  const devices = ref<TailscaleDevice[]>([])
  const devicesLoadedAt = ref<number>(0)

  async function fetchAccount(): Promise<void> { /* ... */ }
  async function saveAccount(input: SaveAccountInput): Promise<void> { /* ... */ }
  async function fetchOverview(): Promise<void> { /* ... */ }
  async function fetchDevices(params?: DeviceQuery): Promise<TailscaleDevice[]> { /* ... */ }
  // ... 以下省略

  const isConfigured = computed(() => !!account.value)

  return { account, overview, devices, isConfigured, fetchAccount, saveAccount, fetchOverview, fetchDevices }
})
```

---

## 6. Composable：`useProvisionStream`

```ts
interface ProvisionStreamOpts {
  token?: string        // 方式 B/C
  session?: string      // 方式 A
}

interface ProvisionStreamState {
  phase: Ref<'idle'|'connecting'|'installing'|'joining'|'waiting'|'done'|'error'>
  logs: Ref<string[]>
  result: Ref<{ deviceId?: string; tailscaleIp?: string; hostId?: string } | null>
  error: Ref<string | null>
}

export function useProvisionStream(opts: ProvisionStreamOpts): ProvisionStreamState & { stop: () => void }
```

内部实现：封装 `EventSource`，监听 `phase` / `log` / `delivered` / `device-joined` / `done` / `error`
事件；组件 `onUnmounted` 时 `eventSource.close()`。

---

## 7. Monaco Editor 集成细节

- 懒加载：`import('monaco-editor/esm/vs/editor/editor.api')` 动态导入
- 配合 `vite-plugin-monaco-editor` 启用 worker 分包
- HuJSON 通过 JSON 语言 + 容忍注释的 linter（自定义 validator）
- 示例包装：
```ts
monaco.editor.create(el, {
  value: acl.content,
  language: 'jsonc',            // 允许注释
  theme: 'vs-dark',
  minimap: { enabled: false },
  automaticLayout: true,
})
```

---

## 8. ConceptHintCard 通用概念扫盲

每个页面顶部统一放一个折叠卡片：

```vue
<ConceptHintCard
  title="关于 Auth Key"
  :storage-key="'ts-hint-authkey'"
  :i18n-path="'tailscale.concepts.authKey'"
/>
```

- 按 `storage-key` 独立记忆折叠/永久隐藏状态
- 文案来自 i18n `tailscale.concepts.*`，与 `docs/tailscale/concepts.md` 对齐
- 用户点"不再显示"后写 localStorage

---

## 9. 移动端适配

- 所有页面在 `<= 768px` 下进入"表格转卡片列表"模式（沿用 Naive UI `NDataTable` 的 `scrollX` 逻辑）
- `ProvisionScriptModal` 的 QR 码尺寸适配到屏宽 60%
- ACL 编辑器在移动端仅展示只读 + 提示"请在桌面端编辑"

---

## 10. 附录 A：i18n 键值清单

```ts
tailscale: {
  concepts: {
    tailnet:     { title: 'Tailnet 是什么?', body: '...' },
    device:      { title: 'Node / Device',   body: '...' },
    authKey:     { title: 'Auth Key',        body: '...' },
    acl:         { title: 'ACL 规则',        body: '...' },
    magicDns:    { title: 'MagicDNS',        body: '...' },
    tags:        { title: 'Tags',            body: '...' },
    routes:      { title: 'Subnet Routes',   body: '...' },
    exitNode:    { title: 'Exit Node',       body: '...' },
    tailscaleSsh:{ title: 'Tailscale SSH',   body: '...' },
  },
  overview: {
    title: '网络概览',
    deviceTotal: '设备总数',
    deviceOnline: '在线',
    deviceOffline: '离线',
    devicePending: '待批准',
    recentJoined: '最近 7 天加入',
    authKeyExpiringSoon: '即将过期 Auth Key',
  },
  devices: {
    title: '设备管理',
    columns: { hostname: '主机名', ip: 'TS IP', os: '系统', tags: '标签', status: '状态', lastSeen: '最后在线', linkedHost: '关联主机', actions: '操作' },
    actions: { detail: '详情', rename: '重命名', editTags: '管理 Tags', authorize: '批准', expireKey: '强制下线', remove: '从 Tailnet 移除', link: '关联主机' },
    confirm: {
      remove: '确定要将此设备从 Tailnet 中移除吗？它将立即失去网络访问。',
      expireKey: '确定要使此设备的 Auth Key 过期吗？设备将在下次心跳时被踢出。',
    },
  },
  authKeys: {
    title: '接入密钥',
    new: '新建 Auth Key',
    reveal: {
      title: '一次性查看',
      hint: '这是你**最后一次**看到此密钥。请立即复制保存。',
      copy: '复制',
      close: '已保存',
    },
    attributes: {
      reusable: '可复用',
      ephemeral: '临时设备',
      preauthorized: '预授权',
      expirySeconds: '有效期',
    },
  },
  acl: {
    title: '访问规则',
    validate: '校验语法',
    preview: '模拟访问',
    save: '保存',
    snapshots: '历史版本',
    rollback: '回滚',
    confirmSave: '保存前请确认：错误的 ACL 可能使你失去对 Tailnet 的访问权。',
  },
  dns: {
    title: 'DNS 配置',
    magic: 'MagicDNS',
    nameservers: '全局 DNS',
    searchPaths: '搜索域',
  },
  settings: {
    title: '设置',
    steps: { tailnet: '填写 Tailnet', apiKey: '填写 API Key', verify: '验证' },
    howToGetTailnet: '如何查询我的 Tailnet？',
    howToGetApiKey: '如何生成 API Key？',
  },
  provision: {
    methodSsh: 'SSH 自动接入',
    methodPublic: 'curl 一键接入',
    methodDownload: '下载脚本接入',
    tags: '标签',
    sudoStrategy: 'sudo 策略',
    sudoRoot: 'root 用户',
    sudoNopasswd: '已配置 NOPASSWD sudo',
    sudoPassword: '输入 sudo 密码（不落盘）',
    generateScript: '生成脚本',
    copyCommand: '复制命令',
    downloadScript: '下载脚本',
    qrCode: '扫描二维码查看命令',
    waitingForDevice: '等待目标机加入...',
    deviceJoined: '设备已加入，自动创建主机记录',
    expiresIn: '有效期',
  },
}
```

---

## 11. 典型截图（占位说明）

| 页面 | 建议截图重点 |
|------|-----|
| Settings | 三步引导 + 已配置卡片 |
| Overview | 4 张数字卡 + 健康清单 |
| Devices  | 列表 + 操作菜单 |
| DeviceDetail | 复制 SSH 命令按钮 |
| AuthKeys | 新建表单 + 明文展示模态 |
| Acl      | Monaco + 侧栏按钮 + 历史版本 |
| Dns      | 三张卡片 |
| Provision/ScriptModal | 方式 B：curl 命令 + QR 码 + 倒计时；方式 C：下载按钮 + 文件名 |
| Provision/SshDrawer | SSE 实时日志流 |
| HostFormDrawer | 新增的"TailScale 集成"折叠区 |

截图放到 `docs/images/tailscale/` 下，Phase 7 补齐。
