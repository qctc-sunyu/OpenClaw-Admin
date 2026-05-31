<template>
  <div class="host-audit-tab">
    <n-data-table
      :columns="columns"
      :data="auditLogs"
      :loading="loading"
      :pagination="pagination"
      :row-key="(row) => row.id"
      @update:page="handlePageChange"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, h } from 'vue'
import { NDataTable, NTag, type DataTableColumns } from 'naive-ui'
import { useHostStore } from '@/stores/host'
import type { HostAuditLog } from '@/api/types'

const props = defineProps<{ hostId: string }>()

const hostStore = useHostStore()
const currentPage = ref(1)
const pageSize = ref(20)
const loading = ref(false)

const auditLogs = computed(() => hostStore.auditLogs)
const total = computed(() => hostStore.auditTotal)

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

/** 动作标签样式映射 */
const actionMap: Record<string, { label: string; type: 'default' | 'info' | 'success' | 'warning' | 'error' }> = {
  create: { label: '创建', type: 'success' },
  update: { label: '更新', type: 'info' },
  delete: { label: '删除', type: 'error' },
  test: { label: '测试连接', type: 'default' },
  'terminal.open': { label: '开启终端', type: 'warning' },
  'terminal.close': { label: '关闭终端', type: 'default' },
  sysinfo: { label: '获取系统信息', type: 'default' },
}

const columns = computed<DataTableColumns<HostAuditLog>>(() => [
  {
    title: '时间',
    key: 'createdAt',
    width: 180,
    render: (row) => new Date(row.createdAt).toLocaleString('zh-CN'),
  },
  {
    title: '动作',
    key: 'action',
    width: 120,
    render: (row) => {
      const meta = actionMap[row.action] ?? { label: row.action, type: 'default' as const }
      return h(NTag, { type: meta.type, size: 'small', bordered: false }, { default: () => meta.label })
    },
  },
  {
    title: '操作人',
    key: 'operator',
    width: 120,
    render: (row) => row.operator || '-',
  },
  {
    title: '详情',
    key: 'detail',
    render: (row) => row.detail || '-',
  },
])

function handlePageChange(page: number) {
  currentPage.value = page
  loadData()
}

async function loadData() {
  loading.value = true
  try {
    await hostStore.loadAuditLogs(props.hostId, {
      page: currentPage.value,
      pageSize: pageSize.value,
    })
  } finally {
    loading.value = false
  }
}

onMounted(() => loadData())
</script>

<style scoped>
.host-audit-tab {
  padding-top: 4px;
}
</style>
