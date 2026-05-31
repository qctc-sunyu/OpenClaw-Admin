<template>
  <div class="hosts-page">
    <div class="page-header">
      <n-space align="center" justify="space-between">
        <n-space align="center">
          <n-h2 style="margin: 0">主机管理</n-h2>
          <n-tag type="default" size="small">{{ total }} 台</n-tag>
        </n-space>
        <n-space>
          <n-input
            v-model:value="searchText"
            placeholder="搜索主机名/IP"
            clearable
            style="width: 220px"
            @update:value="handleSearch"
          >
            <template #prefix><n-icon :component="SearchOutline" /></template>
          </n-input>
          <n-button type="primary" @click="openCreate">
            <template #icon><n-icon :component="AddOutline" /></template>
            新增主机
          </n-button>
          <n-dropdown
            trigger="click"
            :options="provisionMenuOptions"
            @select="handleProvisionSelect"
          >
            <n-button>
              <template #icon><n-icon :component="CloudUploadOutline" /></template>
              脚本接入
            </n-button>
          </n-dropdown>
        </n-space>
      </n-space>
    </div>

    <n-data-table
      :columns="columns"
      :data="hosts"
      :loading="loading"
      :pagination="pagination"
      :row-key="(row) => row.id"
      style="margin-top: 16px"
      @update:page="handlePageChange"
    />

    <HostFormDrawer
      v-model:show="showForm"
      :host-id="editingId"
      @saved="onSaved"
    />

    <ProvisionScriptModal
      v-model:show="showProvision"
      :delivery-method="provisionMethod"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, h } from 'vue'
import { useRouter } from 'vue-router'
import {
  NSpace, NH2, NTag, NInput, NIcon, NButton, NDataTable,
  NPopconfirm, NDropdown, useMessage, type DataTableColumns,
} from 'naive-ui'
import {
  AddOutline, SearchOutline, TrashOutline, PencilOutline,
  WifiOutline, TerminalOutline, CloudUploadOutline,
} from '@vicons/ionicons5'
import { useHostStore } from '@/stores/host'
import HostStatusBadge from './components/HostStatusBadge.vue'
import HostAuthTypeTag from './components/HostAuthTypeTag.vue'
import HostFormDrawer from './HostFormDrawer.vue'
import ProvisionScriptModal from '@/views/tailscale/components/ProvisionScriptModal.vue'
import type { HostRecord } from '@/api/types'

const router = useRouter()
const hostStore = useHostStore()
const message = useMessage()

const hosts = computed(() => hostStore.hosts)
const total = computed(() => hostStore.total)
const loading = computed(() => hostStore.loading)

const searchText = ref('')
const showForm = ref(false)
const editingId = ref<string | undefined>()
const testingIds = ref<Set<string>>(new Set())

// Provision 接入模态框状态
const showProvision = ref(false)
const provisionMethod = ref<'script-public' | 'script-download'>('script-public')

const provisionMenuOptions = [
  { label: 'curl 一键接入（方式 B）', key: 'script-public' },
  { label: '下载接入脚本（方式 C）', key: 'script-download' },
]

function handleProvisionSelect(key: string) {
  provisionMethod.value = key as 'script-public' | 'script-download'
  showProvision.value = true
}

const currentPage = ref(1)
const pageSize = ref(20)

const pagination = computed(() => ({
  page: currentPage.value,
  pageSize: pageSize.value,
  itemCount: total.value,
  showSizePicker: true,
  pageSizes: [10, 20, 50],
  onUpdatePageSize: (size: number) => {
    pageSize.value = size
    currentPage.value = 1
    loadData()
  },
}))

