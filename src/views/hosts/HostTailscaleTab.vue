<script setup lang="ts">
import { ref, computed } from 'vue'
import {
  NCard, NDescriptions, NDescriptionsItem, NTag, NSpace, NText,
  NButton, NRadioGroup, NRadio, NPopconfirm, NInput, useMessage, NAlert,
  NDivider, NCollapse, NCollapseItem, NCheckbox, NDynamicTags,
} from 'naive-ui'
import type { HostRecord } from '@/api/types/host'
import { useAuthStore } from '@/stores/auth'
import ProvisionSshDrawer from '@/views/tailscale/components/ProvisionSshDrawer.vue'

const props = defineProps<{ host: HostRecord }>()
const emit = defineEmits<{ refresh: [] }>()

const message = useMessage()
const authStore = useAuthStore()

const linkDeviceId = ref('')
const linking = ref(false)
const unlinking = ref(false)
const savingPreference = ref(false)
const preferredConnectIp = ref<'public' | 'tailscale'>(props.host.preferredConnectIp ?? 'public')
const connectMode = ref<'ssh' | 'tailscale_ssh'>(props.host.connectMode ?? 'ssh')

// SSH 自动安装状态
const sshDrawerRef = ref<InstanceType<typeof ProvisionSshDrawer> | null>(null)
const installingSsh = ref(false)
const sshForm = ref({
  tags: [] as string[],
  enableSsh: true,
  sudoStrategy: 'root' as 'root' | 'nopasswd' | 'password',
  sudoPassword: '',
})

const isLinked = computed(() => !!props.host.tailscaleDeviceId)

function getHeaders() {
  const token = authStore.getToken()
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  }
}

/** 通过 SSH 自动安装 TailScale 到已有主机 */
async function handleSshInstall() {
  installingSsh.value = true
  try {
    const res = await fetch('/api/tailscale/provision/ssh', {
      method: 'POST',
      headers: getHeaders(),
      body: JSON.stringify({
        hostId: props.host.id,
        tags: sshForm.value.tags,
        enableSsh: sshForm.value.enableSsh,
        sudoStrategy: sshForm.value.sudoStrategy,
        ...(sshForm.value.sudoStrategy === 'password'
          ? { sudoPassword: sshForm.value.sudoPassword }
          : {}),
      }),
    })
    const json = await res.json()
    if (!json.success) throw new Error(json.error || '启动安装失败')
    sshDrawerRef.value?.open(json.data.sessionId)
    sshForm.value.sudoPassword = ''  // 立即清空 sudo 密码
  } catch (err: unknown) {
    message.error((err as Error).message)
    sshForm.value.sudoPassword = ''
  } finally {
    installingSsh.value = false
  }
}

function onSshDone(result: { tailscaleIp?: string }) {
  message.success(`TailScale 安装成功！IP：${result.tailscaleIp || '-'}`)
  emit('refresh')
}

async function handleLink() {
  if (!linkDeviceId.value.trim()) {
    message.warning('请填写 Tailscale Device ID')
    return
  }
  linking.value = true
  try {
    const res = await fetch(`/api/hosts/${props.host.id}/tailscale/link`, {
      method: 'POST',
      headers: getHeaders(),
      body: JSON.stringify({ tailscaleDeviceId: linkDeviceId.value.trim() }),
    })
    const json = await res.json()
    if (!json.success) throw new Error(json.error || '绑定失败')
    message.success('已绑定 Tailscale 设备')
    linkDeviceId.value = ''
    emit('refresh')
  } catch (err: unknown) {
    message.error((err as Error).message)
  } finally {
    linking.value = false
  }
}

async function handleUnlink() {
  unlinking.value = true
  try {
    const res = await fetch(`/api/hosts/${props.host.id}/tailscale/link`, {
      method: 'DELETE',
      headers: getHeaders(),
    })
    const json = await res.json()
    if (!json.success) throw new Error(json.error || '解绑失败')
    message.success('已解绑 Tailscale 设备')
    emit('refresh')
  } catch (err: unknown) {
    message.error((err as Error).message)
  } finally {
    unlinking.value = false
  }
}

async function savePreference() {
  savingPreference.value = true
  try {
    const res = await fetch(`/api/hosts/${props.host.id}/connect`, {
      method: 'PATCH',
      headers: getHeaders(),
      body: JSON.stringify({
        preferredConnectIp: preferredConnectIp.value,
        connectMode: connectMode.value,
      }),
    })
    const json = await res.json()
    if (!json.success) throw new Error(json.error || '保存失败')
    message.success('连接偏好已更新')
    emit('refresh')
  } catch (err: unknown) {
    message.error((err as Error).message)
  } finally {
    savingPreference.value = false
  }
}

async function copySSH() {
  const ip = props.host.tailscaleIp
  if (!ip) return
  const cmd = `ssh ${props.host.tailscaleHostname || ip}`
  try {
    await navigator.clipboard.writeText(cmd)
    message.success('Tailscale SSH 命令已复制')
  } catch {
    message.error('复制失败')
  }
}
</script>

