# TailScale 核心概念扫盲

> 本文档面向 **Tailscale 新手**，在开始阅读 API / 数据库 / 前端设计前请先理解这里的每个概念。
> 所有后续设计文档都会直接引用这些术语。

---

## 1. Tailscale 是什么？

Tailscale 是一个基于 [WireGuard](https://www.wireguard.com/) 协议的**零配置 VPN / Overlay 网络**。
它做的事情一句话：

> 让你散落在各处的设备（家里电脑、公司服务器、云主机、手机）**像处在同一个内网一样**互相访问，
> 不用管公网 IP、NAT、防火墙、跳板机。

工作流程大致是：

1. 你在每台设备上装一个 tailscale 客户端。
2. 每个客户端用 OAuth（GitHub/Google 等）登录你的 Tailscale 账号。
3. 客户端之间通过 Tailscale 的 **coordination server**（login.tailscale.com）交换公钥。
4. 之后设备之间直接建立 WireGuard 加密点对点隧道，数据**不经过** Tailscale 官方服务器。

---

## 2. Tailnet — 你的私有网络

**定义**：你的整个私有网络就是一个 Tailnet。它是一个逻辑容器，装着：

- 你所有的设备
- 你的 ACL 访问规则
- 你的 DNS 设置
- 你签发的所有 Auth Key
- 你邀请进来的其他用户（Personal 账号最多 3 个 user）

**Tailnet 名称（Personal 账号）**：

- 如果你用 GitHub 登录，Tailnet 名字通常是 `<username>@github`，例如 `alice@github`
- 如果你用 Gmail/Google 登录，名字是 `<email>`，例如 `alice@gmail.com`
- 也有 Tailscale 随机分配的 `*.ts.net` 形式（如 `tail1abcd.ts.net`）

**如何查询自己的 Tailnet 名称**：

1. 浏览器访问 `https://login.tailscale.com/admin/settings/general`
2. 在页面顶部看到 "Tailnet name" 字段

**API 中使用 Tailnet 名称**：

所有 Tailscale API 路径都形如 `https://api.tailscale.com/api/v2/tailnet/{tailnet}/devices`。
Tailscale 允许用特殊值 `-` 代表"调用者账号默认的 Tailnet"（Personal 场景下基本等价于全名），
本项目配置时**两种写法都支持**。

---

## 3. Node / Device — 节点（设备）

**定义**：任何加入 Tailnet 的机器就是一个 Node，也叫 Device、Machine（三个词混用）。

每台设备加入后会获得：

| 属性 | 说明 |
|------|------|
| **Tailscale IP** | 一个 `100.x.y.z` 的 IP，属于 CGNAT 段（RFC 6598），**永久保留**给该设备 |
| **MagicDNS 域名** | 形如 `hostname.tailnet.ts.net` 的域名（启用 MagicDNS 后） |
| **hostname** | 默认取机器原始 hostname，可改名 |
| **OS / 版本** | 客户端自动上报 |
| **tags** | 你打的标签，如 `tag:server` |
| **上次在线时间** | `lastSeen` 字段 |
| **授权状态** | 默认"待批准"，管理员批准后才生效（可配置自动批准） |
| **Key expiry** | 设备的 auth key 默认 180 天后过期，到期需重新认证；可关闭 |

### 设备授权

Tailscale 默认开启 **device authorization**：新设备加入后会进入 "Pending" 状态，
需要管理员在 Admin Console 点 "Approve" 才能真正通信。

本项目管理面板会列出待批准设备，支持一键批准 / 拒绝。

### 强制下线

通过 `expire-key` 操作可强制作废设备的 auth key，设备会在下次心跳时被踢出网络。
适用于机器丢失 / 离职场景。

---

## 4. Auth Key — 认证密钥（设备的"邀请码"）

加入 Tailnet 需要"票"。Auth Key 就是这张票，以形如 `tskey-auth-xxxxxxxx` 的字符串形式存在。

Auth Key 支持以下属性组合：

| 属性 | 类型 | 含义 | 典型用法 |
|------|------|------|---------|
| `reusable` | bool | 可复用（多台设备共用一个 key） | 批量部署同一批服务器 |
| `ephemeral` | bool | 临时设备（离线超阈值后自动从 tailnet 删除） | 短生命周期容器、CI runner |
| `preauthorized` | bool | 预授权（加入即批准，无需手动 approve） | 自动化流水线 |
| `tags` | string[] | 绑定标签（设备加入后自动带上 `tag:server`） | 给服务器打统一标签 |
| `expirySeconds` | number | 有效期，最长 90 天 | 限制 key 滥用 |

### 本项目的使用规则

- **方式 A（SSH 自动接入）**：如用户未指定已有 key，系统**自动创建一次性 key**
  （`reusable=false, ephemeral=false, preauthorized=true, expirySeconds=600`），用完即撤。
- **方式 B / C（脚本接入）**：必然创建一次性 **ephemeral + preauthorized** key，
  与 `provision token` 绑定，10 分钟 TTL。
- **所有 Auth Key 的明文**：在 Tailscale 侧也**只在创建响应中返回一次**，之后 API 不会再给你明文。
  本项目镜像此策略，存入 `ts_auth_key.raw_key_enc` 加密字段，**一次性展示后清零**。

### 安全要点

Auth Key 就是凭证，明文拿到 = 可以往你的 Tailnet 里塞设备。必须：

- 全程 AES-256-GCM 加密存储（密钥同主机模块，复用 `server/hosts/crypto.js`）
- 不在日志 / shell history 中出现
- 脚本内嵌 key 时走环境变量 + HEREDOC（见 [provisioning.md](./provisioning.md)）

---

## 5. ACL (Access Control Lists) — 访问控制规则

**定义**：Tailnet 的防火墙规则，用 **HuJSON**（带注释的 JSON）格式编写。

核心模型分三部分：

```hujson
{
  // tag 的所有权声明：谁可以给设备打 tag
  "tagOwners": {
    "tag:server": ["autogroup:admin"]
  },

  // ACL 规则：谁可以访问谁
  "acls": [
    {
      "action": "accept",
      "src":    ["autogroup:admin"],
      "dst":    ["tag:server:22,80,443"]
    }
  ],

  // SSH 规则（Tailscale SSH 专用）
  "ssh": [
    {
      "action": "accept",
      "src":    ["autogroup:admin"],
      "dst":    ["tag:server"],
      "users":  ["root", "ubuntu"]
    }
  ]
}
```

### 常用 principals（主体）

- `autogroup:admin` — 账号下所有 admin 用户
- `autogroup:self`  — 设备自己的 owner
- `autogroup:member` — 所有 member
- `user@example.com` — 具体某人
- `tag:server`  — 打了该 tag 的所有设备
- `group:ops`   — 你在 ACL 里定义的组

### Personal 账号的 ACL 特点

Personal 账号只有你一个 user，所以写规则主要用 `autogroup:self` + `tag:xxx`。
典型场景是"只允许带 `tag:admin` 的机器 SSH 到 `tag:server`"。

### Validate / Preview

Tailscale API 提供两个很重要的只读端点：

- **`POST /acl/validate`**：不实际保存，只检查语法
- **`POST /acl/preview`**：dry-run，模拟"某源访问某目标的某端口"是否会被 accept

本项目在保存 ACL 前**强制 validate**；UI 上提供 preview 功能。

### ETag 乐观锁

Tailscale 返回的 ACL 都带 `ETag` 头，保存时需要带 `If-Match: <etag>`，若 etag 不符返回 412。
防止 A 和 B 同时编辑时 A 覆盖 B 的改动。

### 本地版本历史

Tailscale 官方**没有** ACL 版本历史 API（Personal 账号连 Audit Log API 都不开放）。
所以本项目在 DB 里额外维护 `ts_acl_snapshot` 表，每次保存先记一份快照，支持一键回滚。

---

## 6. MagicDNS — 魔法 DNS

**定义**：Tailscale 自动给每台设备分配域名，格式为 `<hostname>.<tailnet-slug>.ts.net`。

例如设备 `hostname=server1`、Tailnet 为 `alice@github`，则域名为
`server1.tail1abcd.ts.net`（tailnet-slug 由 Tailscale 分配）。

**价值**：

- 不用记 `100.64.1.5` 这种 IP，直接 `ssh server1.tail1abcd.ts.net`
- **搜索域**（search domain）开启后可以省略后半部分：`ssh server1` 即可
- 配合 **HTTPS 证书签发**（Tailscale 可签 `ts.net` 证书）还能跑 HTTPS 服务

### 相关配置

| 配置项 | 说明 |
|--------|------|
| MagicDNS 开关 | 整体开启 / 关闭 |
| Global Nameservers | 全局 DNS 服务器（下发给所有 Tailnet 设备），例如 `1.1.1.1` |
| Search Domains | 搜索域，例如 `home.arpa`、`corp.example.com` |
| Split DNS | 特定域名走特定 DNS 服务器（如 `*.internal` 走 `192.168.1.1`），本项目初版**不实现** |

---

## 7. Tags — 标签

**定义**：给设备贴标签（`tag:server`、`tag:db`、`tag:ci`），ACL 规则里可引用。

### 权限归属变更

**关键规则**：设备一旦打了 tag，它就"归属于"该 tag，**不再归属某个 user**。便于自动化场景：
- 服务器不绑定具体员工
- 员工离职只影响归属他的设备，不影响带 tag 的服务器

### 必须先在 tagOwners 里声明

**重要**：tag 必须先在 ACL 的 `tagOwners` 字段里声明，设备才能使用。

```hujson
{
  "tagOwners": {
    "tag:server": ["autogroup:admin"],
    "tag:ci":     ["group:ops"]
  }
}
```

如果设备试图 `tailscale up --advertise-tags=tag:unknown`，会因为 tag 未被声明而被拒绝加入。

### 本项目的 tag 使用约定

推荐标签：

| Tag | 含义 |
|-----|------|
| `tag:openclaw-admin` | OpenClaw-Admin 管理的机器 |
| `tag:openclaw-node` | 部署了 OpenClaw 实例的机器 |
| `tag:auto-join` | 通过脚本自动加入的机器 |

---

## 8. Subnet Routes — 子网路由

**定义**：让一台设备充当"路由器"，把它所在的局域网（如 `192.168.1.0/24`）暴露给整个 Tailnet。

### 场景

家里有个没装 Tailscale 的 NAS，IP 是 `192.168.1.100`。

1. 把家里电脑（已装 Tailscale）设为 subnet router：
   ```bash
   sudo tailscale up --advertise-routes=192.168.1.0/24
   ```
2. 管理员在 Admin Console **批准**这条路由
3. 其他 Tailnet 节点可以通过 `192.168.1.100` 访问 NAS（流量经家里电脑转发）

### 工作流

```
设备端 tailscale up --advertise-routes=... (申请)
        ↓
管理员在 Admin Console / API 批准 (approve)
        ↓
其他节点可通过该路由访问
```

本项目在 Devices Detail 页展示 "申请中的路由" 并提供批准按钮。

---

## 9. Exit Node — 出口节点

**定义**：让一台设备的公网出口充当 Tailnet 的"默认网关"，其他设备的**所有**流量可选从它出去。

### 场景

家里 Mac 做 exit node，出差时笔记本开启 "use exit node"，所有网络流量就像从家里出去 —— 等于
一键搭建家庭 VPN，回家访问、看地区受限内容。

### 操作

```bash
# 设备端宣告
sudo tailscale up --advertise-exit-node

# 管理员批准
# Admin Console → Machines → Edit route settings → Allow use as exit node

# 其他设备使用
sudo tailscale up --exit-node=<exit-node-ts-ip>
```

本项目在 Devices 页标注 "Exit Node 可用 / 启用中"。

---

## 10. Tailscale SSH — 内置 SSH 服务

**定义**：Tailscale 客户端内置一个 SSH 服务器，开启后**无需**存储密码 / SSH Key，
由 **ACL 规则**决定谁能 SSH 登录哪个用户。

### 启用

设备端执行：

```bash
sudo tailscale up --ssh
```

### ACL 配置

```hujson
{
  "ssh": [
    {
      "action": "accept",
      "src":    ["autogroup:admin"],
      "dst":    ["tag:server"],
      "users":  ["root", "ubuntu"]
    }
  ]
}
```

表示：admin 账户可以 SSH 到所有 `tag:server` 的机器，作为 `root` 或 `ubuntu` 用户登录。

### 本项目的价值

- 主机管理 Web Terminal 可选"通过 TailScale SSH 登录"，**免存储密码 / 私钥**
- 所有本项目脚本（方式 A / B / C）默认执行 `tailscale up --ssh`
- 后续 OpenClaw 一键部署也将通过 Tailscale SSH 执行，**不再依赖公网 SSH 端口**

---

## 11. 客户端状态机与关键 CLI

### 状态

客户端安装后的生命周期：

```
installed (刚装)
    ↓ tailscale up
authenticating (等待 auth key 或浏览器登录)
    ↓ 通过
running (已加入 tailnet，正常通信)
    ↓ tailscale down
stopped (客户端暂停，但仍"在" tailnet 里)
    ↓ tailscale logout / key 过期
logged-out (需要重新 up 才能用)
```

### 常用 CLI 命令

| 命令 | 说明 |
|------|------|
| `tailscale up --authkey=<key> --ssh --hostname=<name>` | 首次加入 tailnet |
| `tailscale up --authkey=<key> --advertise-tags=tag:server` | 加入并打 tag |
| `tailscale up --advertise-routes=192.168.1.0/24` | 宣告子网路由 |
| `tailscale up --advertise-exit-node` | 宣告 exit node |
| `tailscale ip -4` | 获取本机 Tailscale IPv4 地址 |
| `tailscale status` | 查看所有节点连通情况 |
| `tailscale ping <node>` | 测试节点连通性 |
| `tailscale logout` | 退出 tailnet |

---

## 12. Personal 账号限制速查

| 能力 | Personal（免费） | 备注 |
|------|:---:|------|
| 用户数 | 3 | 可邀请 |
| 设备数 | 100 | 硬上限 |
| Auth Keys 创建/撤销 | ✅ | |
| ACL 编辑 / validate / preview | ✅ | |
| DNS / MagicDNS | ✅ | |
| Subnet Routes / Exit Node | ✅ | |
| Tailscale SSH | ✅ | |
| **Webhooks** | ❌ 需 Premium | 设备事件只能**轮询**检测 |
| **Log Streaming** | ❌ 需 Premium | 不做 |
| **Audit Logs API** | ❌ 需 Premium | 本项目自维护 `ts_audit_log` |
| **Device Posture** | ❌ 需 Premium | 不做 |
| **SCIM** | ❌ 需 Enterprise | 不做 |
| **App Connectors** | ❌ 需 Premium | 不做 |

---

## 13. 与本项目的概念映射

| Tailscale 概念 | OpenClaw-Admin 数据模型 | 说明 |
|---------------|------------------------|------|
| Tailnet | `ts_account`（单行） | 保存 tailnet 名称 + API Key |
| Device | `hosts.tailscale_device_id` + 实时调用 API | 不缓存全量 device 数据；仅缓存 online 状态 |
| Auth Key | `ts_auth_key`（本地镜像 + 一次性 `raw_key_enc`） | 与 Tailscale 侧 key id 一一映射 |
| ACL | `ts_acl_snapshot`（每次保存一份） | 弥补官方缺失的版本历史 |
| Tags | 主机 `tailscale_tags` 字段 | 与 TS 设备 tag 保持同步 |
| Tailscale SSH | `hosts.connect_mode='tailscale_ssh'` | 不同于普通 SSH，连接时仍走 ssh2 |
| Subnet Routes | 仅 UI 展示，不持久化 | 直接透传 API |
| Exit Node | 仅 UI 展示，不持久化 | 直接透传 API |

---

## 扩展阅读

- 官方文档首页：https://tailscale.com/kb/
- API Reference：https://tailscale.com/api
- ACL 语法参考：https://tailscale.com/kb/1018/acls
- OpenAPI 规范：https://api.tailscale.com/api/v2?outputOpenapiSchema=true
