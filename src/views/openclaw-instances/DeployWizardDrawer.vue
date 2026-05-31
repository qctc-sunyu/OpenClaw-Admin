<template>
  <n-drawer v-model:show="show" :width="640" placement="right">
    <n-drawer-content title="部署 OpenClaw 实例" closable>
      <n-steps :current="step" size="small" style="margin-bottom: 24px">
        <n-step title="选主机" />
        <n-step title="安装参数" />
        <n-step title="Gateway" />
        <n-step title="模型 & Auth" />
      </n-steps>

      <!-- Step 1: 选主机 -->
      <div v-if="step === 1">
        <n-spin :show="hostsLoading">
          <n-empty
            v-if="!hostsLoading && availableHosts.length === 0"
            description="暂无主机，请先在「主机管理」中添加主机"
            :show-icon="false"
            style="padding: 24px 0"
          />
          <div v-else class="host-grid">
            <div
              v-for="h in availableHosts"
              :key="h.id"
              :class="['host-card', { selected: form.hostId === h.id, disabled: h.disabled }]"
              :title="h.disabledReason || ''"
              @click="h.disabled ? undefined : selectHost(h)"
            >
              <n-space align="center" justify="space-between">
                <n-space vertical :size="2">
                  <strong>{{ h.name }}</strong>
                  <n-text depth="3" style="font-size:12px">{{ h.tailscaleIp || h.ip }}</n-text>
                </n-space>
                <n-space :size="4">
                  <n-tag v-if="h.hasInstance" size="small" type="warning" :bordered="false">已部署</n-tag>
                  <n-tag v-else-if="!h.tailscaleOnline || !h.tailscaleIp" size="small" type="error" :bordered="false">TailScale 未接入</n-tag>
                  <n-tag v-else size="small" type="success" round :bordered="false">可部署</n-tag>
                </n-space>
              </n-space>
              <n-text v-if="h.disabledReason && h.disabled" depth="3" style="font-size:11px;margin-top:4px;display:block">
                {{ h.disabledReason }}
              </n-text>
            </div>
          </div>
        </n-spin>
      </div>

      <!-- Step 2: 安装参数 -->
      <n-form v-if="step === 2" :model="form" label-placement="left" label-width="100">
        <n-form-item label="实例名称">
          <n-input v-model:value="form.instanceName" placeholder="如 home-server-openclaw" />
        </n-form-item>
        <n-form-item label="版本通道">
          <n-radio-group v-model:value="form.channel">
            <n-radio value="stable">stable（稳定）</n-radio>
            <n-radio value="beta">beta</n-radio>
            <n-radio value="dev">dev（main分支）</n-radio>
          </n-radio-group>
        </n-form-item>
        <n-form-item label="精确版本">
          <n-select
            v-model:value="form.requestedVersion"
            :options="versionOptions"
            :loading="versionsLoading"
            filterable
            tag
            clearable
            placeholder="留空使用通道默认（可搜索或手动输入）"
            :consistent-menu-width="false"
          />
        </n-form-item>
        <n-form-item label="安装方式">
          <n-radio-group v-model:value="form.installMethod">
            <n-radio value="npm">npm（推荐）</n-radio>
            <n-radio value="git">git checkout</n-radio>
          </n-radio-group>
        </n-form-item>
      </n-form>

      <!-- Step 3: Gateway 配置 -->
      <n-form v-if="step === 3" :model="form" label-placement="left" label-width="100">
        <n-form-item label="端口">
          <n-input-number v-model:value="form.gatewayPort" :min="1" :max="65535" />
        </n-form-item>
        <n-form-item label="绑定">
          <n-radio-group v-model:value="form.gatewayBind">
            <n-radio value="tailnet">tailnet（推荐）</n-radio>
            <n-radio value="loopback">loopback</n-radio>
            <n-radio value="lan">lan</n-radio>
          </n-radio-group>
        </n-form-item>
        <n-form-item label="认证模式">
          <n-radio-group v-model:value="form.gatewayAuthMode">
            <n-radio value="token">token（推荐）</n-radio>
            <n-radio value="password">password</n-radio>
            <n-radio value="none">none</n-radio>
          </n-radio-group>
        </n-form-item>
        <n-form-item label="Gateway Token">
          <n-input-group>
            <n-input v-model:value="form.gatewayToken" type="password" show-password-on="click" placeholder="留空自动生成" />
            <n-button @click="form.gatewayToken = genToken()">生成</n-button>
          </n-input-group>
        </n-form-item>
        <n-form-item label="TailScale 暴露">
          <n-radio-group v-model:value="form.tailscaleServe">
            <n-radio value="off">off</n-radio>
            <n-radio value="serve">serve</n-radio>
            <n-radio value="funnel">funnel</n-radio>
          </n-radio-group>
        </n-form-item>
        <n-form-item label="daemon 运行时">
          <n-radio-group v-model:value="form.daemonRuntime">
            <n-radio value="node">node（推荐）</n-radio>
            <n-radio value="bun">bun</n-radio>
          </n-radio-group>
        </n-form-item>
      </n-form>

      <!-- Step 4: Auth & 模型 -->
      <n-form v-if="step === 4" :model="form" label-placement="left" label-width="100">
        <n-form-item label="Provider">
          <n-select v-model:value="form.authChoice" :options="providerOptions" @update:value="onProviderChange" />
        </n-form-item>
        <n-form-item v-if="showApiKey" :label="apiKeyLabel">
          <n-input v-model:value="providerKey" type="password" show-password-on="click" placeholder="输入 API Key" />
        </n-form-item>
        <template v-if="form.authChoice === 'custom-api-key'">
          <n-form-item label="Base URL">
            <n-input v-model:value="form.customBaseUrl" placeholder="https://llm.example.com/v1" />
          </n-form-item>
          <n-form-item label="Model ID">
            <n-input v-model:value="form.customModelId" placeholder="foo-large" />
          </n-form-item>
          <n-form-item label="API Key">
            <n-input v-model:value="form.customApiKey" type="password" show-password-on="click" />
          </n-form-item>
          <n-form-item label="兼容性">
            <n-radio-group v-model:value="form.customCompatibility">
              <n-radio value="openai">OpenAI 兼容</n-radio>
              <n-radio value="anthropic">Anthropic 兼容</n-radio>
            </n-radio-group>
          </n-form-item>
        </template>
        <n-form-item label="默认模型">
          <n-input v-model:value="form.modelDefault" :placeholder="defaultModelPlaceholder" />
        </n-form-item>
      </n-form>

      <template #footer>
        <n-space justify="space-between">
          <n-button v-if="step > 1" @click="step--">上一步</n-button>
          <div v-else />
          <n-space>
            <n-button @click="show = false">取消</n-button>
            <n-button v-if="step < 4" type="primary" :disabled="!canNext" @click="step++">下一步</n-button>
            <n-button v-else type="primary" :loading="deploying" @click="doDeploy">开始部署</n-button>
          </n-space>
        </n-space>
      </template>
    </n-drawer-content>
  </n-drawer>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted } from 'vue'
