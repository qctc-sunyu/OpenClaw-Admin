# TailScale 模块 — REST API 参考

所有接口挂载在 `/api/tailscale` 路径下。除**公开端点**（§9）外，均需通过
`requireAuth` 中间件认证（与 `server/hosts/index.js` 风格一致）。

后端模块入口：`server/tailscale/index.js`，在 `server/index.js` 中引入并注册：

```js
import tailscaleRouter, { publicRouter as tailscalePublic } from './tailscale/index.js'
app.use('/api/tailscale', requireAuth, tailscaleRouter)
app.use('/provision', tailscalePublic)   // 公开端点，§9
```

响应统一封装：

```ts
interface ApiResponse<T> {
  success: boolean
  data?: T
  error?: string
  meta?: { total: number; page: number; limit: number }
}
```

---

## 0. 通用错误码

| HTTP | 含义 | 示例 |
|------|------|------|
| 400 | 请求参数错误 | 缺少必填字段 |
| 401 | 未认证 / token 过期 | 前端跳回登录 |
| 403 | 无权限 / Personal 账号不支持 | Webhook 相关端点 |
| 404 | 资源不存在 | 设备 id 错误 |
| 409 | 乐观锁冲突 / 状态冲突 | ACL ETag 不匹配 |
| 410 | 资源已失效 | provision token 已用 / 过期 |
| 412 | 前置条件失败 | ACL etag 不符 |
| 429 | 限流 | 公开端点被刷 |
| 500 | 服务端错误 | Tailscale API 调用失败时透传 |

Tailscale 原生 API 错误（403 Feature not available）会映射到本地 403 并附带 `error:
"upgrade-required"`，前端识别后展示友好提示。

---

## 1. 账号配置

### 1.1 获取当前配置
```
GET /api/tailscale/account
```

**响应示例：**
```json
{
  "success": true,
  "data": {
    "id": 1,
    "tailnet": "alice@github",
    "apiKeyHint": "tskey-api-abcd…1234",
    "accountType": "personal",
    "baseUrl": "https://api.tailscale.com",
    "verifiedAt": "2026-04-21T14:30:00+08:00",
    "createdAt": "2026-04-01T09:00:00+08:00",
    "updatedAt": "2026-04-21T14:30:00+08:00"
  }
}
```

若未配置，`data` 为 `null`。

### 1.2 保存配置
```
PUT /api/tailscale/account
```

**请求体：**
```json
{
  "tailnet": "alice@github",
  "apiKey": "tskey-api-abcdef0123456789...",
  "baseUrl": "https://api.tailscale.com"
}
```

**行为**：
1. 后端用提供的 apiKey 调用 Tailscale `GET /tailnet/{tailnet}/devices`（limit=1）验证
2. 成功后 AES-256-GCM 加密 apiKey、UPSERT 到 `ts_account`
3. 返回脱敏后的配置（与 1.1 同格式）

失败情况：
- 401 from Tailscale → 返回 `{success:false, error:"invalid-api-key"}`
- 404 from Tailscale → 返回 `{success:false, error:"tailnet-not-found"}`

### 1.3 验证连通性
```
POST /api/tailscale/account/verify
```
无请求体，直接用已存 api key 调 Tailscale；成功则更新 `verified_at`。

### 1.4 删除配置
```
DELETE /api/tailscale/account
```
清空 `ts_account`；同时**不清空** `ts_auth_key` / `ts_acl_snapshot` / `ts_audit_log`（保留审计）。

---

## 2. 网络概览

### 2.1 Overview Dashboard 数据
```
GET /api/tailscale/overview
```

**响应示例：**
```json
{
  "success": true,
  "data": {
    "deviceTotal": 12,
    "deviceOnline": 8,
    "deviceOffline": 4,
    "devicePending": 1,
    "recentJoined": [
      { "id": "nX1Ab2C3", "name": "web-01", "ts": "2026-04-21T13:00:00+08:00" }
    ],
    "authKeyExpiringSoon": [
      { "id": "tsKey-uuid", "description": "CI runner", "expiresAt": "2026-04-24T00:00:00+08:00" }
    ],
    "aclLastModifiedAt": "2026-04-20T10:15:00+08:00",
    "magicDnsEnabled": true,
    "hasPendingSubnetApprovals": false
  }
}
```

---

## 3. 设备管理

### 3.1 列表
```
GET /api/tailscale/devices?search=&tag=&online=true&page=1&limit=50
```