<template>
  <div>
    <!-- 已关联：展示设备信息 -->
    <NCard v-if="isLinked" title="Tailscale 设备" style="margin-bottom: 16px">
      <NDescriptions :column="2" label-placement="left" bordered>
        <NDescriptionsItem label="设备 ID">
          <NText code>{{ host.tailscaleDeviceId }}</NText>
        </NDescriptionsItem>
        <NDescriptionsItem label="Tailscale IP">
          <NText code>{{ host.tailscaleIp || '-' }}</NText>
        </NDescriptionsItem>
        <NDescriptionsItem label="TS 主机名">{{ host.tailscaleHostname || '-' }}</NDescriptionsItem>
        <NDescriptionsItem label="在线状态">
          <NTag :type="host.tailscaleOnline ? 'success' : 'default'" size="small">
            {{ host.tailscaleOnline ? '在线' : '离线' }}
          </NTag>
        </NDescriptionsItem>
        <NDescriptionsItem label="最后通信">
          {{ host.tailscaleLastSeen ? new Date(host.tailscaleLastSeen).toLocaleString('zh-CN') : '-' }}
        </NDescriptionsItem>
        <NDescriptionsItem label="标签">
          <NSpace size="small">
            <NTag v-for="t in host.tailscaleTags" :key="t" size="small" type="info">{{ t }}</NTag>
            <span v-if="!host.tailscaleTags?.length" style="color:#aaa">无</span>
          </NSpace>
        </NDescriptionsItem>
      </NDescriptions>

      <NSpace style="margin-top: 12px">
        <NButton size="small" @click="copySSH">复制 Tailscale SSH 命令</NButton>
        <NPopconfirm @positive-click="handleUnlink">
          <template #trigger>
            <NButton size="small" type="error" :loading="unlinking">解绑</NButton>
          </template>
          确定要解绑此主机与 Tailscale 设备的关联吗？
        </NPopconfirm>
      </NSpace>
    </NCard>

    <!-- 未关联：SSH 安装 + 手动绑定 -->
    <NCard v-else title="接入 Tailscale" style="margin-bottom: 16px">
      <NAlert type="info" style="margin-bottom: 16px">
        该主机尚未加入 Tailnet。可通过 SSH 自动安装（需要主机可 SSH 连接），也可手动填入已有设备 ID 绑定。
      </NAlert>

      <!-- 方式 A：SSH 自动安装 -->
      <NCollapse>
        <NCollapseItem name="ssh-install">
          <template #header>
            <NText strong>🔧 通过 SSH 自动安装 TailScale（推荐）</NText>
          </template>

          <NSpace vertical size="medium" style="padding: 8px 0">
            <div>
              <NText depth="2" style="font-size: 13px">Tags（可选，如 tag:server）</NText>
              <NDynamicTags v-model:value="sshForm.tags" style="margin-top: 6px" />
            </div>

            <NCheckbox v-model:checked="sshForm.enableSsh">
              启用 Tailscale SSH（推荐，后续可免密码连接）
            </NCheckbox>

            <div>
              <NText depth="2" style="font-size: 13px; margin-bottom: 8px; display: block">sudo 策略</NText>
              <NRadioGroup v-model:value="sshForm.sudoStrategy">
                <NSpace vertical size="small">
                  <NRadio value="root">root 用户（SSH 用户就是 root）</NRadio>
                  <NRadio value="nopasswd">已配置 NOPASSWD sudo</NRadio>
                  <NRadio value="password">输入 sudo 密码（不落盘）</NRadio>
                </NSpace>
              </NRadioGroup>
            </div>

            <NInput
              v-if="sshForm.sudoStrategy === 'password'"
              v-model:value="sshForm.sudoPassword"
              type="password"
              show-password-on="click"
              placeholder="sudo 密码仅用于本次安装，不会被存储"
              style="max-width: 320px"
            />

            <NButton type="primary" :loading="installingSsh" @click="handleSshInstall">
              开始安装
            </NButton>
          </NSpace>
        </NCollapseItem>
      </NCollapse>

      <NDivider style="margin: 16px 0">或手动绑定已有设备</NDivider>

      <NSpace align="center">
        <NInput
          v-model:value="linkDeviceId"
          placeholder="Tailscale Device ID（如 nX1Ab2C3）"
          style="width: 280px"
          clearable
        />
        <NButton :loading="linking" @click="handleLink">绑定</NButton>
      </NSpace>
    </NCard>

    <!-- 连接偏好 -->
    <NCard title="连接偏好">
      <NSpace vertical size="large">
        <div>
          <NText strong style="margin-bottom: 8px; display: block">优先使用 IP</NText>
          <NRadioGroup v-model:value="preferredConnectIp">
            <NSpace>
              <NRadio value="public">公网 IP（{{ host.ip }}）</NRadio>
              <NRadio value="tailscale" :disabled="!isLinked">
                Tailscale IP{{ host.tailscaleIp ? `（${host.tailscaleIp}）` : '' }}
              </NRadio>
            </NSpace>
          </NRadioGroup>
        </div>

        <div>
          <NText strong style="margin-bottom: 8px; display: block">连接模式</NText>
          <NRadioGroup v-model:value="connectMode">
            <NSpace>
              <NRadio value="ssh">标准 SSH（使用已存凭证）</NRadio>
              <NRadio value="tailscale_ssh" :disabled="!isLinked">Tailscale SSH（免凭证）</NRadio>
            </NSpace>
          </NRadioGroup>
        </div>

        <NButton type="primary" :loading="savingPreference" @click="savePreference">保存偏好</NButton>
      </NSpace>
    </NCard>
  </div>

  <!-- SSH 安装实时日志抽屉 -->
  <ProvisionSshDrawer ref="sshDrawerRef" @done="onSshDone" />
</template>
