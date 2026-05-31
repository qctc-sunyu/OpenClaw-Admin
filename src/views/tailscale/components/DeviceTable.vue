<script setup lang="ts">
import { h } from 'vue'
import { NDataTable, NTag, NButton, NSpace, NText, useMessage } from 'naive-ui'
import type { DataTableColumns } from 'naive-ui'
import { useRouter } from 'vue-router'
import type { TailscaleDevice } from '@/api/types/tailscale'
import DeviceStatusTag from './DeviceStatusTag.vue'

const props = defineProps<{
  devices: TailscaleDevice[]
  loading?: boolean
  compact?: boolean
}>()

const router = useRouter()
const message = useMessage()

async function copyId(id: string) {
  try {
    await navigator.clipboard.writeText(id)
    message.success('Device ID 已复制')
  } catch {
    message.error('复制失败')
  }
}

const columns: DataTableColumns<TailscaleDevice> = [
  {
    title: '主机名',
    key: 'hostname',
    ellipsis: { tooltip: true },
    render: (row) =>
      h(
        NButton,
        {
          text: true,
          type: 'primary',
          onClick: () => router.push({ name: 'TailScaleDeviceDetail', params: { id: row.id } }),
        },
        { default: () => row.hostname }
      ),
  },
  {
    title: 'Device ID',
    key: 'id',
    width: 140,
    render: (row) =>
      h(NSpace, { size: 4, align: 'center', wrap: false }, {
        default: () => [
          h(NText, { code: true, style: 'font-size:11px' }, { default: () => row.id.slice(0, 9) + '…' }),
          h(NButton, {
            size: 'tiny',
            text: true,
            title: `复制完整 Device ID：${row.id}`,
            onClick: () => copyId(row.id),
          }, { default: () => '复制' }),
        ],
      }),
  },
  {
    title: 'TS IP',
    key: 'addresses',
    width: 140,
    render: (row) => h(NText, { code: true }, { default: () => row.addresses[0] || '-' }),
  },
  {
    title: '系统',
    key: 'os',
    width: 80,
  },
  {
    title: '标签',
    key: 'tags',
    render: (row) =>
      h(
        NSpace,
        { size: 4 },
        {
          default: () =>
            row.tags.map((tag) =>
              h(NTag, { size: 'small', type: 'info', key: tag }, { default: () => tag })
            ),
        }
      ),
  },
  {
    title: '状态',
    key: 'online',
    width: 90,
    render: (row) =>
      h(DeviceStatusTag, { online: row.online, authorized: row.authorized }),
  },
  {
    title: '最后在线',
    key: 'lastSeen',
    width: 130,
    render: (row) => {
      if (!row.lastSeen) return '-'
      return new Date(row.lastSeen).toLocaleString('zh-CN', {
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      })
    },
  },
]

const compactColumns = columns.filter((c) =>
  'key' in c && ['hostname', 'addresses', 'online'].includes(c.key as string)
)
</script>

<template>
  <NDataTable
    :columns="compact ? compactColumns : columns"
    :data="devices"
    :loading="loading"
    :pagination="compact ? false : { pageSize: 20 }"
    :row-key="(row: TailscaleDevice) => row.id"
    size="small"
    striped
  />
</template>
