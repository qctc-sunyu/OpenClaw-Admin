<template>
  <div class="instance-detail-page">
    <!-- 页面头部 -->
    <div class="detail-header">
      <n-space align="center" justify="space-between">
        <n-space align="center">
          <n-button text @click="router.push('/openclaw-instances')">← 返回</n-button>
          <n-h3 style="margin: 0">{{ instance?.instanceName || '加载中...' }}</n-h3>
          <InstanceStatusBadge v-if="instance" :status="instance.status" />
          <n-tag v-if="instance?.isDefaultGateway" type="warning" size="small" :bordered="false">★ 默认</n-tag>
        </n-space>
        <n-space align="center">
          <n-text depth="3" style="font-size:12px">
            {{ instance?.host?.tailscaleIp || instance?.host?.ip }}
          </n-text>
          <n-tag v-if="instance" :type="instance.gatewayBind === 'tailnet' ? 'info' : 'default'" size="small">
            {{ instance.gatewayBind }}
          </n-tag>
          <template v-if="instance?.status === 'failed'">
            <n-button size="small" type="warning" :loading="retrying" @click="doRetryDeploy">
              重试部署
            </n-button>
            <n-popconfirm @positive-click="doDelete">
              <template #trigger>
                <n-button size="small" type="error" :loading="deleting">删除实例</n-button>
              </template>
              确认删除实例「{{ instance?.instanceName }}」？此操作不可恢复。
            </n-popconfirm>
          </template>
          <!-- deploying 状态卡死时（后端崩溃重启后未自动重置），允许强制重置重试 -->
          <template v-else-if="instance?.status === 'deploying' && !activeSseSession">
            <n-popconfirm @positive-click="doRetryDeploy">
              <template #trigger>
                <n-button size="small" type="warning" :loading="retrying">强制重新部署</n-button>
              </template>
              实例当前显示"部署中"但可能已卡死，确认强制中止并重新部署吗？
            </n-popconfirm>
          </template>
        </n-space>
      </n-space>
    </div>

    <!-- 部署进度卡片（仅在有 sseSession 时显示） -->
    <n-card v-if="activeSseSession" size="small" style="margin-bottom: 16px">
      <DeployStageStepper :stages="stages" :current-stage="currentStage" />
      <div style="margin-top: 12px">
        <OpsConsole :events="streamEvents" :done="streamDone" :failed="streamFailed" />
      </div>
    </n-card>

    <!-- 功能 Tab 区域 -->
    <n-tabs v-model:value="activeTab" type="line">
      <n-tab-pane name="overview" tab="概览">
        <InstanceOverviewTab :instance="instance" />
      </n-tab-pane>
      <n-tab-pane name="config" tab="配置">
        <InstanceConfigTab v-if="instance" :instance-id="instance.id" />
      </n-tab-pane>
      <n-tab-pane name="ops" tab="运维">
        <InstanceOpsTab
          v-if="instance"
          :instance-id="instance.id"
          :instance-name="instance.instanceName"
          :is-default="instance.isDefaultGateway"
          :status="instance.status"
        />
      </n-tab-pane>
      <n-tab-pane name="backups" tab="备份">
        <InstanceBackupsTab v-if="instance" :instance-id="instance.id" />
      </n-tab-pane>
      <n-tab-pane name="logs" tab="日志">
        <InstanceLogsTab v-if="instance" :instance-id="instance.id" />
      </n-tab-pane>
    </n-tabs>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { NSpace, NH3, NButton, NTag, NText, NCard, NTabs, NTabPane, NPopconfirm, useMessage } from 'naive-ui'
import { useOpenClawInstanceStore } from '@/stores/openclawInstance'
import { useDeploymentStream } from '@/composables/useDeploymentStream'
import type { StageState, StreamEvent } from '@/composables/useDeploymentStream'
import InstanceStatusBadge from './components/InstanceStatusBadge.vue'
import DeployStageStepper from './components/DeployStageStepper.vue'
import OpsConsole from './components/OpsConsole.vue'
import InstanceOverviewTab from './InstanceOverviewTab.vue'
import InstanceConfigTab from './InstanceConfigTab.vue'
import InstanceOpsTab from './InstanceOpsTab.vue'
import InstanceBackupsTab from './InstanceBackupsTab.vue'
import InstanceLogsTab from './InstanceLogsTab.vue'

const route = useRoute()
const router = useRouter()
const store = useOpenClawInstanceStore()
const message = useMessage()

const instance = computed(() => store.currentInstance)
const activeTab = ref('overview')

const retrying = ref(false)
const deleting = ref(false)

/** 重试部署，获取新 SSE 会话后跳转并展示进度 */
async function doRetryDeploy() {
  retrying.value = true
  try {
    const result = await store.retryDeploy(route.params.id as string)
    activeSseSession.value = result.sseSession
    const stream = useDeploymentStream(result.sseSession)
    streamEvents.value = stream.events.value
    Object.assign(stages.value, stream.stages)
    currentStage.value = stream.currentStage.value
    streamDone.value = stream.done.value
    streamFailed.value = stream.failed.value
    router.replace({ query: { sseSession: result.sseSession } })
  } catch (err) {
    message.error(err instanceof Error ? err.message : String(err))
  } finally {
    retrying.value = false
  }
}

/** 删除实例并返回列表页 */
async function doDelete() {
  deleting.value = true
  try {
    await store.deleteInstance(route.params.id as string)
    message.success('实例已删除')
    router.push('/openclaw-instances')
  } catch (err) {
    message.error(err instanceof Error ? err.message : String(err))
  } finally {
    deleting.value = false
  }
}

/** 从 query 参数中读取 SSE 会话 ID，存在时展示部署进度卡片 */
const activeSseSession = ref<string | null>((route.query.sseSession as string) || null)

/** 部署流响应式状态 */
const streamEvents = ref<StreamEvent[]>([])
const stages = ref<Record<string, StageState>>({})
const currentStage = ref('preflight')
const streamDone = ref(false)
const streamFailed = ref<{ errorCode: string; errorMessage?: string; stage?: string } | null>(null)

onMounted(async () => {
  await store.loadInstance(route.params.id as string)

  // 若 URL 携带 sseSession，订阅部署流并绑定响应式数据
  if (activeSseSession.value) {
    const stream = useDeploymentStream(activeSseSession.value)
    streamEvents.value = stream.events.value
    Object.assign(stages.value, stream.stages)
    currentStage.value = stream.currentStage.value
    streamDone.value = stream.done.value
    streamFailed.value = stream.failed.value
  }
})
</script>

<style scoped>
.instance-detail-page {
  padding: 20px;
}
.detail-header {
  margin-bottom: 16px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--n-border-color);
}
</style>
