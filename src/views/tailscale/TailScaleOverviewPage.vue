<script setup lang="ts">
import { onMounted } from 'vue'
import { useRouter } from 'vue-router'
import {
  NGrid, NGridItem, NStatistic, NCard, NList, NListItem,
  NTag, NSpin, NEmpty, NButton,
} from 'naive-ui'
import { useTailscaleStore } from '@/stores/tailscale'
import ConceptHintCard from './components/ConceptHintCard.vue'

const store = useTailscaleStore()
const router = useRouter()

onMounted(async () => {
  if (!store.isConfigured) {
    await store.fetchAccount()
    if (!store.isConfigured) {
      router.push({ name: 'TailScaleSettings' })
      return
    }
  }
  await store.fetchOverview()
})

function goDevices(online?: 'true' | 'false') {
  router.push({ name: 'TailScaleDevices', query: online ? { online } : {} })
}
</script>

<template>
  <div style="padding: 24px">
    <ConceptHintCard title="关于网络概览" storage-key="overview">
      <strong>在线设备</strong>：5 分钟内有心跳的节点。
      <strong>待批准</strong>：已申请加入但尚未被批准的设备，需在"设备管理"中处理。
      <strong>Auth Key 到期提醒</strong>：7 天内将过期的 key，请及时续期或撤销。
    </ConceptHintCard>

    <NSpin
      v-if="!store.overview"
      :show="true"
      style="min-height: 200px; display: flex; justify-content: center; align-items: center"
    />

    <template v-else>
      <NGrid :cols="4" :x-gap="16" :y-gap="16" style="margin-bottom: 24px">
        <NGridItem>
          <NCard hoverable style="cursor: pointer" @click="goDevices()">
            <NStatistic label="设备总数" :value="store.overview.deviceTotal" />
          </NCard>
        </NGridItem>
        <NGridItem>
          <NCard hoverable style="cursor: pointer" @click="goDevices('true')">
            <NStatistic label="在线" :value="store.overview.deviceOnline">
              <template #suffix>
                <span style="color: #18a058; font-size: 14px"> ●</span>
              </template>
            </NStatistic>
          </NCard>
        </NGridItem>
        <NGridItem>
          <NCard hoverable style="cursor: pointer" @click="goDevices('false')">
            <NStatistic label="离线" :value="store.overview.deviceOffline" />
          </NCard>
        </NGridItem>
        <NGridItem>
          <NCard hoverable style="cursor: pointer" @click="goDevices()">
            <NStatistic label="待批准" :value="store.overview.devicePending">
              <template v-if="store.overview.devicePending > 0" #suffix>
                <NTag type="warning" size="small" style="margin-left: 4px">需处理</NTag>
              </template>
            </NStatistic>
          </NCard>
        </NGridItem>
      </NGrid>

      <NGrid :cols="2" :x-gap="16" style="margin-bottom: 24px">
        <NGridItem>
          <NCard title="最近 7 天加入">
            <NEmpty v-if="!store.overview.recentJoined.length" description="暂无新设备" />
            <NList v-else hoverable>
              <NListItem v-for="d in store.overview.recentJoined" :key="d.id">
                <NButton
                  text
                  type="primary"
                  @click="router.push({ name: 'TailScaleDeviceDetail', params: { id: d.id } })"
                >
                  {{ d.name }}
                </NButton>
                <span style="margin-left: 8px; color: #aaa; font-size: 12px">
                  {{ new Date(d.ts).toLocaleDateString('zh-CN') }}
                </span>
              </NListItem>
            </NList>
          </NCard>
        </NGridItem>
        <NGridItem>
          <NCard title="即将过期 Auth Key">
            <NEmpty v-if="!store.overview.authKeyExpiringSoon.length" description="无即将过期" />
            <NList v-else>
              <NListItem v-for="k in store.overview.authKeyExpiringSoon" :key="k.id">
                {{ k.description || k.id }}
                <NTag type="warning" size="small" style="margin-left: 8px">
                  {{ new Date(k.expiresAt).toLocaleDateString('zh-CN') }} 到期
                </NTag>
              </NListItem>
            </NList>
          </NCard>
        </NGridItem>
      </NGrid>

      <NCard title="Tailnet 健康状态">
        <NList>
          <NListItem>
            <span>MagicDNS</span>
            <template #suffix>
              <NTag :type="store.overview.magicDnsEnabled ? 'success' : 'default'" size="small">
                {{ store.overview.magicDnsEnabled === null ? '未知' : store.overview.magicDnsEnabled ? '已启用' : '未启用' }}
              </NTag>
            </template>
          </NListItem>
          <NListItem>
            <span>待审批子网路由</span>
            <template #suffix>
              <NTag :type="store.overview.hasPendingSubnetApprovals ? 'warning' : 'success'" size="small">
                {{ store.overview.hasPendingSubnetApprovals ? '有待审批' : '无' }}
              </NTag>
            </template>
          </NListItem>
        </NList>
      </NCard>
    </template>
  </div>
</template>
