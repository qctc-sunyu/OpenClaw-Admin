/**
 * OpenClaw Gateway 生命周期控制
 * 通过 SSH 在远端主机上执行 openclaw gateway restart/start/stop/status 命令
 */
import { execSimple } from '../deployer/ssh-runner.js'
import { decryptField } from '../crypto.js'
import pool from '../db.js'

/**
 * 从数据库读取主机信息并构建 SSH 连接配置
 * 按 gateway_bind 决定目标 IP（tailnet 优先 TailScale IP）
 *
 * @param {object} instance - 实例行对象（含 host_id / gateway_bind）
 * @returns {Promise<object>} SSH 连接配置
 */
async function getHostConn(instance) {
  const { rows } = await pool.query('SELECT * FROM hosts WHERE id=$1', [instance.host_id])
  const h = rows[0]
  if (!h) throw new Error('Host not found')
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
 * 重启远端 OpenClaw Gateway 进程
 *
 * @param {object} instance - 实例行对象
 * @returns {Promise<{stdout: string, stderr: string, code: number}>}
 */
export async function restartGateway(instance) {
  const conn = await getHostConn(instance)
  return execSimple(conn, 'openclaw gateway restart --json 2>&1; echo "exit:$?"', 30000)
}

/**
 * 启动远端 OpenClaw Gateway 进程
 *
 * @param {object} instance - 实例行对象
 * @returns {Promise<{stdout: string, stderr: string, code: number}>}
 */
export async function startGateway(instance) {
  const conn = await getHostConn(instance)
  return execSimple(conn, 'openclaw gateway start --json 2>&1; echo "exit:$?"', 30000)
}

/**
 * 停止远端 OpenClaw Gateway 进程
 *
 * @param {object} instance - 实例行对象
 * @returns {Promise<{stdout: string, stderr: string, code: number}>}
 */
export async function stopGateway(instance) {
  const conn = await getHostConn(instance)
  return execSimple(conn, 'openclaw gateway stop --json 2>&1; echo "exit:$?"', 30000)
}

/**
 * 查询远端 OpenClaw Gateway 运行状态
 *
 * @param {object} instance - 实例行对象
 * @returns {Promise<{stdout: string, stderr: string, code: number}>}
 */
export async function statusGateway(instance) {
  const conn = await getHostConn(instance)
  return execSimple(conn, 'openclaw gateway status --json 2>&1', 15000)
}
