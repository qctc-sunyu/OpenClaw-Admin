<template>
  <div class="host-detail-page">
    <div class="page-header">
      <n-space align="center" justify="space-between">
        <n-space align="center">
          <n-button text @click="router.push('/hosts')">
            <template #icon><n-icon :component="ArrowBackOutline" /></template>
          </n-button>
          <n-h2 style="margin: 0">{{ host?.name || '主机详情' }}</n-h2>
          <HostStatusBadge v-if="host" :status="host.status" />
        </n-space>
        <n-space>
          <n-button :loading="testingConn" @click="handleTestConnection">
            <template #icon><n-icon :component="WifiOutline" /></template>
            测试连接
          </n-button>
          <n-button type="primary" @click="openEdit">
            <template #icon><n-icon :component="PencilOutline" /></template>
            编辑
          </n-button>
        </n-space>
      </n-space>
    </div>

    <n-tabs
      v-model:value="activeTab"
      type="line"
      style="margin-top: 8px"
      @update:value="handleTabChange"
    >
      <n-tab-pane name="overview" tab="概览">
        <HostOverviewTab :host-id="hostId" />
      </n-tab-pane>
      <n-tab-pane name="terminal" tab="终端">
        <HostTerminalTab :host-id="hostId" />
      </n-tab-pane>
      <n-tab-pane name="audit" tab="审计日志">
        <HostAuditTab :host-id="hostId" />
      </n-tab-pane>
      <n-tab-pane name="tailscale" tab="TailScale">
        <div style="padding: 16px 0">
          <HostTailscaleTab v-if="host" :host="host" @refresh="onSaved" />
        </div>
      </n-tab-pane>
    </n-tabs>

    <HostFormDrawer
      v-model:show="showForm"
      :host-id="hostId"
      @saved="onSaved"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { NSpace, NH2, NButton, NIcon, NTabs, NTabPane, useMessage } from 'naive-ui'
import { ArrowBackOutline, WifiOutline, PencilOutline } from '@vicons/ionicons5'
import { useHostStore } from '@/stores/host'
import HostStatusBadge from './components/HostStatusBadge.vue'
import HostOverviewTab from './HostOverviewTab.vue'
import HostTerminalTab from './HostTerminalTab.vue'
import HostAuditTab from './HostAuditTab.vue'
import HostFormDrawer from './HostFormDrawer.vue'
import HostTailscaleTab from './HostTailscaleTab.vue'

const route = useRoute()
const router = useRouter()
const hostStore = useHostStore()
const message = useMessage()

const hostId = computed(() => route.params.id as string)
const host = computed(() => hostStore.currentHost)
const showForm = ref(false)
const testingConn = ref(false)

/** 从 URL query 初始化活动标签，默认 overview */
const activeTab = ref((route.query.tab as string) || 'overview')

function handleTabChange(tab: string) {
  router.replace({ query: { ...route.query, tab } })
}

async function handleTestConnection() {
  testingConn.value = true
  try {
    const result = await hostStore.testConnection(hostId.value)
    if (result.success) {
      message.success(`连接成功，延迟 ${result.latency}ms`)
    } else {
      message.error(`连接失败：${result.error}`)
    }
  } catch (err) {
    message.error(err instanceof Error ? err.message : String(err))
  } finally {
    testingConn.value = false
  }
}

function openEdit() {
  showForm.value = true
}

function onSaved() {
  hostStore.loadHost(hostId.value)
}

onMounted(() => {
  hostStore.loadHost(hostId.value)
})
</script>

<style scoped>
.host-detail-page {
  padding: 20px;
}

.page-header {
  margin-bottom: 4px;
}
</style>
