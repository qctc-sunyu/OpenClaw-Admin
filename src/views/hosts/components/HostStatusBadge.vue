<template>
  <n-tag :type="tagType" size="small" :bordered="false">
    <template #icon>
      <n-icon :component="statusIcon" />
    </template>
    {{ label }}
  </n-tag>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { NTag, NIcon } from 'naive-ui'
import {
  CheckmarkCircleOutline,
  CloseCircleOutline,
  HelpCircleOutline,
} from '@vicons/ionicons5'
import type { HostStatus } from '@/api/types'

const props = defineProps<{ status: HostStatus }>()

const tagType = computed(() => {
  if (props.status === 'online') return 'success'
  if (props.status === 'offline') return 'error'
  return 'default'
})

const statusIcon = computed(() => {
  if (props.status === 'online') return CheckmarkCircleOutline
  if (props.status === 'offline') return CloseCircleOutline
  return HelpCircleOutline
})

const label = computed(() => {
  if (props.status === 'online') return '在线'
  if (props.status === 'offline') return '离线'
  return '未知'
})
</script>
