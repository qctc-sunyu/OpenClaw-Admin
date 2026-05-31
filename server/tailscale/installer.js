/**
 * TailScale SSH 安装器
 * 通过 ssh2 连接远端主机，检测 OS，安装并加入 Tailscale
 * sudo 密码仅存在于函数入参内存中，不落盘、不进日志（provisioning.md §3.2 / §3.3）
 */
import { Client as SshClient } from 'ssh2'
import { findById } from '../hosts/repository.js'

/**
 * 在远端执行命令，实时推送 stdout/stderr 到 onData 回调
 * @returns {Promise<number>} 退出码
 */
function execRemote(conn, cmd, stdinData, onData) {
  return new Promise((resolve, reject) => {
    conn.exec(cmd, (err, stream) => {
      if (err) return reject(err)
      if (stdinData) { stream.write(stdinData); stream.end() }
      stream.on('data', (d) => onData(d.toString()))
      stream.stderr.on('data', (d) => onData('[stderr] ' + d.toString()))
      stream.on('close', (code) => resolve(code || 0))
      stream.on('error', reject)
    })
  })
}

/** 检测远端操作系统，返回 'linux' | 'darwin' | 'unknown' */
async function detectOs(conn, onData) {
  let os = 'unknown'
  await execRemote(conn, 'uname -s', null, (line) => {
    onData(line)
    const l = line.trim().toLowerCase()
    if (l.includes('linux')) os = 'linux'
    else if (l.includes('darwin')) os = 'darwin'
  })
  return os
}

/**
 * 将任意字符串转为合法的 DNS 标签（Tailscale hostname 要求）
 * 规则：只含 a-z 0-9 -，不以 - 开头或结尾，最长 63 字符
 */
function sanitizeHostname(name) {
  const safe = (name || 'openclaw-host')
    .toLowerCase()
    .replace(/[^a-z0-9\-]/g, '-')   // 非法字符替换为 -
    .replace(/^-+|-+$/g, '')         // 去除首尾 -
    .replace(/-{2,}/g, '-')          // 合并连续 -
    .slice(0, 63)
  return safe || 'openclaw-host'
}

/** 在 Linux 上执行安装（auth key 嵌入脚本变量，通过 stdin 传脚本本体） */
async function installOnLinux(conn, { authKey, hostname, tags, enableSsh, sudoStrategy, sudoPassword }, onData) {
  const safeHostname = sanitizeHostname(hostname)
  if (safeHostname !== hostname) {
    onData(`[info] hostname "${hostname}" 含非法字符，已自动转换为 "${safeHostname}"`)
  }
  const tagsCsv = (tags || []).join(',')
  const sshFlag = enableSsh !== false ? '--ssh' : ''
  const tagsFlag = tagsCsv ? `--advertise-tags=${tagsCsv}` : ''

  // auth key 直接嵌入脚本变量（通过 stdin 传脚本，不出现在命令行参数，ps aux 不可见）
  // exec channel 非交互模式不写 bash history，不存在历史泄漏风险
  const escapedKey = authKey.replace(/'/g, "'\\''")
  const script = [
    'set -euo pipefail',
    `TS_AUTHKEY='${escapedKey}'`,
    'export TS_AUTHKEY',
    'if command -v tailscale >/dev/null 2>&1; then',
    '  echo "[info] tailscale already installed: $(tailscale version | head -n1)"',
    'else',
    '  echo "[info] installing tailscale..."',
    '  curl -fsSL https://tailscale.com/install.sh | sh',
    'fi',
    'if command -v systemctl >/dev/null 2>&1; then',
    '  systemctl enable --now tailscaled 2>/dev/null || true',
    'fi',
    `tailscale up --authkey="$TS_AUTHKEY" --hostname="${safeHostname}" ${tagsFlag} ${sshFlag} --accept-dns=false --accept-routes=false --netfilter-mode=off`,
    'unset TS_AUTHKEY',
    'TS_IP=$(tailscale ip -4 2>/dev/null | head -n1 || echo "")',
    'echo "[done] tailscale_ip=$TS_IP"',
  ].join('\n')

  // stdin 只包含脚本本身（auth key 已嵌入脚本变量，不再作为独立首行）
  const stdinData = script + '\n'

  let cmdPrefix = ''
  if (sudoStrategy === 'nopasswd') {
    cmdPrefix = 'sudo '
  } else if (sudoStrategy === 'password' && sudoPassword) {
    // sudo 密码通过 echo | sudo -S 传入，不存磁盘不进日志
    cmdPrefix = `echo '${sudoPassword.replace(/'/g, "'\\''")}' | sudo -S `
  }
  // sudoStrategy === 'root' 无前缀

  const exitCode = await execRemote(conn, `${cmdPrefix}bash -s`, stdinData, onData)
  if (exitCode !== 0) throw new Error(`安装脚本退出码: ${exitCode}`)
}

/** 等待 tailscale ip 可用，最多重试 3 次（间隔 2s） */
async function getTailscaleIp(conn, onData) {
  for (let i = 0; i < 3; i++) {
    let ip = ''
    await execRemote(conn, 'tailscale ip -4 2>/dev/null | head -n1', null, (line) => {
      onData(line)
      const t = line.trim()
      if (t.startsWith('100.')) ip = t
    })
    if (ip) return ip
    if (i < 2) await new Promise(r => setTimeout(r, 2000))
  }
  return null
}

/**
 * 主入口：通过 SSH 安装 Tailscale 并加入 Tailnet
 * @param {string} hostId
 * @param {{tags?: string[], enableSsh?: boolean, sudoStrategy?: string, sudoPassword?: string, authKey: string, hostname?: string}} opts
 * @param {(line: string) => void} onLog
 * @param {(phase: string) => void} onPhase
 * @returns {Promise<{tailscaleIp: string|null}>}
 */
export async function runSshInstall(hostId, opts, onLog, onPhase) {
  const host = await findById(hostId, true)
  if (!host) throw new Error('主机不存在')

  return new Promise((resolve, reject) => {
    const conn = new SshClient()

    conn.on('ready', async () => {
      onPhase('connecting')
      onLog(`[connecting] ${host.ip}:${host.sshPort}`)
      try {
        const osType = await detectOs(conn, onLog)
        onLog(`[detect-os] ${osType}`)

        if (osType === 'darwin') {
          conn.end()
          return reject(new Error('macOS 目标机需手动预装 Tailscale.app 并授权 System Extension'))
        }
        if (osType !== 'linux') {
          conn.end()
          return reject(new Error(`不支持的操作系统: ${osType}`))
        }

        onPhase('installing')
        await installOnLinux(conn, {
          authKey: opts.authKey,
          hostname: opts.hostname || host.name,
          tags: opts.tags || [],
          enableSsh: opts.enableSsh !== false,
          sudoStrategy: opts.sudoStrategy || 'root',
          sudoPassword: opts.sudoPassword || null,
        }, onLog)

        onPhase('joining')
        const tailscaleIp = await getTailscaleIp(conn, onLog)
        onLog(`[done] tailscale_ip=${tailscaleIp || '(未获取到)'}`)

        conn.end()
        resolve({ tailscaleIp })
      } catch (err) {
        conn.end()
        reject(err)
      }
    })

    conn.on('error', reject)

    const connectOpts = {
      host: host.ip,
      port: host.sshPort || 22,
      username: host.sshUser || 'root',
      readyTimeout: 30000,
    }
    if (host.authType === 'key' && host.sshKey) {
      connectOpts.privateKey = host.sshKey
    } else if (host.sshPassword) {
      connectOpts.password = host.sshPassword
    }

    conn.connect(connectOpts)
  })
}
