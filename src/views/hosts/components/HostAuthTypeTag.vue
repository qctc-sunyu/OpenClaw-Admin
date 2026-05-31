<template>
  <n-tag :type="authType === 'key' ? 'info' : 'default'" size="small" :bordered="false">
    <template #icon>
      <n-icon :component="authType === 'key' ? KeyOutline : LockClosedOutline" />
    </template>
    {{ authType === 'key' ? 'SSH Key' : '密码' }}
  </n-tag>
</template>

<script setup lang="ts">
import { NTag, NIcon } from 'naive-ui'
import { KeyOutline, LockClosedOutline } from '@vicons/ionicons5'
import type { HostAuthType } from '@/api/types'

defineProps<{ authType: HostAuthType }>()
</script>
