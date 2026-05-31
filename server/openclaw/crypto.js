/**
 * OpenClaw 凭据加解密
 * 复用 server/hosts/crypto.js 的 AES-256-GCM 实现，共享同一个 HOST_ENCRYPTION_KEY
 */
export { encryptField, decryptField } from '../hosts/crypto.js'

/**
 * 生成脱敏提示（前4位 + ... + 后4位）
 * @param {string|null} plaintext
 * @returns {string|null}
 */
export function makeHint(plaintext) {
  if (!plaintext || plaintext.length < 8) return null
  return plaintext.slice(0, 4) + '...' + plaintext.slice(-4)
}
