<script setup lang="ts">
import { ref, onMounted } from 'vue'
import {
  NCard, NButton, NSpace, NSwitch, NText, NSpin, useMessage, NDynamicInput,
} from 'naive-ui'
import { getDns, setDnsMagic, setDnsNameservers, setDnsSearchPaths } from '@/api/tailscale'
import type { TailscaleDns } from '@/api/types/tailscale'
import ConceptHintCard from './components/ConceptHintCard.vue'

const message = useMessage()
const loading = ref(false)
const dns = ref<TailscaleDns | null>(null)

const magicDns = ref(false)
const nameservers = ref<string[]>([])
const searchPaths = ref<string[]>([])
const savingMagic = ref(false)
const savingNs = ref(false)
const savingSp = ref(false)

async function loadDns() {
  loading.value = true
  try {
    dns.value = await getDns()
    magicDns.value = dns.value.magicDns
    nameservers.value = [...dns.value.nameservers]
    searchPaths.value = [...dns.value.searchPaths]
  } catch (err: unknown) {
    message.error((err as Error).message)
  } finally {
    loading.value = false
  }
}

onMounted(loadDns)

async function saveMagic() {
  savingMagic.value = true
  try {
    await setDnsMagic(magicDns.value)
    message.success('MagicDNS 已更新')
  } catch (err: unknown) {
    message.error((err as Error).message)
  } finally {
    savingMagic.value = false
  }
}

async function saveNameservers() {
  savingNs.value = true
  try {
    await setDnsNameservers(nameservers.value.filter(Boolean))
    message.success('全局 DNS 已更新')
  } catch (err: unknown) {
    message.error((err as Error).message)
  } finally {
    savingNs.value = false
  }
}

async function saveSearchPaths() {
  savingSp.value = true
  try {
    await setDnsSearchPaths(searchPaths.value.filter(Boolean))
    message.success('搜索域已更新')
  } catch (err: unknown) {
    message.error((err as Error).message)
  } finally {
    savingSp.value = false
  }
}
</script>

<template>
  <div style="padding: 24px; max-width: 700px">
    <ConceptHintCard title="关于 DNS 配置" storage-key="dns">
      <strong>MagicDNS</strong> 让 Tailnet 设备可以用主机名互相访问（如 <code>web01.xxx.ts.net</code>）。
      <strong>全局 DNS</strong> 指定 DNS 解析服务器，<strong>搜索域</strong>用于短名解析。
    </ConceptHintCard>

    <NSpin :show="loading">
      <!-- MagicDNS -->
      <NCard title="MagicDNS" style="margin-bottom: 16px">
        <NSpace align="center" justify="space-between">
          <NText>启用后设备间可通过主机名互访，无需记 IP。</NText>
          <NSpace align="center">
            <NSwitch v-model:value="magicDns" />
            <NButton :loading="savingMagic" @click="saveMagic">保存</NButton>
          </NSpace>
        </NSpace>
      </NCard>

      <!-- 全局 DNS -->
      <NCard title="全局 DNS（Nameservers）" style="margin-bottom: 16px">
        <NText depth="3" style="margin-bottom: 12px; display: block; font-size: 12px">
          填写 DNS 服务器 IP，如 <code>1.1.1.1</code>、<code>8.8.8.8</code>。
        </NText>
        <NDynamicInput v-model:value="nameservers" placeholder="如 1.1.1.1" :min="0" />
        <NButton :loading="savingNs" style="margin-top: 12px" @click="saveNameservers">保存</NButton>
      </NCard>

      <!-- 搜索域 -->
      <NCard title="搜索域（Search Paths）">
        <NText depth="3" style="margin-bottom: 12px; display: block; font-size: 12px">
          填写搜索域，如 <code>home.arpa</code>、<code>corp.local</code>。
        </NText>
        <NDynamicInput v-model:value="searchPaths" placeholder="如 home.arpa" :min="0" />
        <NButton :loading="savingSp" style="margin-top: 12px" @click="saveSearchPaths">保存</NButton>
      </NCard>
    </NSpin>
  </div>
</template>
