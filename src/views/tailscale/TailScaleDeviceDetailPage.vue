<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  NCard, NDescriptions, NDescriptionsItem, NTag, NSpace, NSpin,
  NButton, NTabs, NTabPane, NText, NCode, NInput, NDynamicTags,
  NPopconfirm, useMessage, NModal, NCheckbox, NCheckboxGroup,
} from 'naive-ui'
import {
  getDevice, patchDevice, deleteDevice, expireDeviceKey,
  authorizeDevice, setDeviceRoutes,
} from '@/api/tailscale'
import type { TailscaleDevice } from '@/api/types/tailscale'
import DeviceStatusTag from './components/DeviceStatusTag.vue'

const route = useRoute()
const router = useRouter()
const message = useMessage()

const device = ref<(TailscaleDevice & { raw: unknown }) | null>(null)
const loading = ref(false)
const error = ref<string | null>(null)

// 重命名状态
const renaming = ref(false)
const newName = ref('')
// 标签编辑状态
const editingTags = ref(false)
const newTags = ref<string[]>([])
// 路由批准状态
const approvingRoutes = ref(false)
const selectedRoutes = ref<string[]>([])
// 操作加载
const actionLoading = ref(false)

async function loadDevice() {
  loading.value = true
  try {
    device.value = await getDevice(route.params.id as string)
    newTags.value = [...(device.value.tags || [])]
    selectedRoutes.value = [...(device.value.enabledRoutes || [])]
  } catch (err: unknown) {
    error.value = (err as Error).message
  } finally {
    loading.value = false
  }
}

onMounted(loadDevice)

async function copyDeviceId() {
  if (!device.value) return
  try {
    await navigator.clipboard.writeText(device.value.id)
    message.success('Device ID 已复制')
  } catch {
    message.error('复制失败')
  }
}

function startRename() {
  newName.value = device.value?.hostname || ''
  renaming.value = true
}

async function submitRename() {
  if (!newName.value.trim()) return
  actionLoading.value = true
  try {
    await patchDevice(route.params.id as string, { name: newName.value.trim() })
    message.success('重命名成功')
    renaming.value = false
    await loadDevice()
  } catch (err: unknown) {
    message.error((err as Error).message)
  } finally {
    actionLoading.value = false
  }
}

async function submitTags() {
  actionLoading.value = true
  try {
    await patchDevice(route.params.id as string, { tags: newTags.value })
    message.success('Tags 已更新')
    editingTags.value = false
    await loadDevice()
  } catch (err: unknown) {
    message.error((err as Error).message)
  } finally {
    actionLoading.value = false
  }
}

async function handleAuthorize() {
  actionLoading.value = true
  try {
    await authorizeDevice(route.params.id as string)
    message.success('设备已批准')
    await loadDevice()
  } catch (err: unknown) {
    message.error((err as Error).message)
  } finally {
    actionLoading.value = false
  }
}

async function handleExpireKey() {
  actionLoading.value = true
  try {
    await expireDeviceKey(route.params.id as string)
    message.success('已强制下线，设备将在下次心跳时退出')
  } catch (err: unknown) {
    message.error((err as Error).message)
  } finally {
    actionLoading.value = false
  }
}

async function handleDelete() {
  actionLoading.value = true
  try {
    await deleteDevice(route.params.id as string)
    message.success('设备已从 Tailnet 移除')
    router.push({ name: 'TailScaleDevices' })
  } catch (err: unknown) {
    message.error((err as Error).message)
  } finally {
    actionLoading.value = false
  }
}

async function submitRoutes() {
  actionLoading.value = true
  try {
    await setDeviceRoutes(route.params.id as string, selectedRoutes.value)
    message.success('路由已更新')
    approvingRoutes.value = false
    await loadDevice()
  } catch (err: unknown) {
    message.error((err as Error).message)
  } finally {
    actionLoading.value = false
  }
}

const sshCommand = computed(() => {
  if (!device.value) return ''
  const ip = device.value.addresses[0]
  return ip ? `ssh ${device.value.hostname || ip}` : ''
})

async function copySSH() {
  if (!sshCommand.value) return
  try {
    await navigator.clipboard.writeText(sshCommand.value)
    message.success('SSH 命令已复制')
  } catch {
    message.error('复制失败')
  }
}
</script>

