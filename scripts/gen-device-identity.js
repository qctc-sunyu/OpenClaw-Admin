#!/usr/bin/env node
// 生成固定 Ed25519 设备身份并写入 .env
// 用法: node scripts/gen-device-identity.js

import { generateKeyPairSync, createHash } from 'crypto'
import { readFileSync, writeFileSync, existsSync } from 'fs'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const envPath = join(__dirname, '../.env')

const { publicKey, privateKey } = generateKeyPairSync('ed25519')
const pubRaw = publicKey.export({ type: 'spki', format: 'der' }).slice(-32)
const privRaw = privateKey.export({ type: 'pkcs8', format: 'der' }).slice(-32)
const toB64Url = b => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

const pub = toB64Url(pubRaw)
const priv = toB64Url(privRaw)
const deviceId = createHash('sha256').update(pubRaw).digest('hex')

let content = existsSync(envPath) ? readFileSync(envPath, 'utf-8') : ''
const fields = {
  OPENCLAW_DEVICE_ID: deviceId,
  OPENCLAW_DEVICE_PUBLIC_KEY: pub,
  OPENCLAW_DEVICE_PRIVATE_KEY: priv,
}
for (const [key, val] of Object.entries(fields)) {
  const re = new RegExp(`^${key}=.*$`, 'm')
  if (re.test(content)) {
    content = content.replace(re, `${key}=${val}`)
  } else {
    content += (content.endsWith('\n') || !content ? '' : '\n') + `${key}=${val}\n`
  }
}
writeFileSync(envPath, content, 'utf-8')

console.log('Device identity written to .env')
console.log(`  OPENCLAW_DEVICE_ID=${deviceId}`)
console.log(`  OPENCLAW_DEVICE_PUBLIC_KEY=${pub}`)
