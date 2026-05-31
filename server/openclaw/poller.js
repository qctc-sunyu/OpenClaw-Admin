/**
 * OpenClaw 实例健康轮询器
 * 每 30s 批量检测所有 running/stopped 实例的健康状态
 * 连续 MAX_FAILURES 次失败后将 running 实例标记为 stopped
 */
import * as repo from './repository.js'
import * as sseBus from './sse-bus.js'
import { checkHealth } from './ops/health.js'
import { gatewayManager } from './gateway-manager.js'

/** 轮询间隔毫秒数 */
const POLL_INTERVAL_MS = 30000
/** 每批并发检查实例数量 */
const CONCURRENCY = 5
/** 连续失败次数阈值，超过则将实例状态降级为 stopped */
const MAX_FAILURES = 3

/** 各实例连续健康检查失败计数，key 为 instanceId */
const failureCounts = new Map()
/** 需要加速轮询的实例集合（如正在被用户查看的实例） */
const fastPollInstances = new Set()

/** 当前轮询定时器引用 */
let pollTimer = null

/**
 * 对一批实例并发执行健康检查，并根据结果更新数据库状态及广播 SSE 事件
 *
 * @param {object[]} instances - 实例行对象数组
 */
async function pollBatch(instances) {
  for (let i = 0; i < instances.length; i += CONCURRENCY) {
    const batch = instances.slice(i, i + CONCURRENCY)
    await Promise.all(batch.map(async (inst) => {
      // 若该实例是当前活跃的 WSS gateway 连接，直接视为健康，无需 SSH 探测
      const isActiveGateway = gatewayManager.getActiveInstanceId() === inst.id && gatewayManager.isActive()
      const result = isActiveGateway ? { ok: true } : await checkHealth(inst)
      const count = failureCounts.get(inst.id) || 0

      if (result.ok) {
        // 健康：重置失败计数，必要时恢复 running 状态
        failureCounts.set(inst.id, 0)
        if (inst.status !== 'running') {
          await repo.updateInstance(inst.id, { status: 'running', last_health_at: new Date().toISOString() })
          sseBus.emitGlobal('instance.status-changed', { instanceId: inst.id, from: inst.status, to: 'running' })
        } else {
          await repo.updateInstance(inst.id, { last_health_at: new Date().toISOString() })
        }
        sseBus.emitGlobal('instance.health', { instanceId: inst.id, ok: true, lastHealthAt: new Date().toISOString() })
      } else {
        // 不健康：累加失败计数，达阈值则降级
        const newCount = count + 1
        failureCounts.set(inst.id, newCount)
        sseBus.emitGlobal('instance.health', { instanceId: inst.id, ok: false, lastHealthAt: inst.last_health_at || null })
        if (newCount >= MAX_FAILURES && inst.status === 'running') {
          await repo.updateInstance(inst.id, { status: 'stopped' })
          sseBus.emitGlobal('instance.status-changed', { instanceId: inst.id, from: 'running', to: 'stopped' })
        }
      }
    }))
  }
}

/**
 * 执行一轮完整轮询：获取所有 running/stopped 实例并批量检查
 */
async function runPoll() {
  try {
    const { items } = await repo.listInstances({ status: 'running', includeUninstalled: false })
    const { items: stoppedItems } = await repo.listInstances({ status: 'stopped', includeUninstalled: false })
    await pollBatch([...items, ...stoppedItems])
  } catch (err) {
    console.error('[OpenClaw Poller] Error:', err.message)
  }
}

/**
 * 启动健康轮询定时器（幂等，重复调用无副作用）
 */
export function startPoller() {
  if (pollTimer) return
  pollTimer = setInterval(runPoll, POLL_INTERVAL_MS)
  // 启动时立即执行一次，不等第一个间隔
  runPoll().catch(console.error)
  console.log('[OpenClaw Poller] Started (interval:', POLL_INTERVAL_MS, 'ms)')
}

/**
 * 停止健康轮询定时器
 */
export function stopPoller() {
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
}

/**
 * 将指定实例加入快速轮询集合（当前仅作标记，后续可扩展为更短间隔）
 *
 * @param {string} instanceId - 实例 ID
 */
export function addFastPoll(instanceId) {
  fastPollInstances.add(instanceId)
}

/**
 * 将指定实例从快速轮询集合中移除
 *
 * @param {string} instanceId - 实例 ID
 */
export function removeFastPoll(instanceId) {
  fastPollInstances.delete(instanceId)
}