**查询参数：**
| 参数 | 说明 |
|------|------|
| `search` | 模糊搜索 hostname / ts ip |
| `tag` | 按单个 tag 过滤 |
| `online` | `true` / `false` |
| `authorized` | `true` / `false`（未批准过滤） |

**响应（单项）：**
```json
{
  "id": "nX1Ab2C3",
  "nodeId": "nX1Ab2C3-abcd",
  "hostname": "web-01",
  "os": "linux",
  "clientVersion": "1.66.4",
  "addresses": ["100.64.1.5"],
  "tags": ["tag:server", "tag:openclaw-admin"],
  "authorized": true,
  "tailscaleSshEnabled": true,
  "advertisedRoutes": ["192.168.1.0/24"],
  "enabledRoutes": ["192.168.1.0/24"],
  "isExternal": false,
  "keyExpiryDisabled": false,
  "lastSeen": "2026-04-21T14:29:00+08:00",
  "linkedHost": {
    "id": "550e8400-e29b-41d4-a716-446655440000",
    "name": "生产服务器-001"
  }
}
```

### 3.2 详情
```
GET /api/tailscale/devices/:id
```
响应同列表单项，附带原始 Tailscale payload（用于调试）。

### 3.3 重命名 / 修改 tags
```
PATCH /api/tailscale/devices/:id
```
请求体任选一或两个：
```json
{ "name": "web-01-renamed", "tags": ["tag:server"] }
```

### 3.4 从 tailnet 移除
```
DELETE /api/tailscale/devices/:id
```
同步解绑本地 `hosts.tailscale_device_id`（保留 host 记录）。

### 3.5 强制下线（expire-key）
```
POST /api/tailscale/devices/:id/expire-key
```

### 3.6 批准接入
```
POST /api/tailscale/devices/:id/authorize
```
把未审核设备置为 authorized。

### 3.7 批准 / 禁用 subnet routes
```
POST /api/tailscale/devices/:id/routes
```
```json
{ "routes": ["192.168.1.0/24"], "enable": true }
```

---

## 4. Auth Keys

### 4.1 列表
```
GET /api/tailscale/auth-keys?includeRevoked=false
```
**响应单项：**
```json
{
  "id": "6d2f7a10-...",
  "tsKeyId": "kabcdefg123",
  "description": "CI runner 批量",
  "reusable": true,
  "ephemeral": false,
  "preauthorized": true,
  "tags": ["tag:ci"],
  "purpose": "manual",
  "expiresAt": "2026-05-21T00:00:00+08:00",
  "revokedAt": null,
  "revealable": false,
  "createdBy": "admin",
  "createdAt": "2026-04-20T10:00:00+08:00"
}
```

### 4.2 创建
```
POST /api/tailscale/auth-keys
```
**请求体：**
```json
{
  "description": "Phase 2 手动测试",
  "reusable": false,
  "ephemeral": false,
  "preauthorized": true,
  "tags": ["tag:server"],
  "expirySeconds": 86400
}
```
**响应：**
```json
{
  "success": true,
  "data": {
    "id": "6d2f7a10-...",
    "rawKey": "tskey-auth-abcdefg...",
    "tsKeyId": "kabcdefg123",
    "expiresAt": "2026-04-22T14:30:00+08:00",
    "createdAt": "2026-04-21T14:30:00+08:00"
  }
}
```
> rawKey 明文**仅此一次返回**。

### 4.3 再次查看明文（一次性）
```
GET /api/tailscale/auth-keys/:id/reveal
```
仅当 `raw_key_enc IS NOT NULL` 才成功；返回后立即清空字段。

### 4.4 撤销
```
DELETE /api/tailscale/auth-keys/:id
```

---

## 5. ACL

### 5.1 获取当前 ACL
```
GET /api/tailscale/acl
```
**响应：**
```json
{
  "success": true,
  "data": {
    "content": "{ \"tagOwners\": {...}, \"acls\": [...] }",
    "etag": "\"W/abcd1234\"",
    "fetchedAt": "2026-04-21T14:30:00+08:00"
  }
}
```

### 5.2 保存
```
PUT /api/tailscale/acl
```
**请求体：**
```json
{
  "content": "{ ... HuJSON ... }",
  "etag": "\"W/abcd1234\"",
  "comment": "收紧 ssh 规则"
}
```
**行为**：
1. 后端先调 Tailscale `POST /acl/validate` 检查语法（失败返回 400 + 错误位置）
2. 调 `POST /acl` 带 `If-Match: <etag>` 保存（失败返回 412）
3. 成功后 INSERT `ts_acl_snapshot(source='save')`