import {
  NDrawer, NDrawerContent, NSteps, NStep, NForm, NFormItem,
  NInput, NInputGroup, NInputNumber, NRadioGroup, NRadio,
  NSelect, NSpace, NText, NTag, NButton, NSpin, useMessage,
} from 'naive-ui'
import { useOpenClawInstanceStore } from '@/stores/openclawInstance'
import { useAuthStore } from '@/stores/auth'
import { openclawInstancesApi } from '@/api/openclaw-instances'
import type {
  AuthChoice, OcChannel, GatewayBind, GatewayAuthMode, TailScaleServe, DaemonRuntime,
} from '@/api/types/openclaw-instance'

const show = defineModel<boolean>('show', { default: false })
const emit = defineEmits<{ deployed: [instanceId: string, sseSession: string] }>()

const store = useOpenClawInstanceStore()
const authStore = useAuthStore()
const message = useMessage()

const step = ref(1)
const deploying = ref(false)
const hostsLoading = ref(false)
const availableHosts = ref<any[]>([])

// ── npm 版本列表 ──────────────────────────────────────────────────
const versionsLoading = ref(false)
const allVersions = ref<Array<{ version: string; channel: string; publishedAt: string | null }>>([])
const distTags = ref<Record<string, string>>({})

/** 按当前选定通道过滤并构造 NSelect options（分组） */
const versionOptions = computed(() => {
  const channel = form.value.channel
  const filtered = channel === 'dev'
    ? allVersions.value   // dev 通道显示全部（供参考）
    : allVersions.value.filter(v => v.channel === channel || v.channel === 'stable')

  // 按 channel 分组
  const groups: Record<string, typeof filtered> = {}
  for (const v of filtered) {
    if (!groups[v.channel]) groups[v.channel] = []
    groups[v.channel]!.push(v)
  }

  const labelMap: Record<string, string> = { stable: '稳定版', beta: 'Beta', dev: '开发版' }
  return Object.entries(groups).map(([ch, versions]) => ({
    type: 'group',
    label: `${labelMap[ch] || ch}${distTags.value[ch === 'stable' ? 'latest' : ch] === versions[0]?.version ? ' (最新)' : ''}`,
    key: ch,
    children: versions.map(v => ({
      label: v.version + (v.publishedAt ? `  ${new Date(v.publishedAt).toLocaleDateString('zh-CN')}` : ''),
      value: v.version,
    })),
  }))
})

