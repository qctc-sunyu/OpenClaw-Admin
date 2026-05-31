<script setup lang="ts">
import { ref, watch } from 'vue'
import {
  NModal, NCard, NForm, NFormItem, NInput, NDynamicTags, NSelect,
  NButton, NSpace, NText, NAlert, NCode, useMessage,
} from 'naive-ui'
import { useAuthStore } from '@/stores/auth'
import ProvisionWaitingCard from './ProvisionWaitingCard.vue'

const props = defineProps<{
  show: boolean
  deliveryMethod: 'script-public' | 'script-download'
}>()
const emit = defineEmits<{ 'update:show': [v: boolean] }>()

const message = useMessage()
const authStore = useAuthStore()

const loading = ref(false)
const generated = ref(false)
const form = ref({ hostnameHint: '', tags: [] as string[], osHint: 'auto', expiresIn: 600 })
const result = ref<{
  token: string
  installCommand: string | null
  downloadUrl: string | null
  downloadFilename?: string
  scriptPreview: string
  expiresAt: string
  streamUrl: string
} | null>(null)

const expiryOptions = [
  { label: '5 分钟', value: 300 },
  { label: '10 分钟（推荐）', value: 600 },
  { label: '30 分钟', value: 1800 },
]

const osOptions = [
  { label: '自动检测', value: 'auto' },
  { label: 'Linux', value: 'linux' },
  { label: 'macOS', value: 'darwin' },
]

watch(() => props.show, (v) => {
  if (!v) {
    generated.value = false
    result.value = null
    form.value = { hostnameHint: '', tags: [], osHint: 'auto', expiresIn: 600 }
  }
})

function getHeaders() {
  const token = authStore.getToken()
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  }
}

async function handleGenerate() {
  if (!form.value.hostnameHint.trim()) {
    message.warning('请填写目标主机名')
    return
  }
  loading.value = true
  try {
    const res = await fetch('/api/tailscale/provision/script', {
      method: 'POST',
      headers: getHeaders(),
      body: JSON.stringify({
        hostnameHint: form.value.hostnameHint.trim(),
        tags: form.value.tags,
        osHint: form.value.osHint,
        deliveryMethod: props.deliveryMethod,
        expiresIn: form.value.expiresIn,
      }),
    })
    const json = await res.json()
    if (!json.success) throw new Error(json.error || '生成失败')
    result.value = json.data
    generated.value = true
  } catch (err: unknown) {
    message.error((err as Error).message)
  } finally {
    loading.value = false
  }
}

async function copyCommand() {
  if (!result.value?.installCommand) return
  try {
    await navigator.clipboard.writeText(result.value.installCommand)
    message.success('命令已复制')
  } catch {
    message.error('复制失败')
  }
}

function handleDownload() {
  if (!result.value?.downloadUrl) return
  window.open(result.value.downloadUrl, '_blank')
}

function handleJoined(data: { deviceId?: string; tailscaleIp?: string }) {
  message.success(`设备已加入！Tailscale IP：${data.tailscaleIp || '-'}`)
  emit('update:show', false)
}
</script>

<template>
  <NModal :show="show" @update:show="emit('update:show', $event)" style="width: 580px">
    <NCard
      :title="deliveryMethod === 'script-public' ? 'curl 一键接入' : '下载接入脚本'"
      :bordered="false"
    >
      <!-- 表单区 -->
      <template v-if="!generated">
        <NForm :model="form" label-placement="left" label-width="90">
          <NFormItem label="目标主机名" required>
            <NInput v-model:value="form.hostnameHint" placeholder="如：nas-basement" />
          </NFormItem>
          <NFormItem label="Tags">
            <NDynamicTags v-model:value="form.tags" />
          </NFormItem>
          <NFormItem v-if="deliveryMethod === 'script-download'" label="OS">
            <NSelect v-model:value="form.osHint" :options="osOptions" style="width: 180px" />
          </NFormItem>
          <NFormItem label="有效期">
            <NSelect v-model:value="form.expiresIn" :options="expiryOptions" style="width: 180px" />
          </NFormItem>
        </NForm>
        <NSpace justify="end" style="margin-top: 16px">
          <NButton @click="emit('update:show', false)">取消</NButton>
          <NButton type="primary" :loading="loading" @click="handleGenerate">生成</NButton>
        </NSpace>
      </template>

      <!-- 结果：方式 B -->
      <template v-else-if="result && deliveryMethod === 'script-public'">
        <NAlert type="info" style="margin-bottom: 12px">
          在目标机上以 root / sudo 身份执行以下命令：
        </NAlert>
        <NCode :code="result.installCommand || ''" style="font-size: 12px; margin-bottom: 10px" />
        <NButton type="primary" @click="copyCommand">复制命令</NButton>
        <NText depth="3" style="font-size: 12px; display: block; margin-top: 8px">
          有效期至：{{ new Date(result.expiresAt).toLocaleString('zh-CN') }}
        </NText>
        <ProvisionWaitingCard :token="result.token" :active="generated" @joined="handleJoined" />
        <NSpace justify="end" style="margin-top: 16px">
          <NButton @click="emit('update:show', false)">关闭</NButton>
        </NSpace>
      </template>

      <!-- 结果：方式 C -->
      <template v-else-if="result && deliveryMethod === 'script-download'">
        <NAlert type="info" style="margin-bottom: 12px">
          下载后传输到目标机执行：<br>
          <code>chmod +x {{ result.downloadFilename }} && sudo ./{{ result.downloadFilename }}</code>
        </NAlert>
        <NButton type="primary" style="margin-bottom: 10px" @click="handleDownload">
          下载 {{ result.downloadFilename }}
        </NButton>
        <NText depth="3" style="font-size: 12px; display: block; margin-top: 8px">
          有效期至：{{ new Date(result.expiresAt).toLocaleString('zh-CN') }}
        </NText>
        <ProvisionWaitingCard :token="result.token" :active="generated" @joined="handleJoined" />
        <NSpace justify="end" style="margin-top: 16px">
          <NButton @click="emit('update:show', false)">关闭</NButton>
        </NSpace>
      </template>
    </NCard>
  </NModal>
</template>
