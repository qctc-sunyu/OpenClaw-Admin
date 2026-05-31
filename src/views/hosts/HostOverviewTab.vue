<template>
  <div class="host-overview-tab">
    <!-- 系统信息卡片 -->
    <n-card title="系统信息" size="small" style="margin-bottom: 16px">
      <template #header-extra>
        <n-button size="small" :loading="sysLoading" @click="refreshSysInfo">
          <template #icon><n-icon :component="RefreshOutline" /></template>
          刷新
        </n-button>
      </template>

      <n-spin :show="sysLoading">
        <div v-if="sysError" class="info-error">
          <n-text type="error">{{ sysError }}</n-text>
        </div>
        <div v-else-if="sysInfo" class="info-grid">
          <div class="info-item">
            <span class="info-label">主机名</span>
            <span class="info-value">{{ sysInfo.hostname || '-' }}</span>
          </div>
          <div class="info-item">
            <span class="info-label">操作系统</span>
            <span class="info-value">{{ sysInfo.os || '-' }}</span>
          </div>
          <div class="info-item">
            <span class="info-label">内核版本</span>
            <span class="info-value">{{ sysInfo.kernel || '-' }}</span>
          </div>
          <div class="info-item">
            <span class="info-label">CPU</span>
            <span class="info-value">{{ sysInfo.cpuModel || '-' }}</span>
          </div>
          <div class="info-item">
            <span class="info-label">CPU 核数</span>
            <span class="info-value">{{ sysInfo.cpuCores ?? '-' }}</span>
          </div>
          <div class="info-item">
            <span class="info-label">总内存</span>
            <span class="info-value">{{ formatBytes(sysInfo.memTotal ?? undefined) }}</span>
          </div>
          <div class="info-item">
            <span class="info-label">可用内存</span>
            <span class="info-value">{{ formatBytes(sysInfo.memFree ?? undefined) }}</span>
          </div>
          <div class="info-item">
            <span class="info-label">运行时长</span>
            <span class="info-value">{{ sysInfo.uptime || '-' }}</span>
          </div>
          <div class="info-item">
            <span class="info-label">负载均值</span>
            <span class="info-value">{{ sysInfo.loadAvg || '-' }}</span>
          </div>
        </div>
        <n-empty v-else description="点击刷新获取系统信息" :show-icon="false" />
      </n-spin>
    </n-card>

    <!-- 主机基础信息 -->
    <n-card title="主机配置" size="small">
      <div v-if="host" class="info-grid">
        <div class="info-item">
          <span class="info-label">主机名称</span>
          <span class="info-value">{{ host.name }}</span>
        </div>
        <div class="info-item">
          <span class="info-label">IP 地址</span>
          <span class="info-value">{{ host.ip }}</span>
        </div>
        <div class="info-item">
          <span class="info-label">SSH 端口</span>
          <span class="info-value">{{ host.sshPort }}</span>
        </div>
        <div class="info-item">
          <span class="info-label">SSH 用户</span>
          <span class="info-value">{{ host.sshUser || '-' }}</span>
        </div>
        <div class="info-item">
          <span class="info-label">认证方式</span>
          <span class="info-value">
            <HostAuthTypeTag :auth-type="host.authType" />
          </span>
        </div>
        <div class="info-item">
          <span class="info-label">状态</span>
          <span class="info-value">
            <HostStatusBadge :status="host.status" />
          </span>
        </div>
        <div class="info-item">
          <span class="info-label">操作系统</span>
          <span class="info-value">{{ host.osType || '-' }}</span>
        </div>
        <div class="info-item">
          <span class="info-label">云服务商</span>
          <span class="info-value">{{ host.cloudProvider || '-' }}</span>
        </div>
        <div v-if="host.tags?.length" class="info-item">
          <span class="info-label">标签</span>
          <span class="info-value">
            <n-space :size="4">
              <n-tag v-for="tag in host.tags" :key="tag" size="small">{{ tag }}</n-tag>
            </n-space>
          </span>
        </div>
        <div v-if="host.description" class="info-item info-item--full">
          <span class="info-label">备注</span>
          <span class="info-value">{{ host.description }}</span>
        </div>
      </div>
      <n-empty v-else description="加载中..." :show-icon="false" />
    </n-card>

    <!-- TailScale 网络信息 -->
    <n-card title="TailScale 网络" size="small" style="margin-top: 16px">
      <template v-if="host">
        <div v-if="host.tailscaleDeviceId" class="info-grid">
          <div class="info-item">
            <span class="info-label">TailScale 状态</span>
            <span class="info-value">
              <n-tag :type="host.tailscaleOnline ? 'success' : 'default'" size="small" round>
                {{ host.tailscaleOnline ? '在线' : '离线' }}
              </n-tag>
            </span>
          </div>
          <div class="info-item">
            <span class="info-label">TailScale IP</span>
            <span class="info-value" style="font-family: monospace">{{ host.tailscaleIp || '-' }}</span>
          </div>
          <div class="info-item">
            <span class="info-label">TailScale 主机名</span>
            <span class="info-value">{{ host.tailscaleHostname || '-' }}</span>
          </div>
          <div class="info-item">
            <span class="info-label">最后上线</span>
            <span class="info-value">{{ formatDateTime(host.tailscaleLastSeen) }}</span>
          </div>
          <div class="info-item">
            <span class="info-label">连接方式</span>
            <span class="info-value">
              <n-tag :type="host.connectMode === 'tailscale_ssh' ? 'info' : 'default'" size="small">
                {{ host.connectMode === 'tailscale_ssh' ? 'TailScale SSH' : '直连 SSH' }}
              </n-tag>
            </span>
          </div>
          <div class="info-item">
            <span class="info-label">优先连接 IP</span>
            <span class="info-value">{{ host.preferredConnectIp === 'tailscale' ? 'TailScale IP' : '公网 IP' }}</span>
          </div>
          <div v-if="host.tailscaleTags?.length" class="info-item">
            <span class="info-label">TailScale 标签</span>
            <span class="info-value">
              <n-space :size="4">
                <n-tag v-for="tag in host.tailscaleTags" :key="tag" size="small" type="info">{{ tag }}</n-tag>
              </n-space>
            </span>
          </div>
          <div class="info-item">
            <span class="info-label">接入方式</span>
            <span class="info-value">{{ provisionedViaLabel(host.provisionedVia) }}</span>
          </div>
          <div class="info-item info-item--full">
            <span class="info-label">设备 ID</span>
            <span class="info-value" style="font-family: monospace; font-size: 12px; word-break: break-all">{{ host.tailscaleDeviceId }}</span>
          </div>
        </div>
        <n-empty v-else description="尚未接入 TailScale 网络" :show-icon="false">
          <template #extra>
            <n-text type="warning" style="font-size: 12px">前往「TailScale」标签页配置接入</n-text>
          </template>
        </n-empty>
      </template>
    </n-card>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import { NCard, NButton, NIcon, NSpin, NText, NEmpty, NSpace, NTag } from 'naive-ui'
