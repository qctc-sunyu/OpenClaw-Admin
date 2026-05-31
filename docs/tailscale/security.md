# TailScale 模块 — 安全策略

本文档梳理 TailScale 模块面临的**安全风险矩阵**、**凭证管理策略**、**审计与限流**、
**发布到公网前的 Checklist**。

---

## 1. 风险矩阵

| 编号 | 风险 | 影响 | 可能性 | 级别 | 缓解 |
|------|------|------|--------|------|------|
| R1 | Tailscale API Key 泄漏 | 攻击者全权控制整个 Tailnet（增删设备、改 ACL） | 低 | **关键** | AES-256-GCM 加密存储；仅后端使用；脱敏返回；支持"一键撤销"并引导到 TS 官网删除 |
| R2 | Provisioning Auth Key 泄漏（脚本内嵌） | 攻击者可往 tailnet 中加入任意设备 | 中 | **高** | 一次性使用 + preauthorized + 10min TTL + 用完立即 DELETE；脚本走 HTTPS；token 随机 32B |
| R3 | 方式 A：Auth Key 出现在远程 shell history | SSH 主机被入侵后历史文件暴露 key | 中 | **高** | env 传参 + stdin read + 立即 unset；不在命令行拼接 |
| R4 | 公开端点 `/provision/:token/install.sh` 被扫描 | 遍历尝试攻入 | 低 | 中 | 32B 随机 hex（2^256 空间）+ TTL + 单次消费 + IP/Token 双维度限流 |
| R5 | 公开 `/callback` 被伪造 | 伪造成功状态污染本地记录 | 中 | 中 | callback 仅保存 payload，**不**推进 token 状态；以 TS 官方设备列表为权威 |
| R6 | ACL 错误导致自锁 | 失去对 Tailnet 的访问权 | 高 | **高** | 保存前强制 validate + diff 预览 + 90 天历史回滚 + 红色警示 |
| R7 | ETag 冲突覆盖他人修改 | 协作者修改被吞 | 低 | 中 | ETag 乐观锁（Tailscale 原生 412 响应透传） |
| R8 | Tailscale API 限流 | 前端频繁报错 | 中 | 中 | 30s 轮询 + 指数退避 + 同 URL 单飞；调用失败不级联重试 |
| R9 | sudo 密码泄漏到日志 | 攻击者拿到 root | 低 | **高** | 密码仅存请求上下文内存；不写 DB、不写 log；执行失败只回"sudo 鉴权失败" |
| R10 | `curl \| bash` 中间人替换 | 目标机被植入恶意代码 | 低 | 中 | 脚本模板固定走 `https://tailscale.com/install.sh`；admin 自身必须 HTTPS；UI 提供"查看完整脚本"供审阅 |
| R11 | 方式 C 脚本文件被多次分发 | 一个 token 被多个设备接入 | 低 | 中 | 首次命中即绑定一台；token 状态到 `used` 后拒绝再匹配 |
| R12 | Personal 账号无 Webhook | 无法被动接收事件 | — | 低 | 改用 15/30s 轮询（设计已处理） |
| R13 | 远程 OS 安装脚本来自上游 | `tailscale.com/install.sh` 被篡改 | 极低 | 低 | 官方域名可信；SRI 不可行（脚本动态）；UI 可展示脚本内容供审阅 |
| R14 | 主机表中 SSH 凭证被解密查看 | 原有 hosts 模块风险 | 低 | 中 | 复用现有 crypto 模块；不新增风险；加"通过 TS SSH 连接"选项后可逐步淘汰保存密码的主机 |
| R15 | Provision token 被截获（内网 admin 未启用 HTTPS） | 方式 B 的 URL 被第三方抓取 | 低 | 中 | 生产环境强制 HTTPS；开发内网允许 HTTP（警告标志） |

---

## 2. 凭证管理策略

### 2.1 Tailscale API Key（`ts_account.api_key_enc`）