<template>
  <div style="padding: 24px; max-width: 900px; margin: 0 auto">
    <NButton text style="margin-bottom: 16px" @click="router.push({ name: 'TailScaleDevices' })">
      ← 返回设备列表
    </NButton>

    <NSpin :show="loading">
      <NCard v-if="device" :title="device.hostname">
        <template #header-extra>
          <NSpace align="center">
            <DeviceStatusTag :online="device.online" :authorized="device.authorized" />
            <!-- 操作按钮 -->
            <NButton size="small" @click="startRename">重命名</NButton>
            <NButton size="small" @click="editingTags = true">管理 Tags</NButton>
            <NButton v-if="!device.authorized" size="small" type="primary" :loading="actionLoading" @click="handleAuthorize">
              批准接入
            </NButton>
            <NPopconfirm @positive-click="handleExpireKey">
              <template #trigger>
                <NButton size="small" :loading="actionLoading">强制下线</NButton>
              </template>
              确定要使此设备的 Auth Key 过期吗？设备将在下次心跳时被踢出。
            </NPopconfirm>
            <NPopconfirm @positive-click="handleDelete">
              <template #trigger>
                <NButton size="small" type="error" :loading="actionLoading">移除设备</NButton>
              </template>
              确定要将此设备从 Tailnet 中移除吗？它将立即失去网络访问权限。
            </NPopconfirm>
          </NSpace>
        </template>

        <NTabs type="line" default-value="info">
          <!-- Tab: 基本信息 -->
          <NTabPane name="info" tab="基本信息">
            <NDescriptions :column="2" label-placement="left" bordered>
              <NDescriptionsItem label="Device ID" :span="2">
                <NSpace align="center" size="small">
                  <NText code style="font-size: 12px; word-break: break-all">{{ device.id }}</NText>
                  <NButton size="tiny" @click="copyDeviceId">复制</NButton>
                </NSpace>
              </NDescriptionsItem>
              <NDescriptionsItem label="Hostname">{{ device.hostname }}</NDescriptionsItem>
              <NDescriptionsItem label="Tailscale IP">
                <NText code>{{ device.addresses[0] || '-' }}</NText>
              </NDescriptionsItem>
              <NDescriptionsItem label="操作系统">{{ device.os }}</NDescriptionsItem>
              <NDescriptionsItem label="客户端版本">{{ device.clientVersion || '-' }}</NDescriptionsItem>
              <NDescriptionsItem label="标签">
                <NSpace size="small">
                  <NTag v-for="tag in device.tags" :key="tag" size="small" type="info">{{ tag }}</NTag>
                  <span v-if="!device.tags.length" style="color: #aaa">无标签</span>
                </NSpace>
              </NDescriptionsItem>
              <NDescriptionsItem label="Tailscale SSH">
                <NTag :type="device.tailscaleSshEnabled ? 'success' : 'default'" size="small">
                  {{ device.tailscaleSshEnabled ? '已启用' : '未启用' }}
                </NTag>
              </NDescriptionsItem>
              <NDescriptionsItem label="最后在线">
                {{ device.lastSeen ? new Date(device.lastSeen).toLocaleString('zh-CN') : '-' }}
              </NDescriptionsItem>
              <NDescriptionsItem label="Key 过期">
                <NTag :type="device.keyExpiryDisabled ? 'success' : 'default'" size="small">
                  {{ device.keyExpiryDisabled ? '已禁用（不过期）' : '会过期' }}
                </NTag>
              </NDescriptionsItem>
            </NDescriptions>

            <!-- SSH 快捷复制 -->
            <NSpace style="margin-top: 16px" align="center">
              <NText code style="font-size: 13px">{{ sshCommand }}</NText>
              <NButton size="small" @click="copySSH">复制 SSH 命令</NButton>
            </NSpace>
          </NTabPane>

          <!-- Tab: 路由 -->
          <NTabPane name="routes" tab="路由 & Exit Node">
            <NDescriptions :column="1" label-placement="top" bordered>
              <NDescriptionsItem label="已广播路由（申请中）">
                <NSpace size="small">
                  <NText v-if="!device.advertisedRoutes.length" style="color: #aaa">无</NText>
                  <NTag v-for="r in device.advertisedRoutes" :key="r" size="small">{{ r }}</NTag>
                </NSpace>
              </NDescriptionsItem>
              <NDescriptionsItem label="已启用路由">
                <NSpace size="small">
                  <NText v-if="!device.enabledRoutes.length" style="color: #aaa">无</NText>
                  <NTag v-for="r in device.enabledRoutes" :key="r" size="small" type="success">{{ r }}</NTag>
                </NSpace>
              </NDescriptionsItem>
            </NDescriptions>

            <NButton
              v-if="device.advertisedRoutes.length"
              style="margin-top: 12px"
              @click="approvingRoutes = true"
            >
              批准 / 禁用路由
            </NButton>
          </NTabPane>

          <!-- Tab: 原始数据 -->
          <NTabPane name="raw" tab="原始数据">
            <NCode
              :code="JSON.stringify(device.raw, null, 2)"
              language="json"
              style="max-height: 400px; overflow: auto"
            />
          </NTabPane>
        </NTabs>
      </NCard>

      <NCard v-else-if="error" title="加载失败">{{ error }}</NCard>
    </NSpin>

    <!-- 重命名对话框 -->
    <NModal v-model:show="renaming" title="重命名设备" preset="card" style="width: 400px">
      <NInput v-model:value="newName" placeholder="新主机名" />
      <template #footer>
        <NSpace justify="end">
          <NButton @click="renaming = false">取消</NButton>
          <NButton type="primary" :loading="actionLoading" @click="submitRename">确认</NButton>
        </NSpace>
      </template>
    </NModal>

    <!-- Tags 编辑对话框 -->
    <NModal v-model:show="editingTags" title="管理 Tags" preset="card" style="width: 500px">
      <NText depth="3" style="margin-bottom: 8px; display: block">
        每个 tag 以 <code>tag:</code> 开头，如 <code>tag:server</code>
      </NText>
      <NDynamicTags v-model:value="newTags" />
      <template #footer>
        <NSpace justify="end">
          <NButton @click="editingTags = false">取消</NButton>
          <NButton type="primary" :loading="actionLoading" @click="submitTags">保存</NButton>
        </NSpace>
      </template>
    </NModal>

    <!-- 路由批准对话框 -->
    <NModal v-model:show="approvingRoutes" title="批准 / 禁用 Subnet Routes" preset="card" style="width: 480px">
      <NText depth="3" style="margin-bottom: 12px; display: block">
        勾选后路由将在 Tailnet 中生效，其他设备可通过此机器访问对应子网。
      </NText>
      <NCheckboxGroup v-model:value="selectedRoutes">
        <NSpace vertical>
          <NCheckbox
            v-for="r in device?.advertisedRoutes"
            :key="r"
            :value="r"
            :label="r"
          />
        </NSpace>
      </NCheckboxGroup>
      <template #footer>
        <NSpace justify="end">
          <NButton @click="approvingRoutes = false">取消</NButton>
          <NButton type="primary" :loading="actionLoading" @click="submitRoutes">保存</NButton>
        </NSpace>
      </template>
    </NModal>
  </div>
</template>
