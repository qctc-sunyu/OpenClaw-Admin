<template>
  <div class="openclaw-instances-page">
    <div class="page-header">
      <n-space align="center" justify="space-between">
        <n-space align="center">
          <n-h2 style="margin: 0">OpenClaw 实例</n-h2>
          <n-tag type="default" size="small">{{ total }} 个</n-tag>
        </n-space>
        <n-space>
          <n-input
            v-model:value="q"
            placeholder="搜索实例/主机"
            clearable
            style="width:200px"
            @update:value="handleSearch"
          >
            <template #prefix><n-icon :component="SearchOutline" /></template>
          </n-input>
          <n-button type="primary" @click="showDeploy = true">
            <template #icon><n-icon :component="AddOutline" /></template>
            部署实例
          </n-button>
        </n-space>
      </n-space>
    </div>

    <n-data-table
      :columns="columns"
      :data="instances"
      :loading="loading"
      :pagination="{ page: 1, pageSize: 20, itemCount: total }"
      :row-key="(row) => row.id"
      style="margin-top: 16px"
    />

    <DeployWizardDrawer v-model:show="showDeploy" @deployed="onDeployed" />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, h } from 'vue'
import { useRouter } from 'vue-router'
import {
  NSpace, NH2, NTag, NInput, NIcon, NButton, NDataTable,
  useMessage, type DataTableColumns,
} from 'naive-ui'
import { SearchOutline, AddOutline, TerminalOutline, RefreshOutline, ReloadOutline, TrashOutline } from '@vicons/ionicons5'
import { useOpenClawInstanceStore } from '@/stores/openclawInstance'
import InstanceStatusBadge from './components/InstanceStatusBadge.vue'
import ChannelTag from './components/ChannelTag.vue'
import DeployWizardDrawer from './DeployWizardDrawer.vue'
import type { OpenClawInstance } from '@/api/types/openclaw-instance'
import { NPopconfirm } from 'naive-ui'

const router = useRouter()
const store = useOpenClawInstanceStore()
const message = useMessage()

const instances = computed(() => store.instances)
const total = computed(() => store.total)
const loading = computed(() => store.loading)

const q = ref('')
const showDeploy = ref(false)
let searchTimer: ReturnType<typeof setTimeout> | null = null

/** 防抖搜索，400ms 后触发列表刷新 */
function handleSearch() {
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(() => store.loadList({ q: q.value }), 400)
}

/** 部署成功后跳转详情页并刷新列表 */
function onDeployed(instanceId: string, sseSession: string) {
  router.push(`/openclaw-instances/${instanceId}?sseSession=${sseSession}`)
  store.loadList()
}

/** 列表行快捷重启操作 */
async function quickRestart(id: string) {
  try {
    await store.runAction(id, 'restart', {})
    message.success('重启指令已发送')
  } catch (err) {
    message.error(err instanceof Error ? err.message : String(err))
  }
}

/** 列表行重试部署（仅 failed 状态可用） */
async function quickRetry(id: string) {
  try {
    const result = await store.retryDeploy(id)
    router.push(`/openclaw-instances/${id}?sseSession=${result.sseSession}`)
  } catch (err) {
    message.error(err instanceof Error ? err.message : String(err))
  }
}

/** 删除实例（带二次确认） */
async function confirmDelete(id: string) {
  try {
    await store.deleteInstance(id)
    message.success('实例已删除')
  } catch (err) {
    message.error(err instanceof Error ? err.message : String(err))
  }
}

const columns = computed<DataTableColumns<OpenClawInstance>>(() => [
  {
    title: '实例名称',
    key: 'instanceName',
    render: (row) => h('a', {
      style: 'cursor:pointer;color:var(--n-primary-color)',
      onClick: () => router.push(`/openclaw-instances/${row.id}`),
    }, row.instanceName),
  },
  {
    title: '主机',
    key: 'host',
    render: (row) => h(NSpace, { vertical: true, size: 2 }, {
      default: () => [
        h('span', { style: 'font-size:13px' }, row.host?.name || '-'),
        h('span', { style: 'font-size:11px;font-family:monospace;color:var(--n-text-color3)' }, row.host?.tailscaleIp || ''),
      ],
    }),
  },
  {
    title: '版本/通道',
    key: 'version',
    render: (row) => h(NSpace, { size: 4, align: 'center' }, {
      default: () => [
        h('span', { style: 'font-size:13px' }, row.version || '-'),
        h(ChannelTag, { channel: row.channel }),
      ],
    }),
  },
  {
    title: '绑定',
    key: 'gatewayBind',
    render: (row) => h(NTag, { type: row.gatewayBind === 'tailnet' ? 'info' : 'default', size: 'small' }, { default: () => row.gatewayBind }),
  },
  {
    title: '状态',
    key: 'status',
    render: (row) => h(NSpace, { size: 4, align: 'center' }, {
      default: () => [
        h(InstanceStatusBadge, { status: row.status }),
        row.isDefaultGateway
          ? h(NTag, { type: 'warning', size: 'small', bordered: false }, { default: () => '★ 默认' })
          : null,
      ].filter(Boolean),
    }),
  },
  {
    title: '最后健康',
    key: 'lastHealthAt',
    render: (row) => row.lastHealthAt
      ? new Date(row.lastHealthAt).toLocaleString('zh-CN', { hour12: false })
      : '-',
  },
  {
    title: '操作',
    key: 'actions',
    width: 140,
    render: (row) => h(NSpace, { size: 'small' }, {
      default: () => [
        h(NButton, {
          size: 'small', quaternary: true, title: '详情',
          onClick: () => router.push(`/openclaw-instances/${row.id}`),
        }, { icon: () => h(NIcon, { component: TerminalOutline }) }),
        row.status === 'failed'
          ? h(NButton, {
              size: 'small', quaternary: true, title: '重试部署', type: 'warning',
              onClick: () => quickRetry(row.id),
            }, { icon: () => h(NIcon, { component: ReloadOutline }) })
          : row.status === 'uninstalled'
            ? h(NButton, {
                size: 'small', quaternary: true, title: '重新安装', type: 'primary',
                onClick: () => quickRetry(row.id),
              }, { icon: () => h(NIcon, { component: ReloadOutline }) })
            : h(NButton, {
              size: 'small', quaternary: true, title: '重启',
              onClick: () => quickRestart(row.id),
            }, { icon: () => h(NIcon, { component: RefreshOutline }) }),
        row.status === 'failed'
          ? h(NPopconfirm, {
              onPositiveClick: () => confirmDelete(row.id),
            }, {
              trigger: () => h(NButton, {
                size: 'small', quaternary: true, title: '删除', type: 'error',
              }, { icon: () => h(NIcon, { component: TrashOutline }) }),
              default: () => `确认删除实例「${row.instanceName}」？此操作不可恢复。`,
            })
          : null,
      ].filter(Boolean),
    }),
  },
])

onMounted(async () => {
  await store.loadList()
  store.subscribeGlobalEvents()
})

onUnmounted(() => {
  store.unsubscribeGlobalEvents()
})
</script>

<style scoped>
.openclaw-instances-page {
  padding: 20px;
}
.page-header {
  margin-bottom: 4px;
}
</style>
