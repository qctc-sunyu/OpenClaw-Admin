<template>
  <div class="instance-ops">
    <!-- 重启 -->
    <n-card title="重启 Gateway" size="small" style="margin-bottom: 16px">
      <n-space align="center" justify="space-between">
        <n-text depth="3">立即重启远端 Gateway 服务</n-text>
        <n-button type="primary" :loading="running === 'restart'" @click="doAction('restart', {})">重启</n-button>
      </n-space>
    </n-card>

    <!-- 升级 -->
    <n-card title="升级" size="small" style="margin-bottom: 16px">
      <n-space vertical>
        <n-space align="center">
          <span style="font-size:13px">通道:</span>
          <n-radio-group v-model:value="updateChannel" size="small">
            <n-radio-button value="stable">stable</n-radio-button>
            <n-radio-button value="beta">beta</n-radio-button>
          </n-radio-group>
        </n-space>
        <n-space>
          <n-button :loading="running === 'update'" @click="doAction('update', { channel: updateChannel })">升级</n-button>
          <n-button @click="doAction('update', { channel: updateChannel, dryRun: true })">预览 (dry-run)</n-button>
        </n-space>
      </n-space>
    </n-card>

    <!-- 备份 -->
    <n-card title="备份" size="small" style="margin-bottom: 16px">
      <n-space align="center" justify="space-between">
        <n-checkbox v-model:checked="includeWorkspace">包含 Workspace</n-checkbox>
        <n-button :loading="running === 'backup'" @click="doAction('backup', { includeWorkspace, download: true })">
          创建备份
        </n-button>
      </n-space>
    </n-card>

    <!-- 诊断 -->
    <n-card title="诊断" size="small" style="margin-bottom: 16px">
      <n-space align="center" justify="space-between">
        <n-text depth="3">运行 openclaw doctor</n-text>
        <n-space>
          <n-button :loading="running === 'doctor'" @click="doAction('doctor', {})">诊断</n-button>
          <n-button :loading="running === 'doctor-fix'" @click="doAction('doctor', { fix: true })">自动修复</n-button>
        </n-space>
      </n-space>
    </n-card>

    <!-- 设为默认 / 动态切换 -->
    <n-card title="Gateway 连接" size="small" style="margin-bottom: 16px">
      <n-space vertical :size="12">
        <n-space align="center" :size="8">
          <n-tag v-if="isActive" type="success" size="small">当前活跃</n-tag>
          <n-tag v-else-if="isDefault" type="info" size="small">标记为默认（未激活）</n-tag>
          <n-text depth="3" style="font-size: 13px">{{ activeStatusText }}</n-text>
        </n-space>
        <n-space>
          <n-button
            v-if="!isActive"
            type="primary"
            :loading="switching"
            @click="setDefault"
          >
            {{ isDefault ? '重新连接并保持默认' : '设为默认并连接' }}
          </n-button>
          <n-button
            v-if="!isActive"
            :loading="switching"
            @click="connectOnly"
          >
            仅连接（不改默认）
          </n-button>
          <n-button
            v-if="isActive"
            :loading="switching"
            @click="disconnectCurrent"
          >
            断开连接
          </n-button>
          <n-button
            v-if="isDefault && !isActive"
            size="small"
            @click="unsetDefault"
          >
            取消默认
          </n-button>
        </n-space>
      </n-space>
    </n-card>

    <!-- 卸载 -->
    <n-card v-if="status !== 'uninstalled'" title="卸载" size="small">
      <n-space align="center" justify="space-between">
        <n-text type="error" depth="3">完全卸载此实例（输入实例名确认）</n-text>
        <n-button type="error" @click="showUninstall = true">卸载</n-button>
      </n-space>
    </n-card>

    <!-- 重新安装（仅已卸载状态显示） -->
    <n-card v-if="status === 'uninstalled'" title="重新安装" size="small">
      <n-space align="center" justify="space-between">
        <n-text depth="3">此实例已卸载，可重新部署到同一主机</n-text>
        <n-button type="primary" :loading="running === 'reinstall'" @click="doReinstall">重新安装</n-button>
      </n-space>
    </n-card>

    <!-- 卸载确认对话框 -->
    <n-modal
      v-model:show="showUninstall"
      title="确认卸载"
      preset="dialog"
      type="error"
      positive-text="确认卸载"
      negative-text="取消"
      @positive-click="doUninstall"
      @negative-click="showUninstall = false"
    >
      <n-space vertical>
        <n-text>请输入实例名 <strong>{{ instanceName }}</strong> 以确认：</n-text>
        <n-input v-model:value="confirmName" placeholder="输入实例名" />
      </n-space>
    </n-modal>

    <!-- 实时日志控制台 -->
    <div v-if="activeStream" style="margin-top: 16px">
      <OpsConsole :events="streamEvents" :done="streamDone" :failed="streamFailed" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import {
  NCard, NSpace, NText, NButton, NRadioGroup, NRadioButton,
  NCheckbox, NModal, NInput, NTag, useMessage,
} from 'naive-ui'
import { useOpenClawInstanceStore } from '@/stores/openclawInstance'
import { useOpsStream } from '@/composables/useOpsStream'
import OpsConsole from './components/OpsConsole.vue'
import type { StreamEvent } from '@/composables/useDeploymentStream'

