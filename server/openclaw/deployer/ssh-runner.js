/**
 * SSH 流式执行器
 * 封装 ssh2 库，提供流式（execStream）和简单阻塞（execSimple）两种执行模式
 */
import { Client } from 'ssh2'
import { EventEmitter } from 'events'

/**
 * 在远程主机上以流式方式执行 bash 脚本
 * 返回 EventEmitter，发出 stdout/stderr/close/error 事件
 *
 * @param {object} hostConfig - SSH 连接配置（ip/sshPort/sshUser/authType/sshKey/sshPassword）
 * @param {string} script - 要通过 stdin 传入的 bash 脚本内容
 * @param {number} timeoutMs - 超时毫秒数，默认 20 分钟
 * @returns {EventEmitter} 流式执行器事件发射器
 */
export function execStream(hostConfig, script, timeoutMs = 1200000) {
  const emitter = new EventEmitter()
  const conn = new Client()
  let wrapperPid = null
  let finished = false

  // 确保只触发一次 close 事件
  const done = (code) => {
    if (finished) return
    finished = true
    try { conn.end() } catch {}
    emitter.emit('close', code)
  }

  // 超时保护
  const timer = setTimeout(() => {
    emitter.emit('stderr', Buffer.from('\n::error::timeout\n'))
    done(124)
  }, timeoutMs)

  conn.on('ready', () => {
    console.log(`[SSH] 连接就绪 ${hostConfig.ip}:${hostConfig.sshPort || 22} (user=${hostConfig.sshUser || 'root'})`)
    conn.exec('bash -s', (err, stream) => {
      if (err) {
        console.error(`[SSH] exec 启动失败: ${err.message}`)
        clearTimeout(timer)
        return done(-1)
      }
      console.log(`[SSH] 脚本开始执行（bash -s），脚本长度=${script.length} 字节`)
      stream.on('data', (data) => emitter.emit('stdout', data))
      stream.stderr.on('data', (data) => emitter.emit('stderr', data))
      stream.on('close', (code) => {
        console.log(`[SSH] 脚本执行结束，exit code=${code}`)
        clearTimeout(timer)
        done(code)
      })
      // 通过 stdin 传入脚本内容
      stream.stdin.write(script)
      stream.stdin.end()
    })
  })

  conn.on('error', (err) => {
    console.error(`[SSH] 连接错误 ${hostConfig.ip}:${hostConfig.sshPort || 22} → ${err.message}`)
    clearTimeout(timer)
    emitter.emit('error', err)
    done(-1)
  })

  // 允许外部发送 kill 信号给远端包装进程
  emitter.kill = (signal = 'TERM') => {
    if (wrapperPid) conn.exec(`kill -${signal} ${wrapperPid} 2>/dev/null || true`, () => {})
  }
  // 由 session.js 在解析到 wrapper-pid 元数据后调用
  emitter.setWrapperPid = (pid) => { wrapperPid = pid }

  conn.connect(buildConnectConfig(hostConfig))
  return emitter
}

/**
 * 在远程主机上执行单条命令，等待结果返回
 *
 * @param {object} hostConfig - SSH 连接配置
 * @param {string} cmd - 要执行的命令
 * @param {number} timeoutMs - 超时毫秒数，默认 10s
 * @returns {Promise<{stdout: string, stderr: string, code: number}>}
 */
export function execSimple(hostConfig, cmd, timeoutMs = 10000) {
  return new Promise((resolve) => {
    const conn = new Client()
    let stdout = '', stderr = '', resolved = false

    const finish = (code) => {
      if (resolved) return
      resolved = true
      try { conn.end() } catch {}
      resolve({ stdout: stdout.trim(), stderr: stderr.trim(), code })
    }

    const timer = setTimeout(() => finish(124), timeoutMs)
    conn.on('ready', () => {
      conn.exec(cmd, (err, stream) => {
        if (err) { clearTimeout(timer); return finish(-1) }
        stream.on('data', d => { stdout += d.toString() })
        stream.stderr.on('data', d => { stderr += d.toString() })
        stream.on('close', code => { clearTimeout(timer); finish(code) })
      })
    })
    conn.on('error', (err) => {
      console.error(`[SSH:simple] 连接错误 ${hostConfig.ip} → ${err.message}`)
      clearTimeout(timer)
      finish(-1)
    })
    conn.connect(buildConnectConfig(hostConfig))
  })
}

/**
 * 将业务层主机配置对象转换为 ssh2 connect 参数
 *
 * @param {object} hc - 主机连接配置
 * @returns {object} ssh2 connect 配置
 */
function buildConnectConfig(hc) {
  const cfg = {
    host: hc.ip,
    port: hc.sshPort || 22,
    username: hc.sshUser || 'root',
    readyTimeout: 15000,
    keepaliveInterval: 10000,
  }
  if (hc.authType === 'key' && hc.sshKey) {
    cfg.privateKey = hc.sshKey
    if (hc.sshPassword) cfg.passphrase = hc.sshPassword
  } else {
    cfg.password = hc.sshPassword || ''
  }
  return cfg
}
