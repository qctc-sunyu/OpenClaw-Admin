<template>
  <div class="ops-console">
    <div class="ops-console-toolbar">
      <n-space align="center" justify="space-between">
        <n-space align="center">
          <n-tag v-if="done" type="success" size="small" :bordered="false">完成</n-tag>
          <n-tag v-else-if="failed" type="error" size="small" :bordered="false">失败: {{ failed.errorCode }}</n-tag>
          <n-tag v-else-if="hasEvents" type="info" size="small" :bordered="false">运行中...</n-tag>
        </n-space>
        <n-space>
          <n-button size="tiny" ghost @click="autoScroll = !autoScroll">
            {{ autoScroll ? '暂停滚动' : '恢复滚动' }}
          </n-button>
          <n-button size="tiny" ghost @click="scrollToBottom">跳到底部</n-button>
        </n-space>
      </n-space>
    </div>
    <div ref="containerRef" class="ops-console-body">
      <div
        v-for="(evt, i) in displayEvents"
        :key="i"
        :class="['log-line', `log-${evt.stream || evt.type}`]"
      >
        <span class="log-content" v-html="convertAnsi(getLineText(evt))" />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick } from 'vue'
import { NSpace, NTag, NButton } from 'naive-ui'
import AnsiToHtml from 'ansi-to-html'
import type { StreamEvent } from '@/composables/useDeploymentStream'

const props = defineProps<{
  /** 来自 useDeploymentStream 或 useOpsStream 的事件列表 */
  events: StreamEvent[]
  /** 操作是否已完成 */
  done?: boolean
  /** 操作失败信息，null 表示未失败 */
  failed?: { errorCode: string; errorMessage?: string } | null
}>()

const containerRef = ref<HTMLDivElement | null>(null)
/** 是否自动滚动到底部 */
const autoScroll = ref(true)

/** ANSI 转 HTML 转换器，前景/背景色与控制台主题一致 */
const ansiConverter = new AnsiToHtml({ fg: '#d4d4d4', bg: '#1e1e1e', escapeXML: true })

/** 仅展示日志行和阶段开始事件 */
const displayEvents = computed(() =>
  props.events.filter(e => e.type === 'log' || e.type === 'stage.start')
)

const hasEvents = computed(() => props.events.length > 0)

/** 从事件对象提取显示文本 */
function getLineText(evt: StreamEvent): string {
  if (evt.type === 'stage.start') return `\n▶ Stage: ${evt.stage}\n`
  return evt.line || evt.content || ''
}

/** 将文本中的 ANSI 转义序列渲染为带颜色的 HTML */
function convertAnsi(text: string): string {
  return ansiConverter.toHtml(text)
}

/** 滚动容器到最底部 */
function scrollToBottom() {
  if (containerRef.value) containerRef.value.scrollTop = containerRef.value.scrollHeight
}

// 事件新增时自动滚动
watch(() => props.events.length, async () => {
  if (autoScroll.value) {
    await nextTick()
    scrollToBottom()
  }
})
</script>

<style scoped>
.ops-console {
  display: flex;
  flex-direction: column;
  height: 300px;
  background: #1e1e1e;
  border-radius: 8px;
  overflow: hidden;
}
.ops-console-toolbar {
  padding: 6px 12px;
  background: #2d2d2d;
  flex-shrink: 0;
}
.ops-console-body {
  flex: 1;
  overflow-y: auto;
  padding: 8px 12px;
  font-family: 'SF Mono', 'Menlo', monospace;
  font-size: 12px;
  color: #d4d4d4;
}
.log-line {
  white-space: pre-wrap;
  word-break: break-all;
  line-height: 1.5;
}
.log-stderr {
  color: #f14c4c;
}
</style>
