<template>
  <n-tag :type="tagType" :bordered="false" round size="small">{{ label }}</n-tag>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { NTag } from 'naive-ui'
import type { InstanceStatus } from '@/api/types/openclaw-instance'

const props = defineProps<{ status: InstanceStatus }>()

/** 根据实例状态映射 NTag 类型 */
const tagType = computed(() => {
  const map: Record<InstanceStatus, 'success' | 'info' | 'warning' | 'error' | 'default'> = {
    running: 'success',
    deploying: 'info',
    stopped: 'warning',
    failed: 'error',
    pending: 'default',
    uninstalled: 'default',
  }
  return map[props.status] ?? 'default'
})

/** 根据实例状态映射中文标签 */
const label = computed(() => {
  const map: Record<InstanceStatus, string> = {
    running: '运行中',
    deploying: '部署中',
    stopped: '已停止',
    failed: '失败',
    pending: '待部署',
    uninstalled: '已卸载',
  }
  return map[props.status] ?? props.status
})
</script>
