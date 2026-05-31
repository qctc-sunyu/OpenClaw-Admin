<template>
  <div class="instance-config">
    <n-card size="small">
      <template #header-extra>
        <n-space>
          <n-button size="small" :loading="loading" @click="fetchConfig">刷新</n-button>
          <n-button size="small" :loading="doctoring" @click="runDoctor(false)">诊断</n-button>
          <n-button size="small" type="primary" :loading="fixing" @click="runDoctor(true)">自动修复</n-button>
        </n-space>
      </template>
      <n-spin :show="loading">
        <n-code v-if="configText" :code="configText" language="json" style="max-height:400px;overflow:auto" />
        <n-empty v-else description="点击刷新获取配置" :show-icon="false" />
      </n-spin>
    </n-card>

    <!-- 诊断结果展示 -->
    <div v-if="doctorResult" style="margin-top:12px">
      <n-alert :type="doctorResult.ok ? 'success' : 'warning'" :title="doctorResult.ok ? '诊断通过' : '发现问题'">
        <n-code :code="doctorResult.output" style="max-height:200px;overflow:auto" />
      </n-alert>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { NCard, NCode, NEmpty, NSpin, NSpace, NButton, NAlert, useMessage } from 'naive-ui'
import { useOpenClawInstanceStore } from '@/stores/openclawInstance'

const props = defineProps<{ instanceId: string }>()
const store = useOpenClawInstanceStore()
const message = useMessage()

const loading = ref(false)
/** JSON 格式的实例健康/配置信息 */
const configText = ref('')
const doctoring = ref(false)
const fixing = ref(false)
/** 诊断结果：ok 表示通过，output 为输出文本 */
const doctorResult = ref<{ ok: boolean; output: string } | null>(null)

/** 获取实例健康状态并展示为 JSON */
async function fetchConfig() {
  loading.value = true
  try {
    const result = await store.runAction(props.instanceId, 'health', {}) as any
    configText.value = JSON.stringify(result.raw || result, null, 2)
  } catch (err) {
    message.error(err instanceof Error ? err.message : String(err))
  } finally {
    loading.value = false
  }
}

/**
 * 运行 openclaw doctor 诊断
 * @param fix 是否同时自动修复发现的问题
 */
async function runDoctor(fix: boolean) {
  if (fix) fixing.value = true
  else doctoring.value = true
  try {
    const result = await store.runAction(props.instanceId, 'doctor', { fix }) as any
    doctorResult.value = {
      ok: result.ok !== false,
      output: result.stdout || JSON.stringify(result),
    }
  } catch (err) {
    message.error(err instanceof Error ? err.message : String(err))
  } finally {
    doctoring.value = false
    fixing.value = false
  }
}
</script>