### 5.3 validate（不保存）
```
POST /api/tailscale/acl/validate
```
请求体同 5.2 但只有 `content`。返回 `{valid:true}` 或 `{valid:false, errors:[...]}`。

### 5.4 preview（dry-run 访问测试）
```
POST /api/tailscale/acl/preview
```
**请求体：**
```json
{
  "content": "{ ...modified ACL... }",
  "src": "tag:admin",
  "dst": "tag:server",
  "proto": "tcp",
  "port": 22
}
```
**响应：**
```json
{ "success": true, "data": { "accept": true, "matchedRule": 2 } }
```

### 5.5 本地快照历史
```
GET /api/tailscale/acl/snapshots?page=1&limit=20
```
**响应（单项）：**
```json
{
  "id": 42,
  "etag": "\"W/abcd1234\"",
  "comment": "收紧 ssh 规则",
  "operator": "admin",
  "source": "save",
  "contentPreview": "...前 200 字节...",
  "createdAt": "2026-04-21T14:30:00+08:00"
}
```

### 5.6 查看快照完整内容
```
GET /api/tailscale/acl/snapshots/:id
```

### 5.7 回滚到某版本
```
POST /api/tailscale/acl/snapshots/:id/restore
```
内部：读取该 snapshot.content → validate → 当前 etag 保存 → INSERT 新 snapshot(source='restore')。

---

## 6. DNS

### 6.1 聚合读取
```
GET /api/tailscale/dns
```
**响应：**
```json
{
  "success": true,
  "data": {
    "magicDns": true,
    "nameservers": ["1.1.1.1", "8.8.8.8"],
    "searchPaths": ["home.arpa"]
  }
}
```

### 6.2 MagicDNS 开关
```
PUT /api/tailscale/dns/magic
```
请求体：`{ "enabled": true }`

### 6.3 Global Nameservers
```
PUT /api/tailscale/dns/nameservers
```
请求体：`{ "servers": ["1.1.1.1"] }`

### 6.4 Search Paths
```
PUT /api/tailscale/dns/search-paths
```
请求体：`{ "paths": ["home.arpa","corp.local"] }`

---

## 7. 主机接入（Provisioning）

### 7.1 方式 A — 通过 SSH 自动安装
```
POST /api/tailscale/provision/ssh
```
**请求体：**
```json
{
  "hostId": "550e8400-e29b-41d4-a716-446655440000",
  "tags": ["tag:server"],
  "enableSSH": true,
  "sudoStrategy": "root",
  "sudoPassword": "可选；sudoStrategy=password 时必填，不落盘"
}
```

`sudoStrategy` 枚举：`root` / `nopasswd` / `password`（对应 D2 三种策略）。

**响应：**
```json
{
  "success": true,
  "data": {
    "sessionId": "prov-ssh-8afbc",
    "streamUrl": "/api/tailscale/provision/stream?session=prov-ssh-8afbc"
  }
}
```

前端通过 EventSource 订阅 `streamUrl` 获取实时日志，格式：
```
event: phase
data: {"phase":"connecting"}

event: log
data: {"line":"Detecting OS..."}

event: log
data: {"line":"Installing tailscale..."}

event: done
data: {"deviceId":"nX1Ab2C3","tailscaleIp":"100.64.1.5"}
```

### 7.2 方式 B / C — 生成接入脚本
```
POST /api/tailscale/provision/script
```
**请求体：**
```json
{
  "hostnameHint": "nas-basement",
  "tags": ["tag:server"],
  "osHint": "auto",
  "deliveryMethod": "script-public",
  "expiresIn": 600
}
```
`deliveryMethod` 为 `script-public`（方式 B）或 `script-download`（方式 C）。

**响应（script-public）：**
```json
{
  "success": true,
  "data": {
    "token": "2f9d...32bytesHex",
    "installCommand": "curl -fsSL https://admin.example.com/provision/2f9d.../install.sh | sudo bash",
    "scriptPreview": "#!/bin/bash\n...前 20 行...",
    "qrCodeDataUrl": "data:image/png;base64,iVBORw0KGg...",
    "downloadUrl": null,
    "expiresAt": "2026-04-21T14:40:00+08:00",
    "streamUrl": "/api/tailscale/provision/stream?token=2f9d..."
  }
}
```