const columns = computed<DataTableColumns<HostRecord>>(() => [
  {
    title: '主机名称',
    key: 'name',
    render: (row) =>
      h('a', {
        style: 'cursor: pointer; color: var(--n-primary-color)',
        onClick: () => router.push(`/hosts/${row.id}`),
      }, row.name),
  },
  { title: 'IP 地址', key: 'ip' },
  { title: '端口', key: 'sshPort', width: 80 },
  {
    title: '状态',
    key: 'status',
    width: 90,
    render: (row) => h(HostStatusBadge, { status: row.status }),
  },
  {
    title: '认证',
    key: 'authType',
    width: 100,
    render: (row) => h(HostAuthTypeTag, { authType: row.authType }),
  },
  { title: '操作系统', key: 'osType', render: (row) => row.osType || '-' },
  { title: '云服务商', key: 'cloudProvider', render: (row) => row.cloudProvider || '-' },
  {
    title: 'TailScale',
    key: 'tailscale',
    width: 180,
    render: (row) => {
      if (!row.tailscaleDeviceId) {
        return h('span', { style: 'color: var(--n-text-color3); font-size: 13px' }, '未接入')
      }
      const statusTag = h(NTag, {
        size: 'small',
        round: true,
        type: row.tailscaleOnline ? 'success' : 'default',
      }, { default: () => row.tailscaleOnline ? '在线' : '离线' })
      const ipSpan = h('span', { style: 'font-size: 12px; font-family: monospace' }, row.tailscaleIp || '-')
      const topRow = h(NSpace, { size: 4, align: 'center', wrap: false }, {
        default: () => [statusTag, ipSpan],
      })
      if (row.connectMode !== 'tailscale_ssh') return topRow
      return h('div', [
        topRow,
        h('span', {
          style: 'font-size: 11px; color: var(--n-primary-color); display: block; margin-top: 2px',
        }, 'TailScale SSH'),
      ])
    },
  },
  {
    title: '操作',
    key: 'actions',
    width: 200,
    render: (row) =>
      h(NSpace, { size: 'small' }, {
        default: () => [
          h(NButton, {
            size: 'small',
            quaternary: true,
            title: '终端',
            onClick: () => router.push(`/hosts/${row.id}?tab=terminal`),
          }, { icon: () => h(NIcon, { component: TerminalOutline }) }),
          h(NButton, {
            size: 'small',
            quaternary: true,
            loading: testingIds.value.has(row.id),
            title: '测试连接',
            onClick: () => handleTest(row.id),
          }, { icon: () => h(NIcon, { component: WifiOutline }) }),
          h(NButton, {
            size: 'small',
            quaternary: true,
            title: '编辑',
            onClick: () => openEdit(row.id),
          }, { icon: () => h(NIcon, { component: PencilOutline }) }),
          h(NPopconfirm, { onPositiveClick: () => handleDelete(row.id) }, {
            trigger: () =>
              h(NButton, {
                size: 'small', quaternary: true, type: 'error', title: '删除',
              }, { icon: () => h(NIcon, { component: TrashOutline }) }),
            default: () => `确定删除主机「${row.name}」？`,
          }),
        ],
      }),
  },
])

let searchTimer: ReturnType<typeof setTimeout> | null = null

function handleSearch() {
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(() => {
    currentPage.value = 1
    loadData()
  }, 400)
}

function handlePageChange(page: number) {
  currentPage.value = page
  loadData()
}

function loadData() {
  hostStore.loadHosts({
    search: searchText.value,
    page: currentPage.value,
    pageSize: pageSize.value,
  })
}

function openCreate() {
  editingId.value = undefined
  showForm.value = true
}

function openEdit(id: string) {
  editingId.value = id
  showForm.value = true
}

function onSaved() {
  loadData()
}

async function handleTest(id: string) {
  testingIds.value = new Set([...testingIds.value, id])
  try {
    const result = await hostStore.testConnection(id)
    if (result.success) {
      message.success(`连接成功，延迟 ${result.latency}ms`)
    } else {
      message.error(`连接失败：${result.error}`)
    }
  } catch (err) {
    message.error(err instanceof Error ? err.message : String(err))
  } finally {
    const next = new Set(testingIds.value)
    next.delete(id)
    testingIds.value = next
  }
}

async function handleDelete(id: string) {
  try {
    await hostStore.removeHost(id)
    message.success('主机已删除')
  } catch (err) {
    message.error(err instanceof Error ? err.message : String(err))
  }
}

onMounted(() => loadData())
</script>

<style scoped>
.hosts-page {
  padding: 20px;
}
.page-header {
  margin-bottom: 4px;
}
</style>
