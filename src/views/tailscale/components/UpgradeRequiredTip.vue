<script setup lang="ts">
import { NAlert } from 'naive-ui'

defineProps<{
  message?: string
}>()
</script>

<template>
  <NAlert type="warning" :title="message || '此功能需要升级 Tailscale 账号'" style="margin-bottom: 16px">
    当前为 Personal（免费）账号，部分高级功能需要升级到 Starter / Premium 才可使用。
    请访问
    <a href="https://tailscale.com/pricing" target="_blank" rel="noopener">tailscale.com/pricing</a>
    查看升级选项。
  </NAlert>
</template>
