# 主机管理模块 — REST API 参考

所有接口挂载在 `/api/hosts` 路径下，均需要通过 `requireAuth` 中间件认证。
后端模块入口：`server/hosts/index.js`，在 `server/index.js` 中引入并注册。

---

## 认证

与现有系统一致，通过 `Authorization: Bearer <token>` 请求头传递 Token，
或通过 `?token=<token>` 查询参数（兼容 SSE 连接）。

---

## 主机 CRUD

### 获取主机列表

```
GET /api/hosts
```

**查询参数：**

| 参数 | 类型 | 说明 |
|------|------|------|
| `q` | string | 模糊搜索名称、hostname |
| `group` | string | 按分组过滤 |
| `tag` | string | 按标签过滤 |
| `status` | string | 按状态过滤：`online`、`offline`、`unknown` |
| `page` | number | 页码（默认 1）|
| `limit` | number | 每页数量（默认 20，最大 100）|

**响应示例：**

```json
{
  "success": true,
  "data": {
    "items": [
      {
        "id": "550e8400-e29b-41d4-a716-446655440000",
        "name": "生产服务器-001",
        "hostname": "192.168.1.100",
        "port": 22,
        "username": "ubuntu",
        "authType": "privateKey",
        "hasPassword": false,
        "hasPrivateKey": true,
        "osType": "linux",
        "osDistro": "Ubuntu 22.04 LTS",
        "cloudProvider": "aliyun",
        "region": "cn-hangzhou",
        "groupName": "production",
        "tags": ["web", "nginx"],
        "lastStatus": "online",
        "lastConnectedAt": 1714012800000,
        "createdAt": 1713926400000
      }
    ],
    "total": 42,
    "page": 1,
    "limit": 20
  }
}
```

> **注意**：`password_enc`、`private_key_enc` 等加密字段**永远不在响应中出现**。
> 前端仅能看到 `hasPassword: true/false` 和 `hasPrivateKey: true/false`。

---

### 创建主机

```
POST /api/hosts
```

**请求体：**

```json
{
  "name": "测试服务器",
  "hostname": "10.0.0.1",
  "port": 22,
  "username": "root",
  "authType": "password",
  "password": "secret123",
  "privateKey": "",
  "passphrase": "",
  "osType": "linux",
  "cloudProvider": "self",
  "region": "",
  "groupName": "dev",
  "tags": ["test"],
  "description": "测试用"
}
```

**响应**：返回新建的主机对象（同列表项格式，不含加密字段）。

---

### 获取主机详情

```
GET /api/hosts/:id
```

响应同列表项格式，包含 `description`、`arch` 等完整字段。

---

### 更新主机

```
PUT /api/hosts/:id
```

**请求体**：同创建，所有字段可选。

> **重要**：`password` / `privateKey` 字段若传空字符串 `""`，后端**保持原值不变**。
> 只有传入非空字符串时才重新加密存储。

---

### 删除主机

```
DELETE /api/hosts/:id
```

级联删除该主机的所有审计日志和指标数据。

```json
{ "success": true }
```

---

## SSH 连接操作

### 测试 SSH 连接（已保存的主机）

```
POST /api/hosts/:id/test
```

**响应：**

```json
{
  "success": true,
  "data": {
    "ok": true,
    "latency": 145,
    "message": "连接成功"
  }
}
```

失败时 `ok: false`，`message` 包含具体原因（认证失败、超时、拒绝连接等）。

---

### 测试 SSH 连接（临时配置，保存前预检）

```
POST /api/hosts/test
```

**请求体**：同创建主机，传入完整连接配置（不要求数据库中已有记录）。

---

### 获取系统信息

```
GET /api/hosts/:id/system
```

**响应：**

```json
{
  "success": true,
  "data": {
    "hostname": "prod-web-001",
    "kernel": "Linux 5.15.0-88-generic",
    "distro": "Ubuntu 22.04.3 LTS",
    "arch": "x86_64",
    "uptime": 1296000,
    "uptimeHuman": "15天 0时 0分",
    "cpuModel": "Intel(R) Xeon(R) Gold 6248R CPU @ 3.00GHz",
    "cpuCores": 4,
    "memTotal": 8589934592,
    "timezone": "Asia/Shanghai",
    "loadAvg": [0.52, 0.63, 0.71]
  }
}
```

---

## 监控（Phase 2）

### 获取最新指标

```
GET /api/hosts/:id/metrics/latest
```

```json
{
  "success": true,
  "data": {
    "cpuPercent": 23.5,
    "memUsed": 2147483648,
    "memTotal": 8589934592,
    "memPercent": 25.0,
    "diskUsed": 21474836480,
    "diskTotal": 107374182400,
    "diskPercent": 20.0,
    "load1": 0.52,
    "load5": 0.63,
    "load15": 0.71,
    "netRx": 1024000,
    "netTx": 512000,
    "sampledAt": 1714012860000
  }
}
```

---

### 获取指标历史

```
GET /api/hosts/:id/metrics/history?range=1h
```

`range` 可选值：`1h`（默认）、`6h`、`24h`

---

### 实时指标 SSE 流

```
GET /api/hosts/:id/events?token=<token>
```

建立 SSE 长连接，每 10 秒推送一次最新指标。

**事件格式：**

```
event: metrics
data: {"cpuPercent":24.1,"memPercent":25.3,...,"sampledAt":1714012870000}

event: status
data: {"status":"online"}

event: ping
data: {}
```

---

## 进程管理（Phase 2）

### 获取进程列表

```
GET /api/hosts/:id/processes?sort=cpu&limit=50
```

`sort` 可选：`cpu`（默认）、`mem`、`pid`

---

### 强制结束进程

```
POST /api/hosts/:id/processes/:pid/kill
```

```json
{ "signal": 9 }
```

此操作写入审计日志（`action: process_kill`）。

---

## Web 终端（Phase 1）

### 打开终端会话

```
POST /api/hosts/:id/terminal/open
```

```json
{ "cols": 220, "rows": 50 }
```

响应：

```json
{ "success": true, "data": { "sessionId": "host-term-abc123" } }
```

---

### 终端输出流（SSE）

```
GET /api/hosts/terminal/:sessionId/stream?token=<token>
```

---

### 终端输入

```
POST /api/hosts/terminal/:sessionId/input
```

```json
{ "data": "ls -la\n" }
```

---

### 调整终端尺寸

```
POST /api/hosts/terminal/:sessionId/resize
```

```json
{ "cols": 240, "rows": 60 }
```

---

### 关闭终端会话

```
DELETE /api/hosts/terminal/:sessionId
```

---

### 终端心跳

```
POST /api/hosts/terminal/:sessionId/heartbeat
```

前端每 30 秒调用一次，防止服务端回收空闲会话。

---

## 审计日志

### 查询审计日志

```
GET /api/hosts/:id/audit?page=1&limit=50&action=terminal_open
```

| 参数 | 说明 |
|------|------|
| `page` / `limit` | 分页 |
| `action` | 按操作类型过滤 |
| `status` | `success` 或 `failure` |
| `from` / `to` | 时间范围（Unix ms）|

---

## 错误响应格式

```json
{
  "success": false,
  "error": "连接超时：主机 10.0.0.1:22 在 30 秒内无响应"
}
```

| HTTP 状态码 | 场景 |
|------------|------|
| 400 | 请求参数校验失败 |
| 401 | 未认证或 Token 过期 |
| 404 | 主机 ID 不存在 |
| 500 | 服务器内部错误 |
| 503 | SSH 连接失败（远程主机不可达）|
