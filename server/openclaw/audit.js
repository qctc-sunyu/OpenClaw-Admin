/**
 * OpenClaw 运维审计日志模块
 * 复用 host_audit_logs 表，追加 OpenClaw 专属 action 类型
 */
import { writeAuditLog } from '../hosts/audit.js'

/** OpenClaw 运维动作常量 */
export const OC_ACTIONS = Object.freeze({
  DEPLOY_START:   'openclaw_deploy_start',
  DEPLOY_SUCCEED: 'openclaw_deploy_succeed',
  DEPLOY_FAIL:    'openclaw_deploy_fail',
  DEPLOY_CANCEL:  'openclaw_deploy_cancel',
  RESTART:        'openclaw_restart',
  START:          'openclaw_start',
  STOP:           'openclaw_stop',
  UPDATE:         'openclaw_update',
  UNINSTALL:      'openclaw_uninstall',
  BACKUP_CREATE:  'openclaw_backup_create',
  BACKUP_DELETE:  'openclaw_backup_delete',
  DOCTOR:         'openclaw_doctor',
  HEALTH:         'openclaw_health',
  SET_DEFAULT:    'openclaw_set_default_gateway',
  UNSET_DEFAULT:  'openclaw_unset_default_gateway',
})

/**
 * 写入 OpenClaw 运维审计日志
 * @param {string} hostId
 * @param {string} action - OC_ACTIONS 常量之一
 * @param {string} operator
 * @param {object} [meta] - 附加元数据（instance_id、deployment_id 等）
 */
export async function writeOcAuditLog(hostId, action, operator, meta) {
  const detail = meta ? JSON.stringify(meta) : null
  await writeAuditLog(hostId, action, operator, detail)
}
