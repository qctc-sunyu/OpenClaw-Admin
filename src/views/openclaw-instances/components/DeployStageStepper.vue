<template>
  <n-steps :current="currentIndex + 1" size="small">
    <n-step
      v-for="stage in STAGES"
      :key="stage"
      :title="stage"
      :status="getStepStatus(stage)"
      :description="getDuration(stage)"
    />
  </n-steps>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { NSteps, NStep } from 'naive-ui'
import type { StageState } from '@/composables/useDeploymentStream'

/** 部署阶段顺序定义 */
const STAGES = ['preflight', 'download', 'install', 'configure', 'verify']

const props = defineProps<{
  /** 各阶段状态映射 */
  stages: Record<string, StageState>
  /** 当前激活阶段名 */
  currentStage: string
}>()

/** 当前阶段在 STAGES 中的下标，用于 NSteps current 属性 */
const currentIndex = computed(() => STAGES.indexOf(props.currentStage))

/** 将 StageState.status 映射为 NStep 所需的 status 类型 */
function getStepStatus(stage: string): 'wait' | 'process' | 'finish' | 'error' {
  const s = props.stages[stage]
  if (!s) return 'wait'
  if (s.status === 'active') return 'process'
  if (s.status === 'ok') return 'finish'
  if (s.status === 'fail') return 'error'
  return 'wait'
}

/** 返回阶段耗时描述文字（秒），无数据时返回空串 */
function getDuration(stage: string): string {
  const s = props.stages[stage]
  if (!s?.durationMs) return ''
  return `${(s.durationMs / 1000).toFixed(1)}s`
}
</script>
