<script setup lang="ts">
import { ref, watch, onUnmounted } from 'vue'
import { NCard, NText, NTag, NSpin } from 'naive-ui'

const props = defineProps<{ token: string; active: boolean }>()
const emit = defineEmits<{
  joined: [result: { deviceId?: string; tailscaleIp?: string; hostId?: string }]
}>()

type WaitState = 'waiting' | 'delivered' | 'joined' | 'error' | 'expired'
const state = ref<WaitState>('waiting')
const tailscaleIp = ref<string | null>(null)

let es: EventSource | null = null

watch(() => props.active, (active) => {
  if (active && props.token) startWatch()
  else stopWatch()
}, { immediate: true })

onUnmounted(stopWatch)

function startWatch() {
  if (es) return
  state.value = 'waiting'
  es = new EventSource(`/api/tailscale/provision/stream?token=${props.token}`)

  es.addEventListener('delivered', () => { state.value = 'delivered' })
  es.addEventListener('device-joined', handleJoined)
  es.addEventListener('done', handleJoined)
  es.addEventListener('error', () => { state.value = 'error'; es?.close() })
  es.onerror = () => {
    if (state.value !== 'joined') state.value = 'expired'
    es?.close()
  }
}

function handleJoined(e: Event) {
  try {
    const data = JSON.parse((e as MessageEvent).data)
    tailscaleIp.value = data.tailscaleIp || null
    state.value = 'joined'
    emit('joined', data)
  } catch { /* ignore */ }
  es?.close()
}

function stopWatch() {
  es?.close()
  es = null
}

const stateLabel: Record<WaitState, string> = {
  waiting: '待执行', delivered: '脚本已下载/执行',
  joined: '已接入', error: '失败', expired: '已超时',
}
const stateType: Record<WaitState, 'default' | 'info' | 'success' | 'error' | 'warning'> = {
  waiting: 'default', delivered: 'info', joined: 'success', error: 'error', expired: 'warning',
}
</script>

<template>
  <NCard size="small" style="margin-top: 16px; border: 1px dashed #555">
    <div style="display: flex; align-items: center; gap: 12px">
      <NSpin v-if="state === 'waiting' || state === 'delivered'" size="small" />
      <div>
        <NText v-if="state === 'waiting'" depth="2">等待目标机执行脚本并加入 Tailnet...</NText>
        <NText v-else-if="state === 'delivered'" type="info">脚本已被请求，等待设备加入...</NText>
        <NText v-else-if="state === 'joined'" type="success">
          ✓ 设备已加入！{{ tailscaleIp ? ` IP: ${tailscaleIp}` : '' }}
        </NText>
        <NText v-else-if="state === 'error'" type="error">接入流程出错</NText>
        <NText v-else-if="state === 'expired'" depth="3">会话已超时</NText>
        <NTag :type="stateType[state]" size="small" style="margin-left: 8px">{{ stateLabel[state] }}</NTag>
      </div>
    </div>
  </NCard>
</template>
