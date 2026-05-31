/**
 * TailScale Provisioning SSE 消息总线（内存实现）
 * 按 token 或 session id 订阅/发布 Server-Sent Events
 * 由 provision 流端点（GET /api/tailscale/provision/stream）消费
 * 由 poller.js 和 provision.js 在关键阶段推送事件
 */

/** @type {Map<string, Set<import('express').Response>>} */
const subscribers = new Map()

/**
 * 注册一个 SSE 客户端
 * @param {string} key - token 或 sessionId
 * @param {import('express').Response} res - Express 响应对象（已设 SSE 头）
 */
export function subscribe(key, res) {
  if (!subscribers.has(key)) subscribers.set(key, new Set())
  subscribers.get(key).add(res)

  // 客户端断开时自动清理
  res.on('close', () => {
    const set = subscribers.get(key)
    if (set) {
      set.delete(res)
      if (set.size === 0) subscribers.delete(key)
    }
  })
}

/**
 * 向所有订阅该 key 的客户端推送事件
 * @param {string} key
 * @param {string} event - 事件类型（phase/log/delivered/device-joined/done/error）
 * @param {object} data
 */
export function emit(key, event, data) {
  const set = subscribers.get(key)
  if (!set || set.size === 0) return

  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
  for (const res of set) {
    try {
      res.write(payload)
    } catch {
      set.delete(res)
    }
  }
}

/** 推送日志行 */
export function emitLog(key, line) {
  emit(key, 'log', { line })
}

/** 推送阶段切换 */
export function emitPhase(key, phase) {
  emit(key, 'phase', { phase })
}

/** 推送完成（携带 deviceId 等结果） */
export function emitDone(key, result) {
  emit(key, 'done', result)
}

/** 推送错误并关闭流 */
export function emitError(key, message) {
  emit(key, 'error', { message })
  const set = subscribers.get(key)
  if (set) {
    for (const res of set) {
      try { res.end() } catch { /* ignore */ }
    }
    subscribers.delete(key)
  }
}
