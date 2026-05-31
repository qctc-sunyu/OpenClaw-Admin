/**
 * AES-256-GCM 字段加解密工具
 * 用于对 SSH 密码、私钥等敏感字段进行存储加密
 * 加密输出格式：iv:authTag:ciphertext（均为 hex 字符串，冒号分隔）
 */
import crypto from 'crypto'
import { readFileSync, writeFileSync, existsSync } from 'fs'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const envPath = join(__dirname, '../../.env')

const ALGORITHM = 'aes-256-gcm'

/** 获取加密密钥，若未配置则自动生成并写入 .env */
function getEncryptionKey() {
  let keyBase64 = process.env.HOST_ENCRYPTION_KEY

  if (!keyBase64) {
    // 尝试从 .env 文件读取
    if (existsSync(envPath)) {
      const content = readFileSync(envPath, 'utf-8')
      const match = content.match(/^HOST_ENCRYPTION_KEY=(.+)$/m)
      if (match) {
        keyBase64 = match[1].trim()
        process.env.HOST_ENCRYPTION_KEY = keyBase64
      }
    }
  }

  if (!keyBase64) {
    // 自动生成并写入 .env，避免每次重启密钥变化导致已加密数据无法解密
    const newKey = crypto.randomBytes(32).toString('base64')
    console.warn('[Hosts Crypto] HOST_ENCRYPTION_KEY not set, generating and saving to .env')
    const line = `\nHOST_ENCRYPTION_KEY=${newKey}\n`
    if (existsSync(envPath)) {
      writeFileSync(envPath, readFileSync(envPath, 'utf-8') + line)
    } else {
      writeFileSync(envPath, line)
    }
    process.env.HOST_ENCRYPTION_KEY = newKey
    keyBase64 = newKey
  }

  const keyBuf = Buffer.from(keyBase64, 'base64')
  if (keyBuf.length !== 32) {
    throw new Error(`[Hosts Crypto] HOST_ENCRYPTION_KEY must decode to 32 bytes, got ${keyBuf.length}`)
  }
  return keyBuf
}

/**
 * 加密字段值
 * @param {string|null|undefined} plaintext
 * @returns {string|null} 格式 "iv:authTag:ciphertext"，输入为空则返回 null
 */
export function encryptField(plaintext) {
  if (plaintext === null || plaintext === undefined || plaintext === '') return null

  const key = getEncryptionKey()
  const iv = crypto.randomBytes(12) // GCM 推荐 12 字节
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv)

  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  const authTag = cipher.getAuthTag()

  return `${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`
}

/**
 * 解密字段值
 * @param {string|null|undefined} ciphertext 格式 "iv:authTag:ciphertext"
 * @returns {string|null} 明文，输入为空则返回 null
 */
export function decryptField(ciphertext) {
  if (ciphertext === null || ciphertext === undefined || ciphertext === '') return null

  const key = getEncryptionKey()
  const parts = ciphertext.split(':')
  if (parts.length !== 3) {
    throw new Error('[Hosts Crypto] Invalid ciphertext format')
  }

  const [ivHex, authTagHex, encryptedHex] = parts
  const iv = Buffer.from(ivHex, 'hex')
  const authTag = Buffer.from(authTagHex, 'hex')
  const encrypted = Buffer.from(encryptedHex, 'hex')

  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv)
  decipher.setAuthTag(authTag)

  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()])
  return decrypted.toString('utf8')
}
