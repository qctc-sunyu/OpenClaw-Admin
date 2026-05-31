/**
 * OpenClaw 健康检查操作
 * 通过 SSH 在远端主机上执行 openclaw health 命令，返回结构化健康状态
 * 由 poller.js 批量调用，也可由 index.js 单次触发
 */
import { execSimple } from '../deployer/ssh-runner.js'
import { decryptField } from '../crypto.js'
import pool from '../db.js'

/**
 * 从数据库读取主机信息并构建 SSH 连接配置
 * 若主机不存在返回 null（poller 场景下需容错）
 *
 * @param {object} instance - 实例行对象
 * @returns {Promise<object|null>} SSH 连接配置，主机不存在时返回 null
 */
async function getConn(instance) {
  const { rows } = await pool.query('SELECT * FROM hosts WHERE id=$1', [instance.host_id])
  const h = rows[0]
  if (!h) return null
  const useIp = instance.gateway_bind === 'tailnet' && h.tailscale_ip ? h.tailscale_ip : h.ip
  return {
    ip: useIp,
    sshPort: h.ssh_port,
    sshUser: h.ssh_user,
    authType: h.auth_type,
    sshPassword: h.auth_type !== 'key' ? (h.ssh_password ? decryptField(h.ssh_password) : '') : null,
    sshKey: h.auth_type === 'key' && h.ssh_key ? decryptField(h.ssh_key) : null,
  }
}

/**
 * 检查远端 OpenClaw 实例的健康状态
 * 内部捕获所有异常，始终返回结构化结果，不抛出错误（适合 poller 批量调用）
 *
 * @param {object} instance - 实例行对象
 * @returns {Promise<{ok: boolean, raw?: any, error?: string}>}
 */
export async function checkHealth(instance) {
  try {
    const conn = await getConn(instance)
    if (!conn) return { ok: false, error: 'host-not-found' }
    const { stdout, code } = await execSimple(
      conn,
      'openclaw health --json --timeout 3000 2>&1',
      10000,
    )
    if (code !== 0) return { ok: false, error: 'health-failed', raw: stdout }
    try {
      const parsed = JSON.parse(stdout)
      return { ok: parsed.ok ?? true, raw: parsed }
    } catch {
      return { ok: false, error: 'parse-failed', raw: stdout }
    }
  } catch (err) {
    return { ok: false, error: err.message }
  }
}
