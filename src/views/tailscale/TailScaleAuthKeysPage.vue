<script setup lang="ts">
import { ref, h, onMounted } from 'vue'
import {
  NCard, NButton, NSpace, NTag, NDataTable, NPopconfirm,
  NText, NSpin, useMessage,
} from 'naive-ui'
import type { DataTableColumns } from 'naive-ui'
import { listAuthKeys, deleteAuthKey, revealAuthKey } from '@/api/tailscale'
import type { TailscaleAuthKey } from '@/api/types/tailscale'
import ConceptHintCard from './components/ConceptHintCard.vue'
import AuthKeyFormDrawer from './components/AuthKeyFormDrawer.vue'
import AuthKeyRevealModal from './components/AuthKeyRevealModal.vue'

const message = useMessage()

const keys = ref<TailscaleAuthKey[]>([])
const loading = ref(false)
const showCreateDrawer = ref(false)
const revealData = ref<{ id: string; rawKey: string } | null>(null)

async function loadKeys() {
  loading.value = true
  try {
    const result = await listAuthKeys(false)
    keys.value = result.items
  } catch (err: unknown) {
    message.error((err as Error).message)
  } finally {
    loading.value = false
  }
}

onMounted(loadKeys)

async function handleReveal(row: TailscaleAuthKey) {
  try {
    const res = await revealAuthKey(row.id)
    revealData.value = { id: row.id, rawKey: res.rawKey }
    await loadKeys()
  } catch (err: unknown) {
    message.error((err as Error).message)
  }
}

async function handleDelete(id: string) {
  try {
    await deleteAuthKey(id)
    message.success('已撤销')
    await loadKeys()
  } catch (err: unknown) {
    message.error((err as Error).message)
  }
}

function handleCreated(data: { id: string; rawKey: string }) {
  revealData.value = data
  loadKeys()
}

function formatExpiry(expiresAt: string | null) {
  if (!expiresAt) return '永不过期'
  const d = new Date(expiresAt)
  const diff = d.getTime() - Date.now()
  if (diff < 0) return '已过期'
  const days = Math.floor(diff / 86400000)
  if (days > 0) return `${days} 天后`
  const hours = Math.floor(diff / 3600000)
  return `${hours} 小时后`
}

const columns: DataTableColumns<TailscaleAuthKey> = [
  {
    title: '描述',
    key: 'description',
    render: (row) => row.description || h(NText, { depth: 3 }, { default: () => '无描述' }),
  },
  {
    title: '属性',
    key: 'attrs',
    width: 200,
    render: (row) => {
      const badges: ReturnType<typeof h>[] = []
      if (row.reusable) badges.push(h(NTag, { size: 'small', type: 'info', style: 'margin-right:4px' }, { default: () => '可复用' }))
      if (row.ephemeral) badges.push(h(NTag, { size: 'small', type: 'warning', style: 'margin-right:4px' }, { default: () => '临时设备' }))
      if (row.preauthorized) badges.push(h(NTag, { size: 'small', type: 'success', style: 'margin-right:4px' }, { default: () => '预授权' }))
      return badges.length ? badges : h(NText, { depth: 3 }, { default: () => '-' })
    },
  },
  {
    title: 'Tags',
    key: 'tags',
    render: (row) => row.tags.length
      ? row.tags.map(t => h(NTag, { size: 'small', style: 'margin-right:4px' }, { default: () => t }))
      : h(NText, { depth: 3 }, { default: () => '-' }),
  },
  {
    title: '有效期',
    key: 'expiresAt',
    render: (row) => formatExpiry(row.expiresAt),
  },
  {
    title: '状态',
    key: 'status',
    width: 90,
    render: (row) => {
      if (row.revokedAt) return h(NTag, { size: 'small', type: 'error' }, { default: () => '已撤销' })
      if (row.expiresAt && new Date(row.expiresAt) < new Date()) return h(NTag, { size: 'small', type: 'warning' }, { default: () => '已过期' })
      return h(NTag, { size: 'small', type: 'success' }, { default: () => '有效' })
    },
  },
  {
    title: '操作',
    key: 'actions',
    width: 140,
    render: (row) => h(NSpace, { size: 'small' }, {
      default: () => [
        row.revealable
          ? h(NText, {
              type: 'primary',
              style: 'cursor:pointer;font-size:13px',
              onClick: () => handleReveal(row),
            }, { default: () => '查看明文' })
          : null,
        h(NPopconfirm, { onPositiveClick: () => handleDelete(row.id) }, {
          trigger: () => h(NText, { type: 'error', style: 'cursor:pointer;font-size:13px' }, { default: () => '撤销' }),
          default: () => '确定要撤销此 Auth Key 吗？撤销后无法恢复。',
        }),
      ],
    }),
  },
]
</script>

<template>
  <div style="padding: 24px">
    <ConceptHintCard title="关于 Auth Key" storage-key="authkey">
      Auth Key 用于将新设备加入你的 Tailnet，无需手动批准。
      创建后明文<strong>只显示一次</strong>，请立即复制保存。过期或不再使用时请及时撤销。
    </ConceptHintCard>

    <NSpace style="margin-bottom: 16px" align="center">
      <NButton type="primary" @click="showCreateDrawer = true">新建 Auth Key</NButton>
      <NButton @click="loadKeys">刷新</NButton>
    </NSpace>

    <NSpin :show="loading">
      <NCard>
        <NDataTable
          :columns="columns"
          :data="keys"
          :loading="loading"
          :bordered="false"
          :single-line="false"
          size="small"
        />
      </NCard>
    </NSpin>

    <AuthKeyFormDrawer v-model:show="showCreateDrawer" @created="handleCreated" />
    <AuthKeyRevealModal v-model:show="revealData" />
  </div>
</template>
