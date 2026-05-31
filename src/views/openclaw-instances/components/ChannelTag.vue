<template>
  <n-tag :type="tagType" size="small" :bordered="false">{{ props.channel }}</n-tag>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { NTag } from 'naive-ui'
import type { OcChannel } from '@/api/types/openclaw-instance'

const props = defineProps<{ channel: OcChannel }>()

/** 根据发布通道映射 NTag 类型：stable 默认，beta 信息，dev 警告 */
const tagType = computed(() => {
  if (props.channel === 'stable') return 'default'
  if (props.channel === 'beta') return 'info'
  return 'warning'
})
</script>
