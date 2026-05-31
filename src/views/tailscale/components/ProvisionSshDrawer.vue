<script setup lang="ts">
import { ref } from 'vue'
import {
  NDrawer, NDrawerContent, NSpace, NText, NButton, NTag, NScrollbar,
} from 'naive-ui'

type Phase = 'idle' | 'connecting' | 'installing' | 'joining' | 'done' | 'error'
interface DoneResult { deviceId?: string; tailscaleIp?: string; hostId?: string }

const emit = defineEmits<{ done: [result: DoneResult] }>()

const show = ref(false)
const phase = ref<Phase>('idle')
const logs = ref<string[]>([])
const result = ref<DoneResult | null>(null)
const error = ref<string | null>(null)

let es: EventSource | null = null

/** 由父组件调用，传入 sessionId 后打开抽屉并订阅 SSE */
function open(sessionId: string) {
  show.value = true
  phase.value = 'connecting'
  logs.value = []
  result.value = null
  error.value = null

  es?.close()
  es = new EventSource(`/api/tailscale/provision/stream?session=${sessionId}`)

  es.addEventListener('phase', (e) => {
    try { phase.value = JSON.parse((e as MessageEvent).data).phase } catch { /* ignore */ }
  })
  es.addEventListener('log', (e) => {
    try {
      const d = JSON.parse((e as MessageEvent).data)
      if (d.line) logs.value = [...logs.value, d.line.trimEnd()]
    } catch { /* ignore */ }
  })
  es.addEventListener('done', (e) => {
    try {
      result.value = JSON.parse((e as MessageEvent).data)
      phase.value = 'done'
      emit('done', result.value!)
    } catch { /* ignore */ }
    es?.close()
  })
  es.addEventListener('error', (e) => {
    try { error.value = JSON.parse((e as MessageEvent).data).message } catch { error.value = '安装失败' }
    phase.value = 'error'
    es?.close()
  })
  es.onerror = () => {
    if (phase.value !== 'done') { error.value = '连接断开'; phase.value = 'error' }
    es?.close()
  }
}

function close() {
  es?.close()
  show.value = false
}

defineExpose({ open })

const phaseLabel: Record<Phase, string> = {
  idle: '等待中', connecting: '连接中', installing: '安装中',
  joining: '加入 Tailnet', done: '完成', error: '失败',
}
const phaseType: Record<Phase, 'default' | 'info' | 'success' | 'error'> = {
  idle: 'default', connecting: 'info', installing: 'info',
  joining: 'info', done: 'success', error: 'error',
}
</script>

<template>
  <NDrawer v-model:show="show" width="540" :mask-closable="false">
    <NDrawerContent title="TailScale SSH 安装进度" closable @close="close">
      <NSpace align="center" style="margin-bottom: 12px">
        <NText>阶段：</NText>
        <NTag :type="phaseType[phase]" size="small">{{ phaseLabel[phase] }}</NTag>
      </NSpace>

      <NScrollbar style="height: 400px">
        <div
          style="background:#1a1a1a;border-radius:4px;padding:12px;min-height:400px"
        >
          <div
            v-for="(line, i) in logs"
            :key="i"
            style="font-family:monospace;font-size:12px;color:#d4d4d4;line-height:1.7;white-space:pre-wrap"
          >{{ line }}</div>
          <div v-if="!logs.length" style="color:#555;font-family:monospace;font-size:12px">
            等待日志输出...
          </div>
        </div>
      </NScrollbar>

      <div v-if="phase === 'done' && result" style="margin-top:14px">
        <NText type="success">✓ 安装成功</NText>
        <div v-if="result.tailscaleIp" style="font-size:13px;margin-top:6px">
          Tailscale IP：<code>{{ result.tailscaleIp }}</code>
        </div>
      </div>
      <div v-if="phase === 'error'" style="margin-top:14px">
        <NText type="error">✗ {{ error }}</NText>
      </div>

      <template #footer>
        <NSpace justify="end">
          <NButton @click="close">关闭</NButton>
        </NSpace>
      </template>
    </NDrawerContent>
  </NDrawer>
</template>
