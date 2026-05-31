<script setup lang="ts">
import { ref, watch } from 'vue'
import { NModal, NCard, NText, NButton, NSpace, NAlert, useMessage } from 'naive-ui'

const props = defineProps<{
  show: { id: string; rawKey: string } | null
}>()
const emit = defineEmits<{ 'update:show': [v: null] }>()

const message = useMessage()
const visible = ref(false)

watch(() => props.show, (val) => {
  visible.value = val != null
})

async function copyKey() {
  if (!props.show?.rawKey) return
  try {
    await navigator.clipboard.writeText(props.show.rawKey)
    message.success('已复制到剪贴板')
  } catch {
    message.error('复制失败，请手动选中复制')
  }
}

function close() {
  emit('update:show', null)
}
</script>

<template>
  <NModal :show="visible" @update:show="close" style="width: 520px">
    <NCard title="一次性查看 Auth Key" :bordered="false" size="huge">
      <NAlert type="warning" style="margin-bottom: 16px">
        <strong>请立即复制保存</strong>——关闭此窗口后将无法再次查看此密钥。
      </NAlert>

      <div
        style="
          background: #1a1a1a;
          color: #4ade80;
          font-family: monospace;
          font-size: 13px;
          padding: 16px;
          border-radius: 6px;
          word-break: break-all;
          user-select: all;
          margin-bottom: 16px;
        "
      >
        {{ show?.rawKey }}
      </div>

      <template #footer>
        <NSpace justify="end">
          <NButton type="primary" @click="copyKey">复制密钥</NButton>
          <NButton @click="close">已保存，关闭</NButton>
        </NSpace>
      </template>
    </NCard>
  </NModal>
</template>
