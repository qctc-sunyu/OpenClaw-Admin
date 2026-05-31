/**
 * OpenClaw 诊断操作
 * 通过 SSH 在远端主机上执行 openclaw doctor 命令，检测并可选修复常见问题
 */
import { execSimple } from '../deployer/ssh-runner.js'
import { decryptField } from '../crypto.js'
import pool from '../db.js'

/**
 * 从数据库读取主机信息并构建 SSH 连接配置
 *
 * @param {object} instance - 实例行对象
 * @returns {Promise<object>} SSH 连接配置
 */
async function getConn(instance) {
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
 * 在远端主机上执行 openclaw doctor 诊断
 *
 * @param {object} instance - 实例行对象
 * @param {object} opts - 诊断选项
 * @param {boolean} [opts.fix=false] - 是否自动修复发现的问题
 * @returns {Promise<{stdout: string, stderr: string, code: number}>}
 */
export async function runDoctor(instance, opts = {}) {
  const { fix = false } = opts
  const flags = ['--non-interactive', fix ? '--fix' : ''].filter(Boolean).join(' ')
  const conn = await getConn(instance)
  return execSimple(conn, `openclaw doctor ${flags} --json 2>&1`, 60000)
}
