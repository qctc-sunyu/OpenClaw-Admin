<template>
  <div class="instance-logs" style="display:flex;gap:16px;height:500px">
    <!-- 左侧部署历史列表 -->
    <div style="width:280px;flex-shrink:0;overflow-y:auto">
      <n-list>
        <n-list-item
          v-for="dep in deployments"
          :key="dep.id"
          :class="{ 'selected': selectedId === dep.id }"
          style="cursor:pointer;padding:8px"
          @click="selectDeployment(dep.id)"
        >
          <n-space vertical :size="2">
            <n-space align="center" :size="4">
              <n-tag
                :type="dep.status === 'success' ? 'success' : (dep.status === 'failed' || dep.status === 'cancelled') ? 'error' : 'info'"
                size="small"
              >
                {{ dep.status }}
              </n-tag>
              <n-text style="font-size:12px">{{ dep.kind }}</n-text>
            </n-space>
            <n-text depth="3" style="font-size:11px">{{ formatTime(dep.startedAt) }}</n-text>
          </n-space>
        </n-list-item>
      </n-list>
    </div>

    <!-- 右侧日志输出区 -->
    <div style="flex:1;overflow-y:auto;background:#1e1e1e;border-radius:8px;padding:12px;font-family:monospace;font-size:12px;color:#d4d4d4">
      <div
        v-for="(evt, i) in logEvents"
        :key="i"
        :class="['log-line', `log-${evt.stream}`]"
      >{{ evt.content }}</div>
      <n-empty v-if="!logEvents.length && selectedId" description="无日志" />
      <n-empty v-if="!selectedId" description="选择左侧记录查看日志" :show-icon="false" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { NList, NListItem, NSpace, NText, NTag, NEmpty } from 'naive-ui'
import { useOpenClawInstanceStore } from '@/stores/openclawInstance'
import { openclawInstancesApi } from '@/api/openclaw-instances'
import type { Deployment, DeploymentEvent } from '@/api/types/openclaw-instance'

const props = defineProps<{ instanceId: string }>()
const store = useOpenClawInstanceStore()

const deployments = ref<Deployment[]>([])
const selectedId = ref<string | null>(null)
const logEvents = ref<DeploymentEvent[]>([])

/** 加载部署历史列表 */
async function load() {
  const data = await store.loadDeployments(props.instanceId)
  deployments.value = data.items || []
}

/** 选中某次部署并加载其日志事件 */
async function selectDeployment(id: string) {
  selectedId.value = id
  const data = await openclawInstancesApi.listEvents(id, { limit: 5000 })
  logEvents.value = data.items || []
}

/** 将 ISO 时间字符串格式化为本地时间 */
function formatTime(iso: string): string {
  return new Date(iso).toLocaleString('zh-CN', { hour12: false })
}

onMounted(load)
</script>

<style scoped>
.selected {
  background: var(--n-color-modal);
  border-radius: 4px;
}
.log-line {
  white-space: pre-wrap;
  word-break: break-all;
  line-height: 1.5;
}
.log-stderr {
  color: #f14c4c;
}
</style>
