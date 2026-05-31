<script setup lang="ts">
import { ref, onMounted, onUnmounted } from 'vue'
import {
  NCard, NButton, NSpace, NText, NSpin, NInput, NAlert,
  NModal, useMessage, NTag, NDataTable,
} from 'naive-ui'
import type { DataTableColumns } from 'naive-ui'
import { h } from 'vue'
import {
  getAcl, saveAcl, validateAcl, previewAcl,
  listAclSnapshots, restoreAclSnapshot,
} from '@/api/tailscale'
import type { TailscaleAcl, TailscaleAclSnapshot } from '@/api/types/tailscale'
import ConceptHintCard from './components/ConceptHintCard.vue'

const message = useMessage()

const acl = ref<TailscaleAcl | null>(null)
const editorContent = ref('')
const loading = ref(false)
const saving = ref(false)
const validating = ref(false)
const validationErrors = ref<string[]>([])
const validationOk = ref(false)

// 快照历史
const snapshots = ref<TailscaleAclSnapshot[]>([])
const snapshotsTotal = ref(0)
const showSnapshots = ref(false)
const snapshotsLoading = ref(false)

// Preview 面板
const showPreview = ref(false)
const previewForm = ref({ src: '', dst: '', proto: 'tcp', port: '' })
const previewResult = ref<{ accept: boolean; matchedRule?: number } | null>(null)
const previewing = ref(false)

// 确认保存
const showSaveConfirm = ref(false)
const saveComment = ref('')

// Monaco 编辑器（可选，未安装时降级为 textarea）
const editorEl = ref<HTMLDivElement | null>(null)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let monacoEditor: any = null
const monacoReady = ref(false)

async function initMonaco() {
  if (!editorEl.value) return
  try {
    // 仅在 monaco-editor 已安装时生效，否则静默降级
    const pkg = 'monaco-editor'
    const monacoModule = await import(/* webpackIgnore: true */ /* @vite-ignore */ pkg)
    const monaco = monacoModule.default || monacoModule
    monacoEditor = monaco.editor.create(editorEl.value, {
      value: editorContent.value,
      language: 'json',
      theme: 'vs-dark',
      minimap: { enabled: false },
      automaticLayout: true,
      fontSize: 13,
      wordWrap: 'on',
    })
    monacoEditor.onDidChangeModelContent(() => {
      editorContent.value = monacoEditor.getValue()
      validationOk.value = false
      validationErrors.value = []
    })
    monacoReady.value = true
  } catch {
    // Monaco 未安装，使用 textarea 降级
  }
}

async function loadAcl() {
  loading.value = true
  try {
    acl.value = await getAcl()
    editorContent.value = acl.value.content
    monacoEditor?.setValue(acl.value.content)
    validationOk.value = false
    validationErrors.value = []
  } catch (err: unknown) {
    message.error((err as Error).message)
  } finally {
    loading.value = false
  }
}

onMounted(async () => {
  await loadAcl()
  setTimeout(initMonaco, 100)
})

onUnmounted(() => {
  monacoEditor?.dispose()
  monacoEditor = null
})

async function handleValidate() {
  validating.value = true
  validationOk.value = false
  validationErrors.value = []
  try {
    const result = await validateAcl(editorContent.value)
    if (result.valid) {
      validationOk.value = true
      message.success('ACL 语法正确')
    } else {
      validationErrors.value = result.errors || ['语法错误']
      message.error('ACL 语法错误，请检查')
    }
  } catch (err: unknown) {
    message.error((err as Error).message)
  } finally {
    validating.value = false
  }
}

async function handleSave() {
  saving.value = true
  showSaveConfirm.value = false
  try {
    await saveAcl({ content: editorContent.value, etag: acl.value?.etag, comment: saveComment.value })
    message.success('ACL 已保存')
    saveComment.value = ''
    await loadAcl()
  } catch (err: unknown) {
    const e = err as Error & { code?: string }
    if (e.code === 'etag-conflict') {
      message.error('他人已修改 ACL，请重新拉取后再保存')
    } else {
      message.error(e.message)
    }
  } finally {
    saving.value = false
  }
}

async function handlePreview() {
  if (!previewForm.value.src || !previewForm.value.dst || !previewForm.value.port) {
    message.warning('请填写 src、dst 和 port')
    return
  }
  previewing.value = true
  try {
    previewResult.value = await previewAcl({ ...previewForm.value, content: editorContent.value })
  } catch (err: unknown) {
    message.error((err as Error).message)
  } finally {
    previewing.value = false
  }
}

async function loadSnapshots() {
  snapshotsLoading.value = true
  try {
    const result = await listAclSnapshots(1, 20)
    snapshots.value = result.items
    snapshotsTotal.value = result.total
  } catch (err: unknown) {
    message.error((err as Error).message)
  } finally {
    snapshotsLoading.value = false
  }
}

async function handleRestore(id: number) {
  try {
    await restoreAclSnapshot(id)
    message.success('已回滚到该版本')
    showSnapshots.value = false
    await loadAcl()
  } catch (err: unknown) {
    message.error((err as Error).message)
  }
}

