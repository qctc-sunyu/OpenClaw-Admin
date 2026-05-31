/**
 * OpenClaw 版本更新操作
 * 通过 SSH 在远端主机上执行 openclaw update 命令，以流式方式返回执行过程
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
 * 在远端主机上执行 OpenClaw 版本更新
 * 返回流式 EventEmitter（stdout/stderr/close/error 事件）
 *
 * @param {object} instance - 实例行对象
 * @param {object} opts - 更新选项
 * @param {string} [opts.channel='stable'] - 更新通道
 * @param {string} [opts.tag] - 指定版本 tag
 * @param {boolean} [opts.skipRestart=false] - 更新后不重启 gateway
 * @param {boolean} [opts.dryRun=false] - 仅预览不执行
 * @returns {Promise<EventEmitter>} 流式执行器
 */
export function updateOpenClaw(instance, opts = {}) {
  const { channel = 'stable', tag, skipRestart = false, dryRun = false } = opts
  const flags = [
    channel ? `--channel ${channel}` : '',
    tag ? `--tag ${tag}` : '',
    skipRestart ? '--no-restart' : '',
    dryRun ? '--dry-run' : '',
    '--json',
  ].filter(Boolean).join(' ')

  const script = `#!/bin/bash
set -euo pipefail
echo "::stage::update"
openclaw update ${flags} 2>&1
FINAL_VER=$(openclaw --version 2>/dev/null | head -n1 || echo '')
echo "::meta::final-version::$FINAL_VER"
echo "::stage::done"
`
  return getHostConn(instance).then(conn => execStream(conn, script, 1200000))
}