async function loadVersions(force = false) {
  if (versionsLoading.value) return
  if (!force && allVersions.value.length > 0) return
  versionsLoading.value = true
  try {
    const data = await openclawInstancesApi.getVersions() as any
    allVersions.value = data?.items || []
    distTags.value = data?.distTags || {}
  } catch {
    // 静默失败，降级为手动输入
  } finally {
    versionsLoading.value = false
  }
}

// 切换通道时清空已填写的精确版本
// ⚠️ 必须放在 form 声明之后，否则 watch getter 立即执行时触发 TDZ 错误

/** API Key 等敏感字段单独维护，提交后立即清空 */
const providerKey = ref('')

const form = ref({
  hostId: '',
  instanceName: '',
  installMethod: 'npm' as 'npm' | 'git',
  channel: 'stable' as OcChannel,
  requestedVersion: '',
  gatewayPort: 18789,
  gatewayBind: 'tailnet' as GatewayBind,
  gatewayAuthMode: 'token' as GatewayAuthMode,
  gatewayToken: '',
  tailscaleServe: 'off' as TailScaleServe,
  daemonRuntime: 'node' as DaemonRuntime,
  authChoice: 'apiKey' as AuthChoice,
  customBaseUrl: '',
  customModelId: '',
  customApiKey: '',
  customCompatibility: 'openai' as 'openai' | 'anthropic',
  modelDefault: '',
})

watch(() => form.value.channel, () => {
  form.value.requestedVersion = ''
})

const providerOptions = [
  { label: 'Anthropic API Key', value: 'apiKey' },
  { label: 'OpenAI API Key', value: 'openai-api-key' },
  { label: 'Gemini', value: 'gemini-api-key' },
  { label: 'Z.AI', value: 'zai-coding-global' },
  { label: 'Moonshot', value: 'moonshot-api-key' },
  { label: 'Mistral', value: 'mistral-api-key' },
  { label: 'Custom Provider', value: 'custom-api-key' },
  { label: 'Ollama', value: 'ollama' },
  { label: 'Skip', value: 'skip' },
]

/** provider 与默认模型的映射关系 */
const defaultModelMap: Record<string, string> = {
  'apiKey': 'claude-sonnet-4-6',
  'openai-api-key': 'openai/gpt-4o',
  'gemini-api-key': 'gemini/gemini-2.5-pro',
}

const showApiKey = computed(() =>
  !['custom-api-key', 'ollama', 'skip'].includes(form.value.authChoice)
)

const apiKeyLabel = computed(() =>
  form.value.authChoice === 'apiKey' ? 'Anthropic Key' : 'API Key'
)

const defaultModelPlaceholder = computed(() =>
  defaultModelMap[form.value.authChoice] || '留空使用 provider 默认'
)

/** 当前步骤是否可进入下一步 */
const canNext = computed(() => {
  if (step.value === 1) {
    if (!form.value.hostId) return false
    const selected = availableHosts.value.find(h => h.id === form.value.hostId)
    return !!selected && !selected.disabled
  }
  if (step.value === 2) return !!form.value.instanceName
  return true
})

/** 生成随机 64 位十六进制 token */
function genToken(): string {
  const arr = new Uint8Array(32)
  window.crypto.getRandomValues(arr)
  return Array.from(arr).map(b => b.toString(16).padStart(2, '0')).join('')
}

