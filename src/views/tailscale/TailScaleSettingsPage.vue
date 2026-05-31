<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import {
  NCard, NForm, NFormItem, NInput, NButton, NSpace, NResult,
  NDescriptions, NDescriptionsItem, NSteps, NStep, NDivider,
  NPopconfirm, useMessage,
} from 'naive-ui'
import { useTailscaleStore } from '@/stores/tailscale'
import ConceptHintCard from './components/ConceptHintCard.vue'

const store = useTailscaleStore()
const router = useRouter()
const message = useMessage()

const currentStep = ref(0)
const loading = ref(false)
const verifying = ref(false)
const form = ref({ tailnet: '', apiKey: '', baseUrl: 'https://api.tailscale.com' })

onMounted(async () => {
  await store.fetchAccount()
})

async function handleSave() {
  if (!form.value.tailnet.trim() || !form.value.apiKey.trim()) {
    message.warning('Tailnet 和 API Key 不能为空')
    return
  }
  loading.value = true
  try {
    await store.saveAccount({
      tailnet: form.value.tailnet.trim(),
      apiKey: form.value.apiKey.trim(),
      baseUrl: form.value.baseUrl.trim() || 'https://api.tailscale.com',
    })
    message.success('配置保存成功，凭证已验证')
    currentStep.value = 2
  } catch (err: unknown) {
    const e = err as Error & { code?: string }
    if (e.code === 'invalid-api-key') message.error('API Key 无效，请检查后重试')
    else if (e.code === 'tailnet-not-found') message.error('Tailnet 不存在，请确认名称')
    else message.error(e.message || '保存失败')
  } finally {
    loading.value = false
  }
}

async function handleVerify() {
  verifying.value = true
  try {
    await store.verifyAccount()
    message.success('凭证验证通过')
  } catch (err: unknown) {
    message.error((err as Error).message || '验证失败')
  } finally {
    verifying.value = false
  }
}

async function handleDelete() {
  await store.removeAccount()
  form.value = { tailnet: '', apiKey: '', baseUrl: 'https://api.tailscale.com' }
  currentStep.value = 0
  message.success('配置已清空')
}
</script>

<template>
  <div style="max-width: 640px; margin: 0 auto; padding: 24px">
    <ConceptHintCard title="什么是 Tailnet？如何获取 API Key？" storage-key="settings">
      <p><strong>Tailnet</strong> 是你的 Tailscale 私有网络标识。<strong>推荐直接填 <code>-</code></strong>，
        表示使用当前 API Key 所属的 Tailnet，无需查找具体 ID。</p>
      <p>如需填写具体值：登录 <a href="https://login.tailscale.com/admin/settings/general" target="_blank" rel="noopener">
        Tailscale Admin</a> → Settings → General → "Tailnet ID"。</p>
      <p><strong>API Key</strong>：在 <a href="https://login.tailscale.com/admin/settings/keys" target="_blank" rel="noopener">
        Settings → Keys</a> 中点 "Generate access token"，有效期最长 90 天。</p>
    </ConceptHintCard>

    <!-- 已配置 -->
    <NCard v-if="store.account" title="当前 Tailscale 配置">
      <NDescriptions :column="1" label-placement="left" bordered>
        <NDescriptionsItem label="Tailnet">{{ store.account.tailnet }}</NDescriptionsItem>
        <NDescriptionsItem label="API Key">{{ store.account.apiKeyHint || '(已设置)' }}</NDescriptionsItem>
        <NDescriptionsItem label="账号类型">{{ store.account.accountType }}</NDescriptionsItem>
        <NDescriptionsItem label="上次验证">
          {{ store.account.verifiedAt
            ? new Date(store.account.verifiedAt).toLocaleString('zh-CN')
            : '未验证' }}
        </NDescriptionsItem>
      </NDescriptions>

      <NDivider />

      <NSpace>
        <NButton :loading="verifying" @click="handleVerify">重新验证</NButton>
        <NPopconfirm @positive-click="handleDelete">
          <template #trigger>
            <NButton type="error" ghost>清空配置</NButton>
          </template>
          确定要清空 Tailscale 配置吗？此操作不可撤销。
        </NPopconfirm>
      </NSpace>
    </NCard>

    <!-- 未配置：三步引导 -->
    <NCard v-else title="配置 Tailscale 账号">
      <NSteps :current="currentStep" style="margin-bottom: 24px">
        <NStep title="填写 Tailnet" />
        <NStep title="填写 API Key" />
        <NStep title="验证" />
      </NSteps>

      <template v-if="currentStep < 2">
        <NForm :model="form" label-placement="top">
          <NFormItem label="Tailnet 名称" required>
            <NInput
              v-model:value="form.tailnet"
              placeholder="推荐填 - (自动使用 API Key 所属 Tailnet)"
              @focus="currentStep = 0"
            />
          </NFormItem>
          <NFormItem label="API Key" required>
            <NInput
              v-model:value="form.apiKey"
              type="password"
              placeholder="tskey-api-xxxxxxxx..."
              show-password-on="click"
              @focus="currentStep = 1"
            />
          </NFormItem>
          <NFormItem label="API Base URL（可选，默认官方）">
            <NInput v-model:value="form.baseUrl" placeholder="https://api.tailscale.com" />
          </NFormItem>
        </NForm>
        <NButton type="primary" :loading="loading" block @click="handleSave">
          保存并验证
        </NButton>
      </template>

      <NResult
        v-else
        status="success"
        title="配置成功！"
        description="Tailscale 账号已配置并验证通过"
      >
        <template #footer>
          <NButton type="primary" @click="$router.push({ name: 'TailScaleOverview' })">
            前往网络概览
          </NButton>
        </template>
      </NResult>
    </NCard>
  </div>
</template>
