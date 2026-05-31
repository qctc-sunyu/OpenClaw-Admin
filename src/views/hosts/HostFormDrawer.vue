<template>
  <n-drawer v-model:show="visible" :width="520" placement="right" :trap-focus="false">
    <n-drawer-content :title="isEdit ? '编辑主机' : '新增主机'" closable>
      <n-form
        ref="formRef"
        :model="form"
        :rules="rules"
        label-placement="left"
        label-width="90"
        require-mark-placement="right-hanging"
      >
        <n-form-item label="主机名称" path="name">
          <n-input v-model:value="form.name" placeholder="便于识别的名称" />
        </n-form-item>

        <n-form-item label="IP 地址" path="ip">
          <n-input v-model:value="form.ip" placeholder="192.168.1.100" />
        </n-form-item>

        <n-form-item label="SSH 端口" path="sshPort">
          <n-input-number v-model:value="form.sshPort" :min="1" :max="65535" style="width: 100%" />
        </n-form-item>

        <n-form-item label="SSH 用户" path="sshUser">
          <n-input v-model:value="form.sshUser" placeholder="root" />
        </n-form-item>

        <n-form-item label="认证方式" path="authType">
          <n-radio-group v-model:value="form.authType">
            <n-radio value="password">密码</n-radio>
            <n-radio value="key">SSH Key</n-radio>
          </n-radio-group>
        </n-form-item>

        <n-form-item v-if="form.authType === 'password'" label="密码" path="sshPassword">
          <n-input
            v-model:value="form.sshPassword"
            type="password"
            show-password-on="click"
            :placeholder="isEdit ? '留空则保持原密码不变' : ''"
          />
        </n-form-item>

        <n-form-item v-else label="私钥内容" path="sshKey">
          <n-input
            v-model:value="form.sshKey"
            type="textarea"
            :rows="6"
            :placeholder="isEdit ? '留空则保持原私钥不变' : '-----BEGIN OPENSSH PRIVATE KEY-----\n...'"
          />
        </n-form-item>

        <n-form-item label="操作系统" path="osType">
          <n-select
            v-model:value="form.osType"
            clearable
            :options="osOptions"
            placeholder="选择或输入"
            tag
          />
        </n-form-item>

        <n-form-item label="云服务商" path="cloudProvider">
          <n-select
            v-model:value="form.cloudProvider"
            clearable
            :options="cloudOptions"
            placeholder="选择或输入"
            tag
          />
        </n-form-item>

        <n-form-item label="标签" path="tags">
          <n-dynamic-tags v-model:value="form.tags" />
        </n-form-item>

        <n-form-item label="备注" path="description">
          <n-input v-model:value="form.description" type="textarea" :rows="2" />
        </n-form-item>

        <!-- TailScale 集成区（仅新建主机时显示） -->
        <template v-if="!isEdit">
          <n-divider style="margin: 8px 0" />
          <n-collapse>
            <n-collapse-item name="tailscale">
              <template #header>
                <n-space align="center" size="small">
                  <span style="font-weight: 500">TailScale 集成</span>
                  <n-tag size="small" type="info">可选</n-tag>
                </n-space>
              </template>

              <n-form-item :show-label="false">
                <n-checkbox v-model:checked="tsForm.enabled">
                  保存后自动安装 TailScale 并加入 Tailnet
                </n-checkbox>
              </n-form-item>

              <template v-if="tsForm.enabled">
                <n-form-item label="Tags">
                  <div style="width: 100%">
                    <n-dynamic-tags v-model:value="tsForm.tags" />
                    <div style="font-size: 12px; color: #aaa; margin-top: 4px">
                      如 <code>tag:server</code>，留空则不打 tag
                    </div>
                  </div>
                </n-form-item>

                <n-form-item label="Tailscale SSH">
                  <n-checkbox v-model:checked="tsForm.enableSsh">
                    启用 Tailscale SSH（推荐，后续无需保存密码）
                  </n-checkbox>
                </n-form-item>

                <n-form-item label="sudo 策略">
                  <n-radio-group v-model:value="tsForm.sudoStrategy">
                    <n-space vertical size="small">
                      <n-radio value="root">root 用户（无需 sudo）</n-radio>
                      <n-radio value="nopasswd">已配置 NOPASSWD sudo</n-radio>
                      <n-radio value="password">输入 sudo 密码（不落盘）</n-radio>
                    </n-space>
                  </n-radio-group>
                </n-form-item>

                <n-form-item v-if="tsForm.sudoStrategy === 'password'" label="sudo 密码">
                  <n-input
                    v-model:value="tsForm.sudoPassword"
                    type="password"
                    show-password-on="click"
                    placeholder="仅用于本次安装，不会被存储"
                  />
                </n-form-item>
              </template>
            </n-collapse-item>
          </n-collapse>
        </template>
      </n-form>

      <template #footer>
        <n-space justify="end">
          <n-button @click="visible = false">取消</n-button>
          <n-button
            v-if="!isEdit && tsForm.enabled"
            type="success"
            :loading="submitting"
            @click="handleSubmitAndInstall"
          >
            保存并安装 TailScale
          </n-button>
          <n-button type="primary" :loading="submitting" @click="handleSubmit">
            {{ isEdit ? '保存' : '创建' }}
          </n-button>
        </n-space>
      </template>
    </n-drawer-content>
  </n-drawer>

  <!-- SSH 安装进度抽屉（保存并安装时自动打开） -->
  <ProvisionSshDrawer ref="sshDrawerRef" @done="onSshDone" />
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import {
  NDrawer, NDrawerContent, NForm, NFormItem, NInput, NInputNumber,
  NButton, NSpace, NRadioGroup, NRadio, NSelect, NDynamicTags,
  NCollapse, NCollapseItem, NCheckbox, NTag, NDivider,
  useMessage, type FormInst, type FormRules,
} from 'naive-ui'
import { useHostStore } from '@/stores/host'
import { fetchHost } from '@/api/hosts'
import { useAuthStore } from '@/stores/auth'
import type { HostRecord, HostFormData } from '@/api/types'
import ProvisionSshDrawer from '@/views/tailscale/components/ProvisionSshDrawer.vue'

