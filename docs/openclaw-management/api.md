# 后端 API

所有端点前缀 `/api/openclaw-instances`,统一走 `authMiddleware`(Cookie/Basic);错误响应结构沿用项目现有 `{ error: string, code?: string }`;日期字段一律 ISO 8601 字符串。

## 端点一览

| 方法 | 路径 | 用途 |
|------|------|------|
| GET  | `/api/openclaw-instances` | 列表(含 host 概要、最近 deployment) |
| GET  | `/api/openclaw-instances/:id` | 详情 |
| POST | `/api/openclaw-instances/deploy` | 创建实例 + 启动首次部署 |
| GET  | `/api/openclaw-instances/deploy/stream?session=<token>` | SSE 订阅某次 deployment 的实时事件 |
| POST | `/api/openclaw-instances/:id/deploy/cancel` | 取消进行中的 deployment |
| POST | `/api/openclaw-instances/:id/deploy/retry` | 重试失败的部署(新建 deployment) |
| POST | `/api/openclaw-instances/:id/action/:op` | 运维动作(restart/update/uninstall/backup/doctor/health) |
| GET  | `/api/openclaw-instances/:id/deployments` | 该实例的所有 deployment 历史 |
| GET  | `/api/openclaw-instances/deployments/:depId/events` | 单次 deployment 的事件回放 |
| GET  | `/api/openclaw-instances/:id/backups` | 备份清单 |
| GET  | `/api/openclaw-instances/:id/backups/:bkId/download` | 下载备份归档 |
| DELETE | `/api/openclaw-instances/:id/backups/:bkId` | 软删除备份 |
| POST | `/api/openclaw-instances/:id/set-default` | 将此实例设为 Admin 的默认 Gateway |
| POST | `/api/openclaw-instances/:id/unset-default` | 取消默认 |
| GET  | `/api/openclaw-instances/events` | 全局 SSE 广播(status 变更、health 更新) |

## 1. `GET /api/openclaw-instances`

查询参数:

| 名 | 类型 | 说明 |
|----|------|------|
| `q` | string | 搜索 instance_name、host.name、tailscale_ip |
| `status` | `running|stopped|failed|deploying|uninstalled` | 过滤 |
| `channel` | `stable|beta|dev` | 过滤 |
| `page` | int(≥1) | 默认 1 |
| `pageSize` | int(1–100) | 默认 20 |
| `includeUninstalled` | boolean | 默认 false |

响应:

```json
{
  "items": [
    {
      "id": "9f30…",
      "hostId": "c1a0…",
      "host": {
        "id": "c1a0…",
        "name": "home-server",
        "ip": "8.155.173.121",
        "tailscaleIp": "100.90.1.5",
        "tailscaleOnline": true,
        "sshPort": 22
      },
      "instanceName": "home-server-openclaw",
      "installMethod": "npm",
      "version": "1.12.3",
      "requestedVersion": "latest",
      "channel": "stable",
      "gatewayPort": 18789,
      "gatewayBind": "tailnet",
      "gatewayAuthMode": "token",
      "gatewayTokenHint": "a83f…9f0c",
      "tailscaleServe": "off",
      "daemonRuntime": "node",
      "authChoice": "apiKey",
      "authProviderKeyHint": "sk-a…Z9xQ",
      "modelDefault": "claude-sonnet-4-6",
      "status": "running",
      "isDefaultGateway": true,
      "lastHealthAt": "2026-04-22T10:30:01Z",
      "createdAt": "2026-04-20T14:12:00Z",
      "updatedAt": "2026-04-22T10:30:01Z",
      "latestDeployment": {
        "id": "d7…",
        "kind": "deploy",
        "status": "success",
        "stage": "done",
        "startedAt": "2026-04-20T14:12:10Z"
      }
    }
  ],
  "total": 1,
  "page": 1,
  "pageSize": 20
}
```

## 2. `GET /api/openclaw-instances/:id`

同 list item 的对象形式,额外返回 `deploymentsCount`、`backupsCount`。

## 3. `POST /api/openclaw-instances/deploy`

触发一次部署。Body:

```json
{
  "hostId": "c1a0…",
  "instanceName": "home-server-openclaw",
  "installMethod": "npm",
  "channel": "stable",
  "requestedVersion": "latest",
  "gatewayPort": 18789,
  "gatewayBind": "tailnet",
  "gatewayAuthMode": "token",
  "gatewayToken": null,
  "tailscaleServe": "off",
  "daemonRuntime": "node",
  "installDaemon": true,
  "auth": {
    "choice": "apiKey",
    "anthropicApiKey": "sk-ant-api03-...",
    "openaiApiKey": null,
    "geminiApiKey": null,
    "custom": null
  },
  "modelDefault": null
}
```

