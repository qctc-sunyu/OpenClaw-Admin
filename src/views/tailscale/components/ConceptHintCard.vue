<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { NAlert, NButton } from 'naive-ui'

const props = defineProps<{
  title: string
  storageKey: string
}>()

const visible = ref(true)
const collapsed = ref(false)

onMounted(() => {
  const val = localStorage.getItem(`ts-hint-${props.storageKey}`)
  if (val === 'hidden') visible.value = false
  else if (val === 'collapsed') collapsed.value = true
})

function dismiss() {
  visible.value = false
  localStorage.setItem(`ts-hint-${props.storageKey}`, 'hidden')
}

function toggle() {
  collapsed.value = !collapsed.value
  localStorage.setItem(`ts-hint-${props.storageKey}`, collapsed.value ? 'collapsed' : 'open')
}
</script>

<template>
  <NAlert
    v-if="visible"
    type="info"
    style="margin-bottom: 16px"
  >
    <template #header>
      <div style="display: flex; justify-content: space-between; align-items: center; width: 100%">
        <span style="font-weight: 500">{{ title }}</span>
        <div style="display: flex; gap: 8px">
          <NButton text size="tiny" @click="toggle">{{ collapsed ? '展开' : '收起' }}</NButton>
          <NButton text size="tiny" @click="dismiss">不再显示</NButton>
        </div>
      </div>
    </template>
    <template v-if="!collapsed">
      <slot />
    </template>
  </NAlert>
</template>