const props = defineProps<{ hostId?: string }>()
const emit = defineEmits<{ saved: [host: HostRecord] }>()

const visible = defineModel<boolean>('show', { default: false })

const hostStore = useHostStore()
const authStore = useAuthStore()
const message = useMessage()
const formRef = ref<FormInst | null>(null)
const submitting = ref(false)
const isEdit = computed(() => !!props.hostId)

// TailScale 集成表单状态
const sshDrawerRef = ref<InstanceType<typeof ProvisionSshDrawer> | null>(null)
const tsForm = ref({
  enabled: false,
  tags: [] as string[],
  enableSsh: true,
  sudoStrategy: 'root' as 'root' | 'nopasswd' | 'password',
  sudoPassword: '',
})

const defaultForm = (): HostFormData => ({
  name: '',
  ip: '',
  sshPort: 22,
  osType: '',
  cloudProvider: '',
  tags: [],
  description: '',
  authType: 'password',
  sshUser: 'root',
  sshPassword: '',
  sshKey: '',
})

const form = ref<HostFormData>(defaultForm())

const rules: FormRules = {
  name: [{ required: true, message: '请输入主机名称', trigger: 'blur' }],
  ip: [{ required: true, message: '请输入 IP 地址', trigger: 'blur' }],
  sshPort: [{ required: true, type: 'number', message: '请输入端口号', trigger: 'blur' }],
}

const osOptions = [
  { label: 'Ubuntu', value: 'Ubuntu' },
  { label: 'Debian', value: 'Debian' },
  { label: 'CentOS', value: 'CentOS' },
  { label: 'Rocky Linux', value: 'Rocky Linux' },
  { label: 'Alpine', value: 'Alpine' },
  { label: 'macOS', value: 'macOS' },
  { label: 'Windows', value: 'Windows' },
]

const cloudOptions = [
  { label: '阿里云', value: '阿里云' },
  { label: '腾讯云', value: '腾讯云' },
  { label: '华为云', value: '华为云' },
  { label: 'AWS', value: 'AWS' },
  { label: 'GCP', value: 'GCP' },
  { label: 'Azure', value: 'Azure' },
  { label: '自建', value: '自建' },
]

watch(
  () => visible.value,
  async (val) => {
    if (!val) return
    form.value = defaultForm()
    tsForm.value = { enabled: false, tags: [], enableSsh: true, sudoStrategy: 'root', sudoPassword: '' }
    if (props.hostId) {
      try {
        const host = await fetchHost(props.hostId)
        form.value = {
          name: host.name,
          ip: host.ip,
          sshPort: host.sshPort,
          osType: host.osType || '',
          cloudProvider: host.cloudProvider || '',
          tags: host.tags,
          description: host.description || '',
          authType: host.authType,
          sshUser: host.sshUser || 'root',
          sshPassword: '',
          sshKey: '',
        }
      } catch (err) {
        message.error(`加载主机信息失败: ${err instanceof Error ? err.message : String(err)}`)
      }
    }
  }
)

async function handleSubmit() {
  try {
    await formRef.value?.validate()
  } catch {
    return
  }

  submitting.value = true
  try {
    let host: HostRecord
    if (props.hostId) {
      host = await hostStore.editHost(props.hostId, form.value)
      message.success('主机已更新')
    } else {
      host = await hostStore.addHost(form.value)
      message.success('主机已创建')
    }
    visible.value = false
    emit('saved', host)
  } catch (err) {
    message.error(err instanceof Error ? err.message : String(err))
  } finally {
    submitting.value = false
  }
}

/** 保存并安装 TailScale（方式 A） */
async function handleSubmitAndInstall() {
  try {
    await formRef.value?.validate()
  } catch {
    return
  }

  submitting.value = true
  let host: HostRecord | null = null
  try {
    // 1. 先创建主机记录
    host = await hostStore.addHost(form.value)
    message.success('主机已创建，正在启动 TailScale 安装...')
    visible.value = false
    emit('saved', host)

    // 2. 调 provision/ssh 接口，获取 sessionId
    const token = authStore.getToken()
    const res = await fetch('/api/tailscale/provision/ssh', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({
        hostId: host.id,
        tags: tsForm.value.tags,
        enableSsh: tsForm.value.enableSsh,
        sudoStrategy: tsForm.value.sudoStrategy,
        // sudoPassword 仅在 strategy=password 时传递，不落盘
        ...(tsForm.value.sudoStrategy === 'password' ? { sudoPassword: tsForm.value.sudoPassword } : {}),
      }),
    })
    const json = await res.json()
    if (!json.success) throw new Error(json.error || '启动安装失败')

    // 3. 打开安装日志抽屉
    sshDrawerRef.value?.open(json.data.sessionId)

    // 清空 sudo 密码（请求结束后立即清理内存）
    tsForm.value.sudoPassword = ''

  } catch (err) {
    message.error(err instanceof Error ? err.message : String(err))
    tsForm.value.sudoPassword = ''
  } finally {
    submitting.value = false
  }
}

function onSshDone(result: { deviceId?: string; tailscaleIp?: string }) {
  message.success(`TailScale 安装成功！IP：${result.tailscaleIp || '-'}`)
}
</script>