- `gatewayToken` 为 `null` 时后端自动 `crypto.randomBytes(32).toString('hex')`。
- `auth.*` 的任一密钥字段 **只在此请求中明文传输**,TLS + auth 必需。
- 校验:`hostId` 对应主机必须 `tailscale_online=true`、`tailscale_ip != null`、`status=online`;否则 `409`。
- 一致性:`auth.choice` 必须与给出的字段匹配(例 `apiKey` 必须伴随 `anthropicApiKey`)。

响应 `201`:

```json
{
  "instanceId": "9f30…",
  "deploymentId": "d7…",
  "sseSession": "dep-9f30-20260422-a1b2",
  "streamUrl": "/api/openclaw-instances/deploy/stream?session=dep-9f30-20260422-a1b2"
}
```

`sseSession` 是一次性 token,15 分钟 TTL,绑定调用方 IP。

错误:

| HTTP | code | 场景 |
|------|------|------|
| 400 | `invalid-params` | 缺必填字段 |
| 404 | `host-not-found` | hostId 不存在 |
| 409 | `host-not-ready` | TailScale 离线或 SSH 不可达 |
| 409 | `instance-exists` | 该主机已有活跃实例(v1) |
| 429 | `rate-limit` | 10 分钟内同主机超过 3 次 deploy |
| 500 | `internal` | 其他 |

## 4. `GET /api/openclaw-instances/deploy/stream`

SSE。`session` query 从 `deploy` 响应拿到。

事件类型(`event:`):

| 事件 | payload |
|------|---------|
| `meta` | `{ wrapperPid, nodeVersion, preflight: {...} }` |
| `stage.start` | `{ stage, at }` |
| `log` | `{ stage, stream: 'stdout'|'stderr', line }` |
| `stage.end` | `{ stage, status: 'ok'|'fail', durationMs }` |
| `deployment.succeeded` | `{ instanceId, version, gatewayUrl }` |
| `deployment.failed` | `{ errorCode, errorMessage, stage }` |
| `deployment.cancelled` | `{ stage }` |
| `heartbeat` | 15s 一次,`{ ts }`,防代理超时 |

断线重连:客户端 `lastEventId` 机制,服务端根据 `openclaw_deployment_events.id` 续传。

## 5. `POST /api/openclaw-instances/:id/deploy/cancel`

无 body。响应 `202` + `{ deploymentId }`,实际取消通过 SSE 事件告知。

## 6. `POST /api/openclaw-instances/:id/deploy/retry`

Body 为空或 `{ channel?: string, requestedVersion?: string }`。新建 deployment,返回新 `deploymentId` + `sseSession`。

## 7. `POST /api/openclaw-instances/:id/action/:op`

通用运维入口。`:op` 取值与 body schema:

### `op=restart`
```json
{}
```
执行 `openclaw gateway restart --json`。

### `op=update`
```json
{
  "channel": "stable",
  "requestedVersion": "latest",
  "tag": null,
  "skipRestart": false,
  "dryRun": false
}
```
执行 `openclaw update --channel <> [--tag <>] [--no-restart] [--dry-run] --json`。

### `op=uninstall`
```json
{
  "scope": "all",
  "confirm": "home-server-openclaw"
}
```
`scope ∈ service | stateAndWorkspace | all`。`confirm` 必须等于 `instance_name`,防误操作。

### `op=backup`
```json
{
  "includeWorkspace": true,
  "download": true
}
```
远端跑 `openclaw backup create --output /tmp/oc-bk-<ts> [--no-include-workspace] --verify --json`;`download=true` 时 SFTP 拉回 Admin,新建 `openclaw_backups` 行。

### `op=doctor`
```json
{
  "fix": false
}
```
`openclaw doctor --non-interactive [--fix] --json`。

### `op=health`
```json
{}
```
`openclaw health --json --timeout 3000`(同步,不走 SSE;该动作太短)。

### 统一响应

`POST /action/health` 因为同步,直接返回:

```json
{
  "ok": true,
  "raw": { /* openclaw health 的原始 JSON */ },
  "at": "2026-04-22T10:30:01Z"
}
```

其他长时动作返回:

```json
{
  "opId": "op-9f30-restart-20260422-a1b2",
  "sseSession": "op-9f30-restart-20260422-a1b2",
  "streamUrl": "/api/openclaw-instances/deploy/stream?session=op-9f30-restart-20260422-a1b2"
}
```

> 运维动作的 SSE 流复用部署流端点(后端根据 session 前缀 `op-` vs `dep-` 路由),对前端透明。

## 8. `GET /api/openclaw-instances/:id/deployments`

查询参数:`page`、`pageSize`、`kind`、`status`。响应:

```json
{
  "items": [
    {
      "id": "d7…",
      "kind": "deploy",
      "stage": "done",
      "status": "success",
      "exitCode": 0,
      "errorCode": null,
      "startedAt": "2026-04-20T14:12:10Z",
      "finishedAt": "2026-04-20T14:15:42Z",
      "operator": "admin",
      "meta": {
        "wrapperPid": 28451,
        "onboardSummary": { /* … */ }
      }
    }
  ],
  "total": 1
}
```

## 9. `GET /api/openclaw-instances/deployments/:depId/events`

分页读取,用于离线日志回放。

查询参数:`afterId`(BIGINT,游标)、`limit`(默认 1000,最大 5000)。响应:

```json
{
  "items": [
    { "id": 10001, "ts": "2026-04-22T10:30:01Z", "stream": "stage", "stage": "preflight", "content": "::stage::preflight" },
    { "id": 10002, "ts": "2026-04-22T10:30:01Z", "stream": "stdout", "stage": "preflight", "content": "curl 7.81.0" }
  ],
  "nextAfterId": 10002,
  "hasMore": false
}
```

## 10. 备份端点

### `GET /api/openclaw-instances/:id/backups`

```json
{
  "items": [
    {
      "id": "bk-3a…",
      "filename": "2026-04-22T10-30-00Z-openclaw-backup.tar.gz",
      "sizeBytes": 5242880,
      "checksumSha256": "a1b2c3…",
      "createdAt": "2026-04-22T10:30:20Z",
      "createdBy": "admin"
    }
  ]
}
```

### `GET /api/openclaw-instances/:id/backups/:bkId/download`

响应 `Content-Type: application/gzip`,流式,`Content-Disposition: attachment; filename="..."`。

### `DELETE /api/openclaw-instances/:id/backups/:bkId`

软删除(设 `deleted_at`);可选 query `hardDelete=true` 同时清理本地文件。

## 11. 默认 Gateway 切换

### `POST /api/openclaw-instances/:id/set-default`

Body 空。后端:
1. 写入 `openclaw_instances.is_default_gateway=TRUE`,同 tx 清空其他行;
2. 更新 `.env`(或 `.env.runtime`)中的 `OPENCLAW_WS_URL=ws://<tailscaleIp>:<port>` 与 `OPENCLAW_AUTH_TOKEN=<decrypted>`;
3. 通知 Admin 的 `gateway.js` 客户端关闭旧 WS,用新参数重连;
4. 返回 `{ ok: true, gatewayUrl, willRestartBackend: false }`。

### `POST /api/openclaw-instances/:id/unset-default`

反向操作;`.env` 恢复为用户 deploy 前的值(存一份 `.env.backup`)。

## 12. `GET /api/openclaw-instances/events`

全局广播 SSE。事件:

| 事件 | payload | 触发 |
|------|---------|------|
| `instance.health` | `{ instanceId, ok, lastHealthAt }` | poller 完成一轮 |
| `instance.status-changed` | `{ instanceId, from, to }` | 状态机变更 |
| `instance.default-changed` | `{ instanceId }` | set/unset default |
| `instance.version-changed` | `{ instanceId, from, to }` | update 后探测到新版本 |

## 鉴权与脱敏

- 所有 POST/DELETE 走现有 `authMiddleware`。
- 响应中的 token/API key 统一用 `xxxHint` 字段返回(前 4 + 后 4);原值仅在 `POST /deploy`、`POST /action/update`(如需重新配 provider)时流转。
- SSE 流日志的 `log` 事件在入库前先过 `redact()`,掩盖 `sk-`、`AKIA`、`ghp_`、64 位 hex 等常见凭据形状。

## 速率限制

- `POST /deploy`:同 IP 30 次/小时;同 hostId 10 分钟 3 次。
- `POST /action/update`:同实例 10 分钟 1 次(update 耗时长,防误触重叠)。
- `POST /action/backup`:同实例 1 分钟 1 次。
- 触发限流返回 `429`,`Retry-After` header。
