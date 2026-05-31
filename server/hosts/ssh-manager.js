/**
 * SSH 连接管理器
 * 封装 ssh2 客户端，提供连接测试、系统信息采集、交互式 Shell 会话管理
 * 内存中维护活跃的 SSH Shell 会话，供 Web Terminal 使用
 */
import { Client } from 'ssh2'
import { randomUUID } from 'crypto'

/** 活跃的 SSH Shell 会话，key 为 sessionId */
const sshSessions = new Map()

/**
 * 构建 ssh2 连接配置
 * @param {object} hostConfig - 主机配置（含解密后的明文凭证）
 */
function buildConnectConfig(hostConfig) {
  const config = {
    host: hostConfig.ip,
    port: hostConfig.sshPort || 22,
    username: hostConfig.sshUser || 'root',
    readyTimeout: 10000,
    keepaliveInterval: 10000,
  }

  if (hostConfig.authType === 'key' && hostConfig.sshKey) {
    config.privateKey = hostConfig.sshKey
    if (hostConfig.sshPassword) {
      // 私钥有密码短语
      config.passphrase = hostConfig.sshPassword
    }
  } else {
    config.password = hostConfig.sshPassword || ''
  }

  return config
}

/**
 * 测试 SSH 连接可达性，返回延迟
 * @param {object} hostConfig
 * @returns {Promise<{success: boolean, latency: number|null, error: string|null}>}
 */
export function testConnection(hostConfig) {
  return new Promise((resolve) => {
    const conn = new Client()
    const startTime = Date.now()
    let settled = false

    const done = (result) => {
      if (settled) return
      settled = true
      try { conn.end() } catch (_) {}
      resolve(result)
    }

    const timer = setTimeout(() => {
      done({ success: false, latency: null, error: 'Connection timeout (10s)' })
    }, 12000)

    conn.on('ready', () => {
      clearTimeout(timer)
      done({ success: true, latency: Date.now() - startTime, error: null })
    })

    conn.on('error', (err) => {
      clearTimeout(timer)
      done({ success: false, latency: null, error: err.message })
    })

    try {
      conn.connect(buildConnectConfig(hostConfig))
    } catch (err) {
      clearTimeout(timer)
      done({ success: false, latency: null, error: err.message })
    }
  })
}

/**
 * 通过 SSH 执行命令并返回 stdout
 * @param {Client} conn - 已就绪的 ssh2 Client
 * @param {string} cmd
 * @returns {Promise<string>}
 */
function execRemote(conn, cmd) {
  return new Promise((resolve, reject) => {
    conn.exec(cmd, (err, stream) => {
      if (err) return reject(err)
      let out = ''
      stream.on('data', (d) => { out += d.toString() })
      stream.stderr.on('data', () => {})
      stream.on('close', () => resolve(out.trim()))
    })
  })
}

/**
 * 采集远程主机系统信息（OS、CPU、内存、磁盘、运行时间）
 * @param {object} hostConfig
 * @returns {Promise<object>}
 */
export function getSystemInfo(hostConfig) {
  return new Promise((resolve, reject) => {
    const conn = new Client()

    conn.on('ready', async () => {
      try {
        const [osRelease, cpuInfo, cpuCoresInfo, kernelInfo, memInfo, dfInfo, uptimeInfo, loadAvgInfo, hostname] = await Promise.all([
          execRemote(conn, 'cat /etc/os-release 2>/dev/null || uname -s'),
          execRemote(conn, 'cat /proc/cpuinfo 2>/dev/null | grep "model name" | head -1 || sysctl -n machdep.cpu.brand_string 2>/dev/null'),
          execRemote(conn, 'nproc 2>/dev/null || sysctl -n hw.ncpu 2>/dev/null || echo ""'),
          execRemote(conn, 'uname -r 2>/dev/null || echo ""'),
          execRemote(conn, 'cat /proc/meminfo 2>/dev/null || vm_stat 2>/dev/null'),
          execRemote(conn, 'df -h / 2>/dev/null'),
          execRemote(conn, 'cat /proc/uptime 2>/dev/null || uptime'),
          execRemote(conn, 'cat /proc/loadavg 2>/dev/null || uptime 2>/dev/null || echo ""'),
          execRemote(conn, 'hostname'),
        ])

        conn.end()
        resolve(parseSystemInfo({ osRelease, cpuInfo, cpuCoresInfo, kernelInfo, memInfo, dfInfo, uptimeInfo, loadAvgInfo, hostname }))
      } catch (err) {
        conn.end()
        reject(err)
      }
    })

    conn.on('error', reject)
    conn.connect(buildConnectConfig(hostConfig))
  })
}