const snapshotColumns: DataTableColumns<TailscaleAclSnapshot> = [
  {
    title: '时间',
    key: 'createdAt',
    width: 170,
    render: (row) => new Date(row.createdAt).toLocaleString('zh-CN'),
  },
  {
    title: '来源',
    key: 'source',
    width: 70,
    render: (row) => h(NTag, {
      size: 'small',
      type: row.source === 'restore' ? 'warning' : 'default',
    }, { default: () => ({ save: '保存', restore: '回滚', baseline: '基线' }[row.source] ?? row.source) }),
  },
  { title: '备注', key: 'comment', render: (row) => row.comment || '-' },
  { title: '操作人', key: 'operator', render: (row) => row.operator || '-' },
  {
    title: '',
    key: 'actions',
    width: 70,
    render: (row) => h(NButton, { size: 'small', type: 'warning', onClick: () => handleRestore(row.id) }, { default: () => '回滚' }),
  },
]
</script>

<template>
  <div style="padding: 24px">
    <ConceptHintCard title="关于 ACL 访问规则" storage-key="acl">
      ACL 定义 Tailnet 中哪些设备可以访问哪些资源。<strong>错误的 ACL 会立即限制访问</strong>，保存前请先执行「校验」。
      本平台自动保留历史版本，可随时回滚。
    </ConceptHintCard>

    <div style="display: flex; gap: 16px; align-items: flex-start">
      <!-- 编辑器 -->
      <div style="flex: 1; min-width: 0">
        <NSpin :show="loading">
          <!-- Monaco 挂载点 -->
          <div ref="editorEl" style="height: 520px; border: 1px solid #333; border-radius: 4px; overflow: hidden" />
          <!-- Monaco 未就绪时的 textarea 降级 -->
          <textarea
            v-if="!monacoReady"
            v-model="editorContent"
            style="width:100%;height:520px;font-family:monospace;font-size:13px;background:#1e1e1e;color:#d4d4d4;border:1px solid #333;border-radius:4px;padding:12px;resize:none;box-sizing:border-box;position:absolute;top:0;left:0"
          />
        </NSpin>

        <div v-if="validationErrors.length" style="margin-top: 8px">
          <NAlert type="error" title="ACL 语法错误">
            <div v-for="e in validationErrors" :key="e" style="font-family:monospace;font-size:12px">{{ e }}</div>
          </NAlert>
        </div>
        <NAlert v-else-if="validationOk" type="success" style="margin-top:8px">ACL 语法正确 ✓</NAlert>
      </div>

      <!-- 右侧操作栏 -->
      <div style="width:154px;flex-shrink:0;display:flex;flex-direction:column;gap:10px">
        <NButton :loading="validating" block @click="handleValidate">校验语法</NButton>
        <NButton block @click="showPreview = !showPreview">模拟访问</NButton>
        <NButton
          type="primary"
          block
          :loading="saving"
          :disabled="!validationOk"
          @click="showSaveConfirm = true"
        >
          保存 ACL
        </NButton>
        <NButton block @click="loadAcl">重新拉取</NButton>
        <NButton block @click="() => { showSnapshots = true; loadSnapshots() }">历史版本</NButton>
        <NText depth="3" style="font-size:11px;margin-top:4px">
          ETag: {{ acl?.etag?.slice(0, 14) || '-' }}
        </NText>
      </div>
    </div>

    <!-- 模拟访问面板 -->
    <NCard v-if="showPreview" title="模拟访问测试" style="margin-top:16px" size="small">
      <NSpace align="center" wrap>
        <NInput v-model:value="previewForm.src" placeholder="src（如 tag:admin）" style="width:180px" />
        <NText>→</NText>
        <NInput v-model:value="previewForm.dst" placeholder="dst（如 tag:server）" style="width:180px" />
        <NInput v-model:value="previewForm.proto" placeholder="协议" style="width:70px" />
        <NInput v-model:value="previewForm.port" placeholder="端口" style="width:80px" />
        <NButton :loading="previewing" @click="handlePreview">测试</NButton>
      </NSpace>
      <div v-if="previewResult !== null" style="margin-top:12px">
        <NTag :type="previewResult.accept ? 'success' : 'error'" size="large">
          {{ previewResult.accept ? '✓ 允许访问' : '✗ 拒绝访问' }}
        </NTag>
      </div>
    </NCard>

    <!-- 确认保存 -->
    <NModal v-model:show="showSaveConfirm" style="width:460px" preset="card" title="确认保存 ACL">
      <NAlert type="error" style="margin-bottom:16px">
        <strong>警告：</strong>错误的 ACL 会立即限制访问。请确认已通过语法校验。
      </NAlert>
      <NInput v-model:value="saveComment" type="textarea" placeholder="本次修改说明（可选）" :rows="2" />
      <template #footer>
        <NSpace justify="end">
          <NButton @click="showSaveConfirm = false">取消</NButton>
          <NButton type="error" :loading="saving" @click="handleSave">确认保存</NButton>
        </NSpace>
      </template>
    </NModal>

    <!-- 历史版本 -->
    <NModal v-model:show="showSnapshots" style="width:820px" preset="card" title="ACL 历史版本">
      <NDataTable :columns="snapshotColumns" :data="snapshots" :loading="snapshotsLoading" :bordered="false" size="small" />
      <template #footer>
        <NButton @click="showSnapshots = false">关闭</NButton>
      </template>
    </NModal>
  </div>
</template>
