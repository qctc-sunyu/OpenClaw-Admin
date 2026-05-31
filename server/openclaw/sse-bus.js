/**
 * OpenClaw SSE 事件总线
 * 按 session key 订阅/发布部署和运维事件
 */

/** @type {Map<string, Set<import('express').Response>>} */
const subscribers = new Map()
const globalSubscribers = new Set()

export function subscribe(key, res) {
  if (!subscribers.has(key)) subscribers.set(key, new Set())
  subscribers.get(key).add(res)
  res.on('close', () => {
    const set = subscribers.get(key)
    if (set) { set.delete(res); if (!set.size) subscribers.delete(key) }
  })
}

export function subscribeGlobal(res) {
  globalSubscribers.add(res)
  res.on('close', () => globalSubscribers.delete(res))
}

export function emit(key, event, data) {
  const set = subscribers.get(key)
  if (!set?.size) return
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
  for (const res of set) {
    try { res.write(payload) } catch { set.delete(res) }
  }
}

export function emitGlobal(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
  for (const res of globalSubscribers) {
    try { res.write(payload) } catch { globalSubscribers.delete(res) }
  }
}

export function emitLog(key, stream, stage, line) {
  emit(key, 'log', { stream, stage, line })
}

export function emitStageStart(key, stage) {
  emit(key, 'stage.start', { stage, at: new Date().toISOString() })
}

export function emitStageEnd(key, stage, status, durationMs) {
  emit(key, 'stage.end', { stage, status, durationMs })
}

export function emitMeta(key, data) {
  emit(key, 'meta', data)
}

export function emitHeartbeat(key) {
  emit(key, 'heartbeat', { ts: new Date().toISOString() })
}

export function hasSubscribers(key) {
  return (subscribers.get(key)?.size || 0) > 0
}