/** 将秒数转换为可读运行时长字符串 */
function formatUptime(seconds) {
  if (!seconds) return '-'
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor((seconds % 86400) / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const parts = []
  if (days > 0) parts.push(`${days} 天`)
  if (hours > 0) parts.push(`${hours} 小时`)
  if (minutes > 0) parts.push(`${minutes} 分钟`)
  return parts.length > 0 ? parts.join(' ') : '< 1 分钟'
}

/** 从 /proc/loadavg 或 uptime 输出中解析三段负载均值 */
function parseLoadAvg(raw) {
  // /proc/loadavg 格式: "0.12 0.34 0.56 1/100 12345"
  const procMatch = raw.match(/^([\d.]+)\s+([\d.]+)\s+([\d.]+)/)
  if (procMatch) return `${procMatch[1]}, ${procMatch[2]}, ${procMatch[3]}`
  // uptime 格式: "load average: 0.12, 0.34, 0.56" 或 "load averages: ..."
  const uptimeMatch = raw.match(/load averages?:\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/)
  if (uptimeMatch) return `${uptimeMatch[1]}, ${uptimeMatch[2]}, ${uptimeMatch[3]}`
  return null
}

/** 解析各命令输出，提取结构化系统信息（内存单位统一为字节） */
function parseSystemInfo({ osRelease, cpuInfo, cpuCoresInfo, kernelInfo, memInfo, dfInfo, uptimeInfo, loadAvgInfo, hostname }) {
  const osNameMatch = osRelease.match(/PRETTY_NAME="([^"]+)"/) || osRelease.match(/NAME="([^"]+)"/)
  const os = osNameMatch ? osNameMatch[1] : osRelease.split('\n')[0]

  const cpuMatch = cpuInfo.match(/model name\s*:\s*(.+)/i)
  const cpuModel = cpuMatch ? cpuMatch[1].trim() : 'Unknown'

  const cpuCores = cpuCoresInfo ? (parseInt(cpuCoresInfo) || null) : null
  const kernel = kernelInfo || null

  // 内存：kB → 字节
  const memTotalMatch = memInfo.match(/MemTotal:\s+(\d+)\s+kB/)
  const memAvailMatch = memInfo.match(/MemAvailable:\s+(\d+)\s+kB/)
  const memTotal = memTotalMatch ? parseInt(memTotalMatch[1]) * 1024 : null
  const memFree = memAvailMatch ? parseInt(memAvailMatch[1]) * 1024 : null
  const memUsed = memTotal && memFree ? memTotal - memFree : null

  const dfLines = dfInfo.split('\n')
  let diskTotal = null, diskUsed = null, diskPercent = null
  if (dfLines.length >= 2) {
    const parts = dfLines[1].split(/\s+/)
    diskTotal = parts[1] || null
    diskUsed = parts[2] || null
    diskPercent = parts[4] ? parseInt(parts[4]) : null
  }

  const uptimeSeconds = parseFloat(uptimeInfo.split(' ')[0]) || null

  return {
    hostname: hostname || 'Unknown',
    os,
    kernel,
    cpuModel,
    cpuCores,
    memTotal,
    memFree,
    memUsed,
    memUsagePercent: memTotal && memUsed ? Math.round((memUsed / memTotal) * 100) : null,
    disk: {
      total: diskTotal,
      used: diskUsed,
      usagePercent: diskPercent,
    },
    uptime: formatUptime(uptimeSeconds),
    uptimeSeconds,
    loadAvg: parseLoadAvg(loadAvgInfo || ''),
    collectedAt: new Date().toISOString(),
  }
}

/**
 * 创建交互式 SSH Shell 会话
 * @param {object} hostConfig
 * @param {string} hostId
 * @returns {Promise<{sessionId: string}>}
 */
export function createShellSession(hostConfig, hostId) {
  return new Promise((resolve, reject) => {
    const sessionId = randomUUID()
    const conn = new Client()

    conn.on('ready', () => {
      conn.shell({ term: 'xterm-256color', cols: 80, rows: 24 }, (err, stream) => {
        if (err) {
          conn.end()
          return reject(err)
        }

        sshSessions.set(sessionId, {
          conn,
          stream,
          hostId,
          clients: new Set(),
          createdAt: Date.now(),
        })

        resolve({ sessionId })
      })
    })

    conn.on('error', reject)
    conn.connect(buildConnectConfig(hostConfig))
  })
}

/**
 * 向 Shell 会话写入输入数据
 * @param {string} sessionId
 * @param {string} data
 */
export function writeToSession(sessionId, data) {
  const session = sshSessions.get(sessionId)
  if (!session) throw new Error(`SSH session ${sessionId} not found`)
  session.stream.write(data)
}

/**
 * 调整 Shell 窗口大小
 * @param {string} sessionId
 * @param {number} cols
 * @param {number} rows
 */
export function resizeSession(sessionId, cols, rows) {
  const session = sshSessions.get(sessionId)
  if (!session) throw new Error(`SSH session ${sessionId} not found`)
  session.stream.setWindow(rows, cols, 0, 0)
}

/**
 * 注册 SSE 客户端以接收 Shell 输出，返回取消注册的清理函数
 * @param {string} sessionId
 * @param {object} res - Express Response 对象
 * @returns {Function|null}
 */
export function attachSseClient(sessionId, res) {
  const session = sshSessions.get(sessionId)
  if (!session) return null

  session.clients.add(res)

  /** 将 SSH 输出广播给所有已注册的 SSE 客户端 */
  const onData = (data) => {
    const chunk = Buffer.isBuffer(data) ? data.toString('base64') : Buffer.from(data).toString('base64')
    for (const client of session.clients) {
      try {
        client.write(`data: ${JSON.stringify({ type: 'output', data: chunk })}\n\n`)
      } catch (_) {
        session.clients.delete(client)
      }
    }
  }

  // 只在第一个客户端连接时绑定 stream 事件，避免重复绑定
  if (session.clients.size === 1) {
    session.stream.on('data', onData)
    session.stream.stderr.on('data', onData)
    session._onData = onData

    session.stream.on('close', () => {
      for (const client of session.clients) {
        try {
          client.write(`data: ${JSON.stringify({ type: 'close' })}\n\n`)
        } catch (_) {}
      }
      closeSession(sessionId)
    })
  }

  return () => {
    if (session) session.clients.delete(res)
  }
}

/**
 * 关闭并清理 SSH Shell 会话
 * @param {string} sessionId
 */
export function closeSession(sessionId) {
  const session = sshSessions.get(sessionId)
  if (!session) return

  try { session.stream.end() } catch (_) {}
  try { session.conn.end() } catch (_) {}
  sshSessions.delete(sessionId)
}

/** 获取所有活跃会话数 */
export function getActiveSessions() {
  return sshSessions.size
}
