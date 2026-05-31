/**
 * TailScale 模块加解密工具
 * 复用主机管理模块的 AES-256-GCM 加解密函数（同一密钥 HOST_ENCRYPTION_KEY）
 * 加密格式：iv:authTag:ciphertext（均为 hex，冒号分隔）
 */
export { encryptField, decryptField } from '../hosts/crypto.js'
