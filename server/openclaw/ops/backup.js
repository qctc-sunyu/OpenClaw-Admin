/**
 * OpenClaw 远端备份操作
 * 在远端主机上创建备份，可选将备份文件通过 SSH 下载到本地
 */
import { execSimple } from '../deployer/ssh-runner.js'
import { decryptField } from '../crypto.js'
import pool from '../db.js'
import { createBackup } from '../repository.js'
import { createWriteStream, mkdirSync } from 'fs'
import { join } from 'path'
import os from 'os'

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
 * 在远端主机上创建 OpenClaw 备份，可选下载到本地
 *
 * @param {object} instance - 实例行对象
 * @param {object} opts - 备份选项
 * @param {boolean} [opts.includeWorkspace=true] - 是否包含工作区文件
 * @param {boolean} [opts.download=false] - 是否下载备份文件到本地
 * @param {string} [operator='system'] - 操作人
 * @returns {Promise<object>} 备份结果（backupId/filename/localPath/sizeBytes/checksumSha256/downloaded）
 */
export async function createRemoteBackup(instance, opts = {}, operator = 'system') {
  const { includeWorkspace = true, download = false } = opts
  // 用时间戳生成远端临时目录名，避免冲突
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const remotePath = `/tmp/oc-bk-${ts}`
  const noWs = includeWorkspace ? '' : '--no-include-workspace'
  const conn = await getConn(instance)

  // 在远端创建备份文件
  const res = await execSimple(
    conn,
    `openclaw backup create --output ${remotePath} ${noWs} --verify --json 2>&1 | tail -5`,
    300000,
  )
  if (res.code !== 0) throw new Error('Backup creation failed: ' + res.stderr)

  // 查找远端生成的 .tar.gz 文件路径
  const lsRes = await execSimple(conn, `ls ${remotePath}/*.tar.gz 2>/dev/null | head -1`, 10000)
  const remoteFile = lsRes.stdout.trim()
  if (!remoteFile) throw new Error('Backup file not found on remote')

  const filename = remoteFile.split('/').pop()

  // 如果不需要下载，直接返回远端路径信息
  if (!download) {
    return { filename, remotePath: remoteFile, downloaded: false }
  }

  // 准备本地存储目录
  const backupRoot = process.env.BACKUP_ROOT || join(os.homedir(), '.openclaw-admin', 'backups')
  const localDir = join(backupRoot, 'openclaw', instance.id)
  mkdirSync(localDir, { recursive: true })
  const localPath = join(localDir, filename)

  // 获取远端文件大小
  const catRes = await execSimple(conn, `wc -c < "${remoteFile}"`, 10000)
  const sizeBytes = parseInt(catRes.stdout.trim()) || 0

  // 获取远端文件 SHA256 校验和
  const { stdout: sha256Res } = await execSimple(conn, `sha256sum "${remoteFile}" | awk '{print $1}'`, 10000)

  // 通过 SSH cat 命令将远端文件流式下载到本地
  const { Client } = await import('ssh2')
  const sshConn = new Client()
  await new Promise((resolve, reject) => {
    sshConn.on('ready', () => {
      sshConn.exec(`cat "${remoteFile}"`, (err, stream) => {
        if (err) return reject(err)
        const ws = createWriteStream(localPath)
        stream.pipe(ws)
        ws.on('finish', resolve)
        ws.on('error', reject)
      })
    })
    sshConn.on('error', reject)
    sshConn.connect({
      host: conn.ip,
      port: conn.sshPort,
      username: conn.sshUser,
      privateKey: conn.sshKey || undefined,
      password: conn.sshPassword || undefined,
    })
  })
  sshConn.end()

  // 清理远端临时目录
  await execSimple(conn, `rm -rf "${remotePath}" 2>/dev/null || true`, 10000)

  // 将备份记录写入数据库
  const backupId = await createBackup({
    instanceId: instance.id,
    filename,
    sizeBytes,
    remotePath: null,
    localPath,
    checksumSha256: sha256Res.trim(),
    createdBy: operator,
  })

  return {
    backupId,
    filename,
    localPath,
    sizeBytes,
    checksumSha256: sha256Res.trim(),
    downloaded: true,
  }
}
