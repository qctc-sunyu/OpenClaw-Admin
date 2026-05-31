<script setup lang="ts">
import { ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { NInput, NSelect, NButton, NSpace, NTag } from 'naive-ui'
import { useTailScaleDevices } from '@/composables/useTailScaleDevices'
import DeviceTable from './components/DeviceTable.vue'
import ConceptHintCard from './components/ConceptHintCard.vue'

const route = useRoute()

const search = ref('')
const onlineFilter = ref<string | undefined>(undefined)
const query = ref({})

const { devices, total, loading, refresh } = useTailScaleDevices(query.value)

watch([search, onlineFilter], () => {
  query.value = {
    search: search.value || undefined,
    online: onlineFilter.value as 'true' | 'false' | undefined,
  }
  refresh()
})

watch(
  () => route.query,
  (q) => {
    if (q.online === 'true' || q.online === 'false') {
      onlineFilter.value = q.online
    }
  },
  { immediate: true }
)

const onlineOptions = [
  { label: '全部', value: undefined },
  { label: '在线', value: 'true' },
  { label: '离线', value: 'false' },
]
</script>

<template>
  <div style="padding: 24px">
    <ConceptHintCard title="关于设备管理" storage-key="devices">
      Tailnet 中每台安装了 Tailscale 的机器都会出现在这里，并分配一个 <code>100.x.x.x</code> 内网 IP。
      点击主机名查看详情。<strong>待批准</strong>的设备需手动批准才能加入网络。
    </ConceptHintCard>

    <NSpace style="margin-bottom: 16px" align="center">
      <NInput
        v-model:value="search"
        placeholder="搜索主机名 / TS IP"
        clearable
        style="width: 240px"
      />
      <NSelect
        v-model:value="onlineFilter"
        :options="onlineOptions"
        style="width: 110px"
        placeholder="在线状态"
        clearable
      />
      <NButton @click="refresh">刷新</NButton>
      <NTag>共 {{ total }} 台</NTag>
    </NSpace>

    <DeviceTable :devices="devices" :loading="loading" />
  </div>
</template>