/** 选中主机并自动填充实例名称建议 */
function selectHost(h: any) {
  form.value.hostId = h.id
  if (!form.value.instanceName) form.value.instanceName = h.name + '-openclaw'
}

/** provider 变更时同步更新默认模型建议 */
function onProviderChange(v: string) {
  form.value.modelDefault = defaultModelMap[v] || ''
}

/** 加载所有主机，标注是否可部署 */
async function loadHosts() {
  hostsLoading.value = true
  try {
    const token = authStore.getToken()
    const res = await fetch('/api/hosts?pageSize=200', {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
    const data = await res.json()
    // hosts API 返回 { success, data: { items, total } }
    const items = data?.data?.items || data?.items || []
    const existingInstances = store.instances
    availableHosts.value = items.map((h: any) => {
      const hasInstance = existingInstances.some(
        i => i.hostId === h.id && ['deploying', 'running'].includes(i.status),
      )
      let disabled = false
      let disabledReason = ''
      if (hasInstance) {
        disabled = true
        disabledReason = '该主机已有活跃 OpenClaw 实例'
      } else if (!h.tailscaleDeviceId) {
        disabled = true
        disabledReason = '未接入 TailScale，请先在主机详情 TailScale 标签页完成接入'
      } else if (!h.tailscaleOnline) {
        disabled = true
        disabledReason = 'TailScale 当前离线，请等待设备上线后再部署'
      } else if (!h.tailscaleIp) {
        disabled = true
        disabledReason = '未获取到 TailScale IP'
      }
      return { ...h, hasInstance, disabled, disabledReason }
    })
  } catch (err) {
    console.warn('[DeployWizard] loadHosts error:', err)
  } finally {
    hostsLoading.value = false
  }
}

/** 构建 auth payload 并发起部署请求 */
async function doDeploy() {
  deploying.value = true
  try {
    const choice = form.value.authChoice
    const authPayload: any = { choice }
    if (choice === 'apiKey') authPayload.anthropicApiKey = providerKey.value
    else if (choice === 'openai-api-key') authPayload.openaiApiKey = providerKey.value
    else if (choice === 'gemini-api-key') authPayload.geminiApiKey = providerKey.value
    else if (choice.startsWith('zai')) authPayload.zaiApiKey = providerKey.value
    else if (choice === 'moonshot-api-key') authPayload.moonshotApiKey = providerKey.value
    else if (choice === 'mistral-api-key') authPayload.mistralApiKey = providerKey.value
    else if (choice === 'custom-api-key') {
      authPayload.custom = {
        baseUrl: form.value.customBaseUrl,
        modelId: form.value.customModelId,
        apiKey: form.value.customApiKey,
        compatibility: form.value.customCompatibility,
      }
    }

    const result = await store.deploy({
      hostId: form.value.hostId,
      instanceName: form.value.instanceName,
      installMethod: form.value.installMethod,
      channel: form.value.channel,
      requestedVersion: form.value.requestedVersion || null,
      gatewayPort: form.value.gatewayPort,
      gatewayBind: form.value.gatewayBind,
      gatewayAuthMode: form.value.gatewayAuthMode,
      gatewayToken: form.value.gatewayToken || null,
      tailscaleServe: form.value.tailscaleServe,
      daemonRuntime: form.value.daemonRuntime,
      installDaemon: true,
      auth: authPayload,
      modelDefault: form.value.modelDefault || null,
    })

    // 部署请求成功后立即清空所有敏感字段
    providerKey.value = ''
    form.value.customApiKey = ''
    form.value.gatewayToken = ''

    show.value = false
    emit('deployed', result.instanceId, result.sseSession)
  } catch (err) {
    message.error(err instanceof Error ? err.message : String(err))
  } finally {
    deploying.value = false
  }
}

onMounted(async () => {
  try {
    await store.loadList()
    await loadHosts()
  } catch (err) {
    console.warn('[DeployWizard] onMounted error:', err)
  }
  loadVersions()
})
</script>

<style scoped>
.host-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}
.host-card {
  border: 1px solid var(--n-border-color);
  border-radius: 8px;
  padding: 12px;
  cursor: pointer;
  transition: border-color 0.2s;
}
.host-card.selected {
  border-color: var(--n-primary-color);
  background: color-mix(in srgb, var(--n-primary-color) 10%, transparent);
}
.host-card.disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
</style>
