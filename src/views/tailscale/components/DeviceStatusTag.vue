<script setup lang="ts">
import { NTag } from 'naive-ui'

defineProps<{
  online: boolean
  authorized?: boolean
}>()
</script>

<template>
  <NTag v-if="!authorized" type="warning" size="small" round>待批准</NTag>
  <NTag v-else-if="online" type="success" size="small" round>在线</NTag>
  <NTag v-else type="default" size="small" round>离线</NTag>
</template>