import { RefreshOutline } from '@vicons/ionicons5'
import { useHostStore } from '@/stores/host'
import HostStatusBadge from './components/HostStatusBadge.vue'
import HostAuthTypeTag from './components/HostAuthTypeTag.vue'

const props = defineProps<{ hostId: string }>()

const hostStore = useHostStore()
const sysLoading = ref(false)
const sysError = ref<string | null>(null)

const host = computed(() => hostStore.currentHost)
const sysInfo = computed(() => hostStore.systemInfo)

/** 将字节数格式化为可读字符串 */
function formatBytes(bytes?: number): string {
  if (!bytes) return '-'
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${(bytes / 1024).toFixed(0)} KB`
}

/** 将 provisionedVia 枚举转换为可读标签 */
function provisionedViaLabel(via: string): string {
  const map: Record<string, string> = {
    manual: '手动添加',
    'provision-ssh': 'SSH 自动安装',
    'provision-script-public': 'curl 脚本接入',
    'provision-script-download': '下载脚本接入',
  }
  return map[via] || via
}

/** 格式化 ISO 日期时间为本地字符串 */
function formatDateTime(iso: string | null): string {
  if (!iso) return '-'
  return new Date(iso).toLocaleString('zh-CN', { hour12: false })
}

async function refreshSysInfo() {
  sysLoading.value = true
  sysError.value = null
  try {
    await hostStore.loadSystemInfo(props.hostId)
  } catch (err) {
    sysError.value = err instanceof Error ? err.message : String(err)
  } finally {
    sysLoading.value = false
  }
}

onMounted(() => refreshSysInfo())
</script>

<style scoped>
.info-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 12px 24px;
}

.info-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.info-item--full {
  grid-column: 1 / -1;
}

.info-label {
  font-size: 12px;
  color: var(--n-text-color3, #888);
}

.info-value {
  font-size: 14px;
  word-break: break-all;
}

.info-error {
  padding: 8px 0;
}
</style>
