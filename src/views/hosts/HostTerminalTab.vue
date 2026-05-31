<template>
  <div class="host-terminal-tab">
    <!-- 工具栏 -->
    <div class="terminal-toolbar">
      <n-space align="center" justify="space-between">
        <n-space align="center">
          <n-tag :type="connected ? 'success' : 'default'" :bordered="false" round size="small">
            {{ connected ? '已连接' : '未连接' }}
          </n-tag>
          <n-tag :type="connectModeType" size="small" :bordered="false">
            {{ connectModeLabel }}
          </n-tag>
          <n-text v-if="error" type="error" style="font-size: 13px">{{ error }}</n-text>
        </n-space>
        <n-space>
          <n-button size="small" @click="handleClear">清屏</n-button>
          <n-button
            :type="connected ? 'error' : 'primary'"
            size="small"
            :loading="connecting"
            @click="toggleConnection"
          >
            <template #icon>
              <n-icon :component="connected ? StopOutline : PlayOutline" />
            </template>
            {{ connected ? '断开' : '连接' }}
          </n-button>
        </n-space>
      </n-space>
    </div>

    <!-- xterm 容器 -->
    <div ref="terminalRef" class="terminal-body" />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, shallowRef, onMounted, onUnmounted, nextTick } from 'vue'
import { NSpace, NTag, NText, NButton, NIcon } from 'naive-ui'
import { PlayOutline, StopOutline } from '@vicons/ionicons5'
import { useHostTerminal } from '@/composables/useHostTerminal'
import { useHostStore } from '@/stores/host'

const props = defineProps<{ hostId: string }>()

const hostStore = useHostStore()
const host = computed(() => hostStore.currentHost)

/** 连接方式标签文字 */
const connectModeLabel = computed(() => {
  const rec = host.value
  if (!rec) return 'SSH'
  if (rec.connectMode === 'tailscale_ssh') {
    return rec.tailscaleIp ? `TailScale SSH · ${rec.tailscaleIp}` : 'TailScale SSH'
  }
  if (rec.preferredConnectIp === 'tailscale' && rec.tailscaleIp) {
    return `SSH · ${rec.tailscaleIp}`
  }
  return `SSH · ${rec.ip}:${rec.sshPort}`
})

/** 连接方式标签类型 */
const connectModeType = computed(() => {
  const rec = host.value
  if (!rec) return 'default' as const
  return (rec.connectMode === 'tailscale_ssh' || rec.preferredConnectIp === 'tailscale')
    ? 'info' as const
    : 'default' as const
})

const terminalRef = ref<HTMLDivElement | null>(null)
const xtermInstance = shallowRef<any>(null)
const fitAddon = shallowRef<any>(null)
const resizeObserver = shallowRef<ResizeObserver | null>(null)
const connecting = ref(false)

const { connected, error, connect, disconnect, sendInput, resize, onOutput, onClose } =
  useHostTerminal(props.hostId)

// RAF 节流变量，防止 ResizeObserver 反馈环
let raf = 0
let lastW = 0
let lastH = 0

/** 初始化 xterm 实例并挂载到 DOM */
async function initXterm() {
  if (!terminalRef.value) return

  const [{ Terminal }, { FitAddon }, { WebLinksAddon }] = await Promise.all([
    import('@xterm/xterm'),
    import('@xterm/addon-fit'),
    import('@xterm/addon-web-links'),
  ])

  xtermInstance.value?.dispose()

  xtermInstance.value = new Terminal({
    fontSize: 14,
    fontFamily: "'SF Mono', 'Menlo', 'Monaco', 'Consolas', 'Liberation Mono', monospace",
    theme: {
      background: '#1e1e1e',
      foreground: '#d4d4d4',
      cursor: '#ffffff',
      cursorAccent: '#1e1e1e',
      selectionBackground: '#264f78',
      black: '#000000',
      red: '#cd3131',
      green: '#0dbc79',
      yellow: '#e5e510',
      blue: '#2472c8',
      magenta: '#bc3fbc',
      cyan: '#11a8cd',
      white: '#e5e5e5',
      brightBlack: '#666666',
      brightRed: '#f14c4c',
      brightGreen: '#23d18b',
      brightYellow: '#f5f543',
      brightBlue: '#3b8eea',
      brightMagenta: '#d670d6',
      brightCyan: '#29b8db',
      brightWhite: '#e5e5e5',
    },
    cursorBlink: true,
    cursorStyle: 'block',
    scrollback: 10000,
  })

  fitAddon.value = new FitAddon()
  xtermInstance.value.loadAddon(fitAddon.value)
  xtermInstance.value.loadAddon(new WebLinksAddon())
  xtermInstance.value.open(terminalRef.value)

  setTimeout(() => fitAddon.value?.fit(), 100)

  // 键盘输入转发到 SSH 会话
  xtermInstance.value.onData((data: string) => {
    if (connected.value) sendInput(data)
  })

  // 终端大小变化时通知后端调整 PTY
  xtermInstance.value.onResize(({ cols, rows }: { cols: number; rows: number }) => {
    if (connected.value) resize(cols, rows)
  })

  // SSH 输出写入 xterm
  onOutput((data: string) => {
    xtermInstance.value?.write(data)
  })

  // SSH 连接关闭时提示
  onClose(() => {
    xtermInstance.value?.write('\r\n\x1b[33m⚠ 连接已关闭\x1b[0m\r\n')
  })

  // 容器大小变化时自动调整 fit
  resizeObserver.value = new ResizeObserver(() => {
    cancelAnimationFrame(raf)
    raf = requestAnimationFrame(() => {
      const el = terminalRef.value
      if (!el) return
      const w = el.clientWidth
      const h = el.clientHeight
      if (w === lastW && h === lastH) return
      lastW = w
      lastH = h
      try { fitAddon.value?.fit() } catch (_) {}
    })
  })
  resizeObserver.value.observe(terminalRef.value)
}

async function toggleConnection() {
  if (connected.value) {
    disconnect()
    xtermInstance.value?.write('\r\n\x1b[33m断开连接...\x1b[0m\r\n')
    return
  }

  connecting.value = true
  xtermInstance.value?.write('\x1b[33m正在连接...\x1b[0m\r\n')
  await connect()
  connecting.value = false

  if (connected.value) {
    xtermInstance.value?.write('\x1b[32m✓ SSH 会话已建立\x1b[0m\r\n\r\n')
    await nextTick()
    fitAddon.value?.fit()
  } else if (error.value) {
    xtermInstance.value?.write(`\x1b[31m✗ 连接失败: ${error.value}\x1b[0m\r\n`)
  }
}

function handleClear() {
  xtermInstance.value?.clear()
}

onMounted(() => initXterm())

onUnmounted(() => {
  cancelAnimationFrame(raf)
  resizeObserver.value?.disconnect()
  xtermInstance.value?.dispose()
})
</script>

<style>
@import '@xterm/xterm/css/xterm.css';
</style>

<style scoped>
.host-terminal-tab {
  display: flex;
  flex-direction: column;
  height: calc(100vh - 240px);
  min-height: 400px;
}

.terminal-toolbar {
  padding: 8px 0 12px;
  flex-shrink: 0;
}

.terminal-body {
  flex: 1;
  min-height: 0;
  background: #1e1e1e;
  border-radius: 8px;
  padding: 8px;
  overflow: hidden;
  position: relative;
}

.terminal-body :deep(.xterm) {
  height: 100%;
  overflow: hidden;
}

.terminal-body :deep(.xterm-viewport) {
  border-radius: 4px;
}
</style>
