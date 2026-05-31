/**
 * OpenClaw 卸载操作
 * 通过 SSH 在远端主机上执行 openclaw uninstall 命令，以流式方式返回执行过程
 */
import { execStream } from '../deployer/ssh-runner.js'
import { decryptField } from '../crypto.js'
import pool from '../db.js'

/**
 * 从数据库读取主机信息并构建 SSH 连接配置
 *
 * @param {object} instance - 实例行对象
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
 * 卸载范围标志映射
 * service: 仅停止并移除服务/守护进程
 * stateAndWorkspace: 同时删除状态文件和工作区
 * all: 完全卸载（二进制 + 状态 + 工作区）
 */
const SCOPE_FLAGS = {
  'service': '--service',
  'stateAndWorkspace': '--state --workspace',
  'all': '--all',
}

/**
 * 在远端主机上执行 OpenClaw 卸载
 * 返回流式 EventEmitter（stdout/stderr/close/error 事件）
 *
 * @param {object} instance - 实例行对象
 * @param {string} [scope='service'] - 卸载范围（service/stateAndWorkspace/all）
 * @returns {Promise<EventEmitter>} 流式执行器
 */
export function uninstallOpenClaw(instance, scope = 'service') {
  const flags = SCOPE_FLAGS[scope] || '--service'
  const script = `#!/bin/bash
set -euo pipefail
echo "::stage::uninstall"
openclaw uninstall ${flags} --yes --non-interactive 2>&1
echo "::stage::done"
`
  return getHostConn(instance).then(conn => execStream(conn, script, 120000))
}
