/**
 * GatewayManager - 集中管理 OpenClaw Gateway 的生命周期
 *
 * 职责：
 * - 维护当前活跃的 OpenClawGateway 实例与 instanceId
 * - 提供 switchToInstance / disconnectActive / call / autoRestore API
 * - 从 DB 读实例+host、解密凭证、构建 WebSocket URL、挂接监听器
 * - 切换时永久关闭旧连接（避免旧连接自动重连与新连接竞态）
 *
 * 对外暴露：
 * - gatewayManager：单例，提供核心 API
 * - gateway：兼容性 facade，使得现有 `gateway.call()` / `gateway.isConnected` / `gateway.on()` 引用继续工作
 * - NoActiveGatewayError：未连接时 gatewayManager.call() 抛出，路由层 catch 转 503
 */

import EventEmitter from 'events'
import { OpenClawGateway } from '../gateway.js'
import { decryptField } from './crypto.js'
import pool from './db.js'
import * as repo from './repository.js'
import * as sseBus from './sse-bus.js'

/** 当前无活跃 Gateway 时，RPC 调用抛出此错误（路由层映射为 HTTP 503） */
export class NoActiveGatewayError extends Error {
  constructor() {
    super('No active OpenClaw Gateway. Please select an instance.')
    this.name = 'NoActiveGatewayError'
    this.code = 'NO_ACTIVE_GATEWAY'
  }
}

class GatewayManager extends EventEmitter {
  /** 当前活跃的 OpenClawGateway 实例；未连接时为 null */
  #gateway = null
  /** 当前活跃实例的 DB ID；未连接时为 null */
  #activeInstanceId = null
  /** 环境配置（LOG_LEVEL 与设备密钥） */
  #envConfig = null
  /** 最近一次从 Gateway 收到的版本号（供 /version 端点回显） */
  #lastVersion = null
  /** 最近一次从 Gateway 收到的完整 updateAvailable 信息 */
  #lastUpdateInfo = null
  /** 并发切换的串行化锁，避免两次 switchToInstance 并发 */
  #switchLock = Promise.resolve()

  /**
   * 初始化（在服务启动阶段调用一次）
   *
   * @param {object} envConfig - 含 LOG_LEVEL / OPENCLAW_DEVICE_PUBLIC_KEY / OPENCLAW_DEVICE_PRIVATE_KEY
   */
  init(envConfig) {
    this.#envConfig = envConfig || {}
    // EventEmitter 默认 10 个监听器上限；server/index.js 顶层会挂多个，放宽
    this.setMaxListeners(50)
  }

  /** @returns {string|null} 当前活跃实例 ID */
  getActiveInstanceId() {
    return this.#activeInstanceId
  }

  /** @returns {boolean} 是否有已建立连接的活跃 Gateway */
  isActive() {
    return !!(this.#gateway && this.#gateway.isConnected)
  }

  /** 兼容 facade 用：isConnected 语义同 isActive */
  get isConnected() {
    return this.isActive()
  }

  /** @returns {string|null} 最新版本号 */
  getVersion() {
    return this.#lastVersion
  }

  /** @returns {object|null} 最新 updateAvailable 信息 */
  getUpdateInfo() {
    return this.#lastUpdateInfo
  }

  /**
   * 发送 RPC 调用到当前活跃 Gateway
   *
   * @param {string} method - RPC 方法名
   * @param {object} [params] - RPC 参数
   * @param {number} [timeout] - 超时毫秒
   * @returns {Promise<any>}
   * @throws {NoActiveGatewayError} 当前无活跃 Gateway
   */
  async call(method, params, timeout) {
    if (!this.#gateway) throw new NoActiveGatewayError()
    return this.#gateway.call(method, params, timeout)
  }

  /**
   * 切换到指定实例：断开旧连接 → 从 DB 读凭证 → 构建 URL → 建立新连接
   * 串行化执行避免并发切换。
   *
   * @param {string} instanceId - openclaw_instances.id
   * @returns {Promise<{ url: string, instanceId: string }>}
   */
  async switchToInstance(instanceId) {
    const task = () => this.#doSwitch(instanceId)
    this.#switchLock = this.#switchLock.then(task, task)
    return this.#switchLock
  }

  async #doSwitch(instanceId) {
    const { inst, host } = await this.#loadInstanceWithHost(instanceId)
    if (!inst) throw new Error(`Instance ${instanceId} not found`)
    if (!host || (!host.ip && !host.tailscale_ip)) {
      throw new Error(`Instance ${instanceId} host has no reachable IP`)
    }

    await this.#teardown()

    const url = this.#buildUrl(inst, host)
    const token = inst.gateway_token_cipher ? decryptField(inst.gateway_token_cipher) : ''
    const password = inst.gateway_password_cipher ? decryptField(inst.gateway_password_cipher) : ''
    console.log(`[GatewayManager] Token for instance ${instanceId}: ${token ? token.slice(0, 8) + '...' : '(empty)'}  cipher=${inst.gateway_token_cipher ? 'present' : 'null'}`)

    const gw = new OpenClawGateway(
      url,
      token,
      password,
      this.#envConfig.LOG_LEVEL || 'INFO',
      this.#envConfig.OPENCLAW_DEVICE_PUBLIC_KEY || '',
      this.#envConfig.OPENCLAW_DEVICE_PRIVATE_KEY || ''
    )

    this.#attachListeners(gw, instanceId)
    this.#gateway = gw
    this.#activeInstanceId = instanceId

    console.log(`[GatewayManager] Switching to instance ${instanceId}, url=${url}`)
    gw.connect()

    return { url, instanceId }
  }

  /**
   * 彻底断开当前活跃 Gateway（永久关闭，不自动重连）
   */
  async disconnectActive() {
    const task = () => this.#teardown()
    this.#switchLock = this.#switchLock.then(task, task)
    await this.#switchLock
    console.log('[GatewayManager] Disconnected active gateway')
  }

  /**
   * 启动时自动恢复：查询 DB 中 is_default_gateway=TRUE 的实例并切换到它。
   * 失败不抛出，只记录日志，避免阻塞服务启动。
   */
  async autoRestore() {
    try {
      const { rows } = await pool.query(
        'SELECT id, instance_name FROM openclaw_instances WHERE is_default_gateway=TRUE LIMIT 1'
      )
      if (!rows[0]) {
        console.log('[GatewayManager] No default gateway configured; starting without active connection')
        return
      }
      console.log(`[GatewayManager] Auto-restoring default gateway: ${rows[0].instance_name} (${rows[0].id})`)
      await this.switchToInstance(rows[0].id)
    } catch (err) {
      console.warn('[GatewayManager] Auto-restore failed (non-fatal):', err.message)
    }
  }

  /**
   * 彻底销毁当前活跃 Gateway，清空所有状态。
   * 使用 disconnect(true) 以永久关闭方式断开，阻止旧实例自动重连。
   */
  async #teardown() {
    if (!this.#gateway) return
    const old = this.#gateway
    this.#gateway = null
    this.#activeInstanceId = null
    this.#lastVersion = null
    this.#lastUpdateInfo = null
    try {
      // 移除所有转发监听器，避免断开事件再次通过 manager 广播
      old.removeAllListeners()
      old.disconnect(true)
    } catch (e) {
      console.warn('[GatewayManager] teardown error:', e.message)
    }
  }

  /**
   * 将底层 OpenClawGateway 的事件转发到 manager，使顶层监听器无感知切换
   */
  #attachListeners(gw, instanceId) {
    gw.on('connected', async (info) => {
      console.log(`[GatewayManager] Connected to instance ${instanceId}`)
      this.emit('connected', info)
      // WSS 连接成功是最强的存活信号，直接将实例状态置为 running
      try {
        const inst = await repo.getInstance(instanceId)
        if (inst && inst.status !== 'running') {
          await repo.updateInstance(instanceId, { status: 'running', last_health_at: new Date().toISOString() })
          sseBus.emitGlobal('instance.status-changed', { instanceId, from: inst.status, to: 'running' })
        }
      } catch (e) {
        console.warn('[GatewayManager] Failed to update instance status on connect:', e.message)
      }
    })
    gw.on('disconnected', (code, reason) => {
      this.emit('disconnected', code, reason)
    })
    gw.on('error', (err) => this.emit('error', err))
    gw.on('event', (event, payload) => this.emit('event', event, payload))
    gw.on('stateChange', (state) => this.emit('stateChange', state))
    gw.on('version', (info) => {
      this.#lastUpdateInfo = info
      this.#lastVersion = info.currentVersion
      this.emit('version', info)
    })
  }