**响应（script-download）：**
```json
{
  "success": true,
  "data": {
    "token": "2f9d...32bytesHex",
    "installCommand": null,
    "downloadUrl": "/provision/2f9d.../download",
    "downloadFilename": "openclaw-tailscale-install-2f9d.sh",
    "scriptPreview": "#!/bin/bash\n...",
    "qrCodeDataUrl": null,
    "expiresAt": "2026-04-21T14:40:00+08:00",
    "streamUrl": "/api/tailscale/provision/stream?token=2f9d..."
  }
}
```

### 7.3 查询 token 状态
```
GET /api/tailscale/provision/:token/status
```
**响应：**
```json
{
  "success": true,
  "data": {
    "status": "pending",
    "deliveredAt": null,
    "usedAt": null,
    "hostId": null,
    "tsDeviceId": null
  }
}
```

### 7.4 撤销 token
```
DELETE /api/tailscale/provision/:token
```

### 7.5 SSE 事件流（接入进度）
```
GET /api/tailscale/provision/stream?token=...     # 方式 B / C
GET /api/tailscale/provision/stream?session=...   # 方式 A
```

事件类型：
- `phase`：阶段切换（`connecting` / `installing` / `joining` / `waiting` / `done` / `error`）
- `log`：日志行
- `delivered`：方式 B / C 检测到脚本已下载/执行
- `device-joined`：轮询检测到新设备加入
- `done`：流程结束（携带 deviceId、ip、hostId）
- `error`：错误

---

## 8. 主机 ↔ TailScale 关联

### 8.1 手动绑定设备
```
POST /api/hosts/:id/tailscale/link
```
**请求体：**
```json
{ "tailscaleDeviceId": "nX1Ab2C3" }
```

### 8.2 解绑
```
DELETE /api/hosts/:id/tailscale/link
```

### 8.3 切换连接 IP
```
PATCH /api/hosts/:id/connect
```
**请求体：**
```json
{ "preferredConnectIp": "tailscale", "connectMode": "tailscale_ssh" }
```

这些端点挂在 hosts 模块下（扩展 `server/hosts/index.js`），但写入 `ts_audit_log`。

---

## 9. 公开端点（无需认证）

以下挂载在 `/provision/*`，不经过 `requireAuth`，按 token 鉴权：

### 9.1 下载 / curl 执行脚本（方式 B）
```
GET /provision/:token/install.sh
```

**行为：**
1. 校验 token：存在、未过期、status in ('pending','delivered')、delivery_method='script-public'
2. 若还是 `pending`，置为 `delivered` + `delivered_at=NOW()`，并通过 SSE 发 `delivered` 事件
3. 返回 `Content-Type: text/x-shellscript`
4. 失效返回 `410 Gone`

### 9.2 下载脚本文件（方式 C）
```
GET /provision/:token/download
```

**行为：**
1. 校验 token：存在、未过期、status in ('pending','delivered')、delivery_method='script-download'
2. 首次调用置为 `delivered`
3. 返回：
   ```
   Content-Type: application/x-sh
   Content-Disposition: attachment; filename="openclaw-tailscale-install-<short>.sh"
   ```
4. 允许重复下载（不消费 token），但超过 10 次视为异常并记审计

### 9.3 脚本执行回调（辅助）
```
POST /provision/:token/callback
```
**请求体（由脚本调用）：**
```json
{ "status": "success", "hostname": "nas-basement", "tailscaleIp": "100.64.1.5" }
```
**行为**：仅保存 `callback_payload`，不直接置 `used`（由 poller 匹配设备后置 used，避免伪造）。

---

## 10. 审计日志

### 10.1 查询
```
GET /api/tailscale/audit?action=&target=&page=1&limit=50
```
响应字段：id、action、operator、target、detail、status、error、requestIp、createdAt。

---

## 11. Rate Limit

| 端点类别 | 限制 |
|---------|------|
| 所有 `/api/tailscale/*` | 每用户每分钟 300 次 |
| `/provision/:token/install.sh` | 每 token 每分钟 5 次 |
| `/provision/:token/download` | 每 token 每分钟 10 次 |
| `/provision/:token/callback` | 每 token 每分钟 3 次 |
| 对 Tailscale 的上游调用 | 单飞（同 URL 并发合并） + 指数退避 |

429 响应：`Retry-After: 60`。
