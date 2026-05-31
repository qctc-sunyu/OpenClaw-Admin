<script setup lang="ts">
import { ref } from 'vue'
import {
  NDrawer, NDrawerContent, NForm, NFormItem, NInput, NSwitch,
  NSelect, NButton, NSpace, NDynamicTags, useMessage,
} from 'naive-ui'
import { createAuthKey } from '@/api/tailscale'

const props = defineProps<{ show: boolean }>()
const emit = defineEmits<{
  'update:show': [v: boolean]
  'created': [data: { id: string; rawKey: string }]
}>()

const message = useMessage()
const loading = ref(false)

const form = ref({
  description: '',
  reusable: false,
  ephemeral: false,
  preauthorized: true,
  tags: [] as string[],
  expirySeconds: 86400,
})

const expiryOptions = [
  { label: '1 小时', value: 3600 },
  { label: '1 天', value: 86400 },
  { label: '7 天', value: 604800 },
  { label: '30 天', value: 2592000 },
  { label: '90 天', value: 7776000 },
]

async function handleSubmit() {
  loading.value = true
  try {
    const result = await createAuthKey({ ...form.value })
    emit('created', { id: result.id, rawKey: result.rawKey })
    emit('update:show', false)
    message.success('Auth Key 创建成功')
    resetForm()
  } catch (err: unknown) {
    message.error((err as Error).message)
  } finally {
    loading.value = false
  }
}

function resetForm() {
  form.value = {
    description: '',
    reusable: false,
    ephemeral: false,
    preauthorized: true,
    tags: [],
    expirySeconds: 86400,
  }
}
</script>

<template>
  <NDrawer :show="show" width="420" @update:show="emit('update:show', $event)">
    <NDrawerContent title="新建 Auth Key" closable>
      <NForm :model="form" label-placement="left" label-width="90">
        <NFormItem label="描述">
          <NInput
            v-model:value="form.description"
            placeholder="如：CI runner、测试环境..."
            clearable
          />
        </NFormItem>

        <NFormItem label="有效期">
          <NSelect v-model:value="form.expirySeconds" :options="expiryOptions" />
        </NFormItem>

        <NFormItem label="Tags">
          <div style="width: 100%">
            <NDynamicTags v-model:value="form.tags" />
            <div style="font-size:12px;color:#aaa;margin-top:4px">
              每个 tag 以 <code>tag:</code> 开头，如 <code>tag:server</code>
            </div>
          </div>
        </NFormItem>

        <NFormItem label="可复用">
          <NSwitch v-model:value="form.reusable" />
          <span style="margin-left:8px;font-size:12px;color:#aaa">开启后可多次使用此 Key</span>
        </NFormItem>

        <NFormItem label="临时设备">
          <NSwitch v-model:value="form.ephemeral" />
          <span style="margin-left:8px;font-size:12px;color:#aaa">设备断线后自动从 Tailnet 移除</span>
        </NFormItem>

        <NFormItem label="预授权">
          <NSwitch v-model:value="form.preauthorized" />
          <span style="margin-left:8px;font-size:12px;color:#aaa">无需管理员批准即可加入</span>
        </NFormItem>
      </NForm>

      <template #footer>
        <NSpace justify="end">
          <NButton @click="emit('update:show', false)">取消</NButton>
          <NButton type="primary" :loading="loading" @click="handleSubmit">创建</NButton>
        </NSpace>
      </template>
    </NDrawerContent>
  </NDrawer>
</template>