  /**
   * 关联查询 openclaw_instances + hosts，返回 DB 原始行和 host 精简字段
   */
  async #loadInstanceWithHost(instanceId) {
    const { rows } = await pool.query(
      `SELECT i.*,
         h.id AS h_id, h.name AS h_name, h.ip AS h_ip,
         h.tailscale_ip AS h_tailscale_ip, h.tailscale_online AS h_tailscale_online,
         h.tailscale_hostname AS h_tailscale_hostname
       FROM openclaw_instances i LEFT JOIN hosts h ON h.id = i.host_id
       WHERE i.id = $1`,
      [instanceId]
    )
    if (!rows[0]) return { inst: null, host: null }
    const row = rows[0]
    const host = row.h_id
      ? {
          id: row.h_id,
          name: row.h_name,
          ip: row.h_ip,
          tailscale_ip: row.h_tailscale_ip,
          tailscale_online: row.h_tailscale_online,
          tailscale_hostname: row.h_tailscale_hostname,
        }
      : null
    return { inst: row, host }
  }

  /**
   * 根据 gateway_bind 策略选择目标地址并构建 WebSocket URL
   * - (tailnet | loopback) 且 host 有 tailscale_hostname → wss://hostname（TailScale Serve 走 HTTPS/443，无需端口）
   * - tailnet 且 host 有 tailscale_ip → ws://tailscale_ip:port（无 hostname 时回退）
   * - 否则使用 ws://host.ip:port
   */
  #buildUrl(inst, host) {
    if (['tailnet', 'loopback'].includes(inst.gateway_bind) && host.tailscale_hostname) {
      return `wss://${host.tailscale_hostname}`
    }
    const useIp =
      inst.gateway_bind === 'tailnet' && host.tailscale_ip ? host.tailscale_ip : host.ip
    return `ws://${useIp}:${inst.gateway_port}`
  }
}

/** 单例导出 */
export const gatewayManager = new GatewayManager()

/**
 * 兼容性 facade：现有 server/index.js 等代码直接引用 `gateway.xxx`，此 facade 将调用
 * 转发到 gatewayManager，避免大范围改动。listeners 注册到 manager（EventEmitter），
 * 由 manager 在每次创建新底层 gateway 时自动转发事件。
 */
export const gateway = {
  get isConnected() {
    return gatewayManager.isActive()
  },
  call(method, params, timeout) {
    return gatewayManager.call(method, params, timeout)
  },
  disconnect() {
    return gatewayManager.disconnectActive()
  },
  on(event, handler) {
    return gatewayManager.on(event, handler)
  },
  off(event, handler) {
    return gatewayManager.off(event, handler)
  },
  emit(event, ...args) {
    return gatewayManager.emit(event, ...args)
  },
}
