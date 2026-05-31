/**
 * PostgreSQL 连接池
 * 从环境变量读取连接配置，供主机管理模块所有子模块共享使用
 */
import pg from 'pg'
import { readFileSync, existsSync } from 'fs'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'
import { parse } from 'dotenv'

const { Pool } = pg

const __dirname = dirname(fileURLToPath(import.meta.url))
const envPath = join(__dirname, '../../.env')

/** 从 .env 文件读取 PG 相关配置，兼容未设置时的默认值 */
function loadPgConfig() {
  let parsed = {}
  if (existsSync(envPath)) {
    parsed = parse(readFileSync(envPath, 'utf-8'))
  }
  return {
    host: parsed.PG_HOST || 'localhost',
    port: parseInt(parsed.PG_PORT || '5432', 10),
    user: parsed.PG_USER || 'postgres',
    password: parsed.PG_PASSWORD || 'postgres',
    database: parsed.PG_DATABASE || 'openclaw_admin',
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
  }
}

const pool = new Pool(loadPgConfig())

pool.on('error', (err) => {
  console.error('[Hosts DB] Unexpected pool error:', err.message)
})

export default pool