const props = defineProps<{
  /** 实例 ID */
  instanceId: string
  /** 实例名称（用于卸载确认） */
  instanceName: string
  /** 是否为当前默认 Gateway（从 DB is_default_gateway 字段得来） */
  isDefault: boolean
  /** 实例当前状态 */
  status: string
}>()

const store = useOpenClawInstanceStore()
const message = useMessage()

/** 后端当前活跃 Gateway 实例 ID 是否等于本组件实例 ID → 本实例是否为"当前活跃" */
const isActive = computed(() => store.activeGatewayInstanceId === props.instanceId)

/** 正在执行连接切换操作，用于按钮 loading 状态 */
const switching = ref(false)

/** UI 右侧状态文案：区分"活跃"、"默认未激活"、"其他实例活跃"、"全部未连接" */
const activeStatusText = computed(() => {
  if (isActive.value) {
    if (store.activeGatewayState === 'connecting') return '正在建立连接...'
    if (store.activeGatewayState === 'connected') return 'Admin 当前连接到此实例'
    return '连接已断开'
  }
  if (props.isDefault) return '此实例已标记为默认，但后端当前未与它建立连接'
  if (store.activeGatewayInstanceId) return `Admin 当前连接到另一个实例（${store.activeGatewayInstanceId.slice(0, 8)}...）`
  return 'Admin 未连接任何 Gateway'
})

/** 当前正在执行的操作名，用于按钮 loading 状态 */
const running = ref<string | null>(null)
const updateChannel = ref('stable')
const includeWorkspace = ref(true)
const showUninstall = ref(false)
const confirmName = ref('')

/** 当前活跃的 SSE 流实例，computed 从中派生响应式状态 */
const activeStream = ref<ReturnType<typeof useOpsStream> | null>(null)
const streamEvents = computed(() => activeStream.value?.events ?? [])
const streamDone = computed(() => activeStream.value?.done ?? false)
const streamFailed = computed(() => activeStream.value?.failed ?? null)

/** 执行运维操作，若后端返回 sseSession 则订阅实时日志 */
async function doAction(op: string, body: Record<string, unknown>) {
  running.value = op
  try {
    const result = await store.runAction(props.instanceId, op, body) as any
    if (result?.sseSession) {
      activeStream.value = useOpsStream(result.sseSession)
    } else if (result?.ok !== undefined) {
      message.success(result.ok ? '操作成功' : '操作失败')
    }
  } catch (err) {
    message.error(err instanceof Error ? err.message : String(err))
  } finally {
    running.value = null
  }
}

/** 设为默认并触发后端连接切换 */
async function setDefault() {
  switching.value = true
  try {
    const result = await store.setDefault(props.instanceId) as { switched?: boolean; gatewayUrl?: string }
    if (result?.switched) {
      message.success(`已设为默认并开始连接 ${result.gatewayUrl || ''}`)
    } else {
      message.success('已设为默认 Gateway')
    }
  } catch (err) {
    message.error(err instanceof Error ? err.message : String(err))
  } finally {
    switching.value = false
  }
}

/** 取消默认标记（如果是活跃实例会一并断开） */
async function unsetDefault() {
  switching.value = true
  try {
    await store.unsetDefault(props.instanceId)
    message.success('已取消默认')
  } catch (err) {
    message.error(err instanceof Error ? err.message : String(err))
  } finally {
    switching.value = false
  }
}

/** 仅临时切换后端连接，不改默认标记（重启后不会恢复） */
async function connectOnly() {
  switching.value = true
  try {
    const result = await store.connectInstance(props.instanceId) as { switched?: boolean; gatewayUrl?: string }
    if (result?.switched) {
      message.success(`正在连接 ${result.gatewayUrl || ''}（不改默认）`)
    }
  } catch (err) {
    message.error(err instanceof Error ? err.message : String(err))
  } finally {
    switching.value = false
  }
}

/** 断开当前活跃连接（不改默认标记） */
async function disconnectCurrent() {
  switching.value = true
  try {
    await store.disconnectActive()
    message.success('已断开')
  } catch (err) {
    message.error(err instanceof Error ? err.message : String(err))
  } finally {
    switching.value = false
  }
}

/** 重新安装：复用 retryDeploy（后端已允许 uninstalled 状态） */
async function doReinstall() {
  running.value = 'reinstall'
  try {
    const result = await store.retryDeploy(props.instanceId) as any
    if (result?.sseSession) {
      activeStream.value = useOpsStream(result.sseSession)
    }
    message.success('重新安装已启动')
  } catch (err) {
    message.error(err instanceof Error ? err.message : String(err))
  } finally {
    running.value = null
  }
}

/** 执行卸载，需先验证实例名称匹配 */
/** 触发卸载动作 */
async function doUninstall() {
  if (confirmName.value !== props.instanceName) {
    message.error('实例名称不匹配')
    return
  }
  showUninstall.value = false
  confirmName.value = ''
  await doAction('uninstall', { scope: 'all', confirm: props.instanceName })
}
</script>