| 控制项 | 策略 |
|-------|------|
| 存储 | AES-256-GCM 加密；密钥来自 `.env HOST_ENCRYPTION_KEY`（与主机模块共用） |
| 读取 | 仅在调用 Tailscale API 前解密到内存；调用结束后变量 GC |
| 展示 | 前端只能看到 `apiKeyHint`（`tskey-api-abcd…1234`），永不可见完整 key |
| 轮换 | UI 提供"撤销并重新配置"按钮，引导用户到 TS 官网删除旧 key 再输入新 key |
| 传输 | 用户录入时走 HTTPS；admin 在 HTTP 模式下此页禁用（启动报错） |
| 审计 | `account.configure`、`account.verify`、`account.delete` 三种 action 全量入 `ts_audit_log` |

### 2.2 Provisioning Auth Key（`ts_auth_key.raw_key_enc`）

| 控制项 | 策略 |
|-------|------|
| 生成 | 调用 Tailscale 原生 `POST /keys`，属性：`reusable=false, ephemeral=false, preauthorized=true, expirySeconds=600` |
| 存储 | AES-256-GCM 加密存 `raw_key_enc`；仅创建时留存；展示/使用后立即 `UPDATE ... SET raw_key_enc=NULL` |
| 使用 | 方式 A：env + stdin + 远端立即 unset；方式 B/C：嵌入脚本文本，响应结束后 admin 内存不保留 |
| 撤销 | 绑定设备成功后主动 `DELETE /keys/{id}`；token 过期时一并撤销 |
| 审计 | `authkey.create` / `authkey.reveal` / `authkey.delete` 入 `ts_audit_log` |

### 2.3 手动创建的 Auth Key（用户在 Auth Keys 页新建）

- **仅一次性展示明文**（决策 D5）
- 展示倒计时 60s，超时自动关闭且 DB 字段清零
- UI 提供"已保存好"确认按钮，点击即刻清零
- 无法再次 reveal 时，只能撤销后重新创建

### 2.4 SSH 密码 / 私钥（`hosts` 表既有字段）

- 完全沿用现有 `server/hosts/crypto.js` 机制，不引入新变更
- 提倡用户逐步迁移到 "Tailscale SSH" 模式，免存密码

### 2.5 Sudo 密码（方式 A 策略 c）

- 仅作为请求体 `sudoPassword` 临时传入
- 后端收到后存 `req.tmp.sudoPassword`（Node 对象字段，非持久化）
- SSH 通道以 stdin 传给 `sudo -S`
- 请求结束后：`delete req.tmp; req.body.sudoPassword = undefined;`
- **不进**：DB / 日志 / SSE 流 / 审计 detail

---

## 3. 公开端点限流策略

| 端点 | 限制粒度 | 限制 | 超限响应 |
|------|---------|------|---------|
| `/provision/:token/install.sh` | token | 每分钟 5 次 | 429 `Retry-After: 60` |
| `/provision/:token/install.sh` | src IP | 每分钟 30 次（防扫描） | 429 |
| `/provision/:token/download` | token | 每分钟 10 次 | 429 |
| `/provision/:token/download` | token 总次数 | 10 次 | 410 + 审计告警 |
| `/provision/:token/callback` | token | 每分钟 3 次 | 429 |
| `/api/tailscale/*` | user | 每分钟 300 次 | 429 |

实现建议：基于 `rate-limiter-flexible` npm 包（内存存储即可，单实例部署）。

---

## 4. ACL 误操作防护

ACL 错误是**本模块最高致命风险**（会让 admin 本身失去访问）。防护栈如下：

1. **编辑器 lint**：Monaco HuJSON lint 捕获基础语法错误
2. **保存前强制 validate**：调用 TS API `/acl/validate`，失败则阻止保存
3. **diff 预览**：显示当前版本与新版本的 diff，要求用户确认
4. **红色二次确认弹窗**：文案"错误的 ACL 可能让你立即失去对 Tailnet 的访问权"
5. **本地快照**：保存前自动 INSERT 一份 `ts_acl_snapshot(source='save')`
6. **90 天历史 + 一键回滚**：`POST /acl/snapshots/:id/restore` 走相同 validate 流程
7. **Preview dry-run**：UI 侧栏支持"模拟访问"（src/dst/port → accept/deny）
8. **模板库**：预置"保留 admin 全权访问"模板，防止用户误删关键规则

---

## 5. 部署安全 Checklist

### 5.1 开发环境（内网）

