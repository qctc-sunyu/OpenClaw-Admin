/**
 * TailScale 模块数据库连接
 * 直接复用主机管理模块的 PG 连接池（同一 PG 实例、同一数据库）
 */
export { default as pool } from '../hosts/db.js'
export { default } from '../hosts/db.js'
