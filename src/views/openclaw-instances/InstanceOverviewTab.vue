<template>
  <div class="instance-overview">
    <n-card title="基本信息" size="small" style="margin-bottom: 16px">
      <div v-if="instance" class="info-grid">
        <div class="info-item">
          <span class="info-label">实例名称</span>
          <span class="info-value">{{ instance.instanceName }}</span>
        </div>
        <div class="info-item">
          <span class="info-label">版本</span>
          <span class="info-value">{{ instance.version || '-' }}</span>
        </div>
        <div class="info-item">
          <span class="info-label">通道</span>
          <span class="info-value"><ChannelTag :channel="instance.channel" /></span>
        </div>
        <div class="info-item">
          <span class="info-label">安装方式</span>
          <span class="info-value">{{ instance.installMethod }}</span>
        </div>
        <div class="info-item">
          <span class="info-label">状态</span>
          <span class="info-value"><InstanceStatusBadge :status="instance.status" /></span>
        </div>
        <div class="info-item">
          <span class="info-label">默认 Gateway</span>
          <span class="info-value">{{ instance.isDefaultGateway ? '是 ★' : '否' }}</span>
        </div>
        <div class="info-item">
          <span class="info-label">最后健康</span>
          <span class="info-value">{{ formatTime(instance.lastHealthAt) }}</span>
        </div>
        <div class="info-item">
          <span class="info-label">创建时间</span>
          <span class="info-value">{{ formatTime(instance.createdAt) }}</span>
        </div>
      </div>
    </n-card>

    <n-card title="Gateway 配置" size="small" style="margin-bottom: 16px">
      <div v-if="instance" class="info-grid">
        <div class="info-item">
          <span class="info-label">端口</span>
          <span class="info-value" style="font-family:monospace">{{ instance.gatewayPort }}</span>
        </div>
        <div class="info-item">
          <span class="info-label">绑定</span>
          <span class="info-value">
            <n-tag :type="instance.gatewayBind === 'tailnet' ? 'info' : 'default'" size="small">
              {{ instance.gatewayBind }}
            </n-tag>
          </span>
        </div>
        <div class="info-item">
          <span class="info-label">认证模式</span>
          <span class="info-value">{{ instance.gatewayAuthMode }}</span>
        </div>
        <div class="info-item">
          <span class="info-label">TailScale 暴露</span>
          <span class="info-value">{{ instance.tailscaleServe }}</span>
        </div>
        <div class="info-item">
          <span class="info-label">Daemon</span>
          <span class="info-value">{{ instance.daemonRuntime }}</span>
        </div>
        <div v-if="instance.gatewayTokenHint" class="info-item">
          <span class="info-label">Token</span>
          <span class="info-value" style="font-family:monospace">{{ instance.gatewayTokenHint }}</span>
        </div>
      </div>
    </n-card>

    <n-card title="Auth / 模型" size="small" style="margin-bottom: 16px">
      <div v-if="instance" class="info-grid">
        <div class="info-item">
          <span class="info-label">Provider</span>
          <span class="info-value">{{ instance.authChoice || '-' }}</span>
        </div>
        <div v-if="instance.authProviderKeyHint" class="info-item">
          <span class="info-label">API Key</span>
          <span class="info-value" style="font-family:monospace">{{ instance.authProviderKeyHint }}</span>
        </div>
        <div v-if="instance.modelDefault" class="info-item">
          <span class="info-label">默认模型</span>
          <span class="info-value">{{ instance.modelDefault }}</span>
        </div>
        <div v-if="instance.authCustomBaseUrl" class="info-item">
          <span class="info-label">Custom Base URL</span>
          <span class="info-value" style="font-family:monospace;font-size:12px">{{ instance.authCustomBaseUrl }}</span>
        </div>
      </div>
    </n-card>

    <n-card title="主机" size="small">
      <div v-if="instance?.host" class="info-grid">
        <div class="info-item">
          <span class="info-label">主机名</span>
          <span class="info-value">{{ instance.host.name }}</span>
        </div>
        <div class="info-item">
          <span class="info-label">公网 IP</span>
          <span class="info-value" style="font-family:monospace">{{ instance.host.ip }}</span>
        </div>
        <div class="info-item">
          <span class="info-label">TailScale IP</span>
          <span class="info-value" style="font-family:monospace">{{ instance.host.tailscaleIp || '-' }}</span>
        </div>
        <div class="info-item">
          <span class="info-label">TailScale 状态</span>
          <span class="info-value">
            <n-tag :type="instance.host.tailscaleOnline ? 'success' : 'default'" size="small" round>
              {{ instance.host.tailscaleOnline ? '在线' : '离线' }}
            </n-tag>
          </span>
        </div>
      </div>
    </n-card>
  </div>
</template>

<script setup lang="ts">
import { NCard, NTag } from 'naive-ui'
import type { OpenClawInstance } from '@/api/types/openclaw-instance'
import InstanceStatusBadge from './components/InstanceStatusBadge.vue'
import ChannelTag from './components/ChannelTag.vue'

defineProps<{ instance: OpenClawInstance | null }>()

/** 将 ISO 时间字符串格式化为本地时间，null 返回 '-' */
function formatTime(iso: string | null) {
  if (!iso) return '-'
  return new Date(iso).toLocaleString('zh-CN', { hour12: false })
}
</script>

<style scoped>
.info-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: 12px 24px;
}
.info-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.info-label {
  font-size: 12px;
  color: var(--n-text-color3, #888);
}
.info-value {
  font-size: 14px;
  word-break: break-all;
}
</style>