- [ ] `.env` 中 `HOST_ENCRYPTION_KEY` 已设置（32B base64），并备份到密码管理器
- [ ] admin 进程监听在仅内网可达的 IP（绑定 `127.0.0.1` 或内网网段）
- [ ] 方式 B / C 生成的 `installCommand` / `downloadUrl` 使用内网地址（如 `http://10.0.0.10:3000/provision/...`）
- [ ] 前端 Settings 页显示"当前为内网模式"提示横幅

### 5.2 公网发布前（必检）

- [ ] 所有 HTTP 流量强制 HTTPS（HTTP → 301 → HTTPS 重定向）
- [ ] HSTS 头：`Strict-Transport-Security: max-age=31536000; includeSubDomains`
- [ ] 启动时校验：若 `NODE_ENV=production` 且未配置 HTTPS，**拒绝启动**并日志警告
- [ ] 速率限制中间件已启用（见 §3）
- [ ] Tailscale API Key 使用独立 token（不复用个人 GitHub OAuth 中的 session token）
- [ ] `HOST_ENCRYPTION_KEY` 已更新为生产级 32B 随机字节
- [ ] admin 登录接入 SSO 或强密码（与现有 AUTH_USERNAME/AUTH_PASSWORD 一致）
- [ ] Admin 服务日志不包含任何明文 key / sudo password（用 pino 等日志库的 redact）
- [ ] 数据库访问受限：PG 仅对 admin 服务器开放
- [ ] 备份策略：`ts_account` / `ts_auth_key` 敏感字段加密导出，密钥单独保管
- [ ] 监控：`ts_audit_log` 异常模式（同一 token 被大量请求、同一 IP 大量 401/429）触发告警

### 5.3 变更管理

- [ ] 每次 deploy 后 verify：GET `/api/tailscale/account/verify` 返回 200
- [ ] 每次 deploy 前检查：`docs/tailscale/*.md` 与实际实现一致
- [ ] ACL 大改动：先走 `POST /acl/validate` → `POST /acl/preview` → 同事 review → 保存

---

## 6. 审计要求

### 6.1 `ts_audit_log` 必记 action

参见 `database.md §5` 的 action 枚举。所有**写操作**都必须：

- 记录 `operator`（读取自 `req.user.username`）
- 记录 `target`（device id / key id / 'acl' / token）
- 记录 `detail`（输入参数；敏感字段脱敏）
- 记录 `request_ip`

### 6.2 不记录的内容

- Auth Key 明文（只记 keyId）
- sudo password（只记 `sudoStrategy`）
- SSH 密码 / 私钥内容
- API Key 明文（只记 `apiKeyHint`）

### 6.3 日志保留

- `ts_audit_log`：**永久保留**，便于长期回溯
- `server/tailscale` 的应用日志：7 天（与 hosts 模块一致）
- SSE stream 的日志行：仅内存缓存，请求结束即丢弃

---

## 7. 应急响应

### 7.1 API Key 泄漏响应

1. 立即在 Tailscale Admin Console 删除 key（`https://login.tailscale.com/admin/settings/keys`）
2. admin 侧 Settings → "清空配置"
3. 审计：`SELECT * FROM ts_audit_log WHERE created_at > 泄漏前 ORDER BY created_at`
4. 检查是否有非预期的 device 加入、ACL 修改
5. 生成新 key → 重新配置

### 7.2 Auth Key 泄漏响应

1. UI 在 Auth Keys 页点"撤销"（调 `DELETE /keys/{id}`）
2. 检查 `ts_audit_log` 中该 key 的使用记录
3. 若已有设备用此 key 加入：立即在 Devices 页强制下线或移除

### 7.3 误改 ACL 自锁

1. 从**其他已在 Tailnet 内的设备**或 admin Web 入口登录 admin Web
2. ACL 页 → 历史版本 → 选前一版本 → 回滚
3. （极端情况）直接登录 `login.tailscale.com` 改 ACL
4. 事后 `ts_acl_snapshot(source='restore')` 保留回滚记录

---

## 8. 参考标准

- OWASP Top 10 2021：A01 Broken Access Control、A02 Cryptographic Failures、A05 Security Misconfiguration
- Tailscale 官方安全白皮书：https://tailscale.com/security
- WireGuard 协议规格：https://www.wireguard.com/papers/wireguard.pdf
- 本项目全局安全规则：`~/.claude/rules/common/security.md`、`~/.claude/rules/typescript/security.md`、`~/.claude/rules/web/security.md`
