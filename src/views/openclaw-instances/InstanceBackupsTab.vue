<template>
  <div class="instance-backups">
    <n-space justify="end" style="margin-bottom: 12px">
      <n-button type="primary" size="small" :loading="creating" @click="doBackup">立即备份</n-button>
    </n-space>
    <n-data-table
      :columns="columns"
      :data="backups"
      :loading="loading"
      size="small"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted, h } from 'vue'
import { NDataTable, NSpace, NButton, NPopconfirm, useMessage, type DataTableColumns } from 'naive-ui'
import { useOpenClawInstanceStore } from '@/stores/openclawInstance'
import { openclawInstancesApi } from '@/api/openclaw-instances'
import type { OcBackup } from '@/api/types/openclaw-instance'

const props = defineProps<{ instanceId: string }>()
const store = useOpenClawInstanceStore()
const message = useMessage()

const backups = ref<OcBackup[]>([])
const loading = ref(false)
const creating = ref(false)

/** 加载备份列表 */
async function load() {
  loading.value = true
  try {
    backups.value = await store.loadBackups(props.instanceId)
  } finally {
    loading.value = false
  }
}

/** 触发立即备份操作 */
async function doBackup() {
  creating.value = true
  try {
    await store.runAction(props.instanceId, 'backup', { includeWorkspace: true, download: true })
    message.success('备份完成')
    await load()
  } catch (err) {
    message.error(err instanceof Error ? err.message : String(err))
  } finally {
    creating.value = false
  }
}

/** 将字节数格式化为人类可读的文件大小 */
function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${(bytes / 1024).toFixed(0)} KB`
}

/** 删除指定备份 */
async function deleteBackup(id: string) {
  try {
    await openclawInstancesApi.deleteBackup(props.instanceId, id)
    await load()
  } catch (err) {
    message.error(err instanceof Error ? err.message : String(err))
  }
}

const columns: DataTableColumns<OcBackup> = [
  { title: '文件名', key: 'filename' },
  {
    title: '大小',
    key: 'sizeBytes',
    render: (row) => formatBytes(row.sizeBytes),
  },
  {
    title: 'SHA256',
    key: 'checksumSha256',
    render: (row) => h('span', { style: 'font-family:monospace;font-size:11px' }, row.checksumSha256.slice(0, 16) + '...'),
  },
  {
    title: '创建时间',
    key: 'createdAt',
    render: (row) => new Date(row.createdAt).toLocaleString('zh-CN', { hour12: false }),
  },
  {
    title: '操作',
    key: 'actions',
    render: (row) =>
      h(NSpace, { size: 'small' }, {
        default: () => [
          h(
            NButton,
            {
              size: 'small',
              tag: 'a',
              href: `/api/openclaw-instances/${props.instanceId}/backups/${row.id}/download`,
              target: '_blank',
            },
            { default: () => '下载' }
          ),
          h(
            NPopconfirm,
            { onPositiveClick: () => deleteBackup(row.id) },
            {
              trigger: () => h(NButton, { size: 'small', type: 'error' }, { default: () => '删除' }),
              default: () => '确定删除此备份？',
            }
          ),
        ],
      }),
  },
]

onMounted(load)
</script>
