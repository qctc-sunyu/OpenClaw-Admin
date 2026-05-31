# OpenClaw 管理模块

本目录收录"OpenClaw 管理"功能(含一键部署)的全部技术方案与实施计划。

## 模块定位

"OpenClaw 管理"是 OpenClaw-Admin 的第四个功能模块(前三个:OpenClaw 管理(Gateway 客户端)、主机管理、TailScale 网络管理)。它把**已录入的物理/云主机**升级为**可运维的 OpenClaw 实例**,提供:

1. **一键部署**——在已接入 TailScale 的主机上,通过 SSH(走 TailScale 内网)全自动化执行 `curl -fsSL https://openclaw.ai/install.sh | bash` + `openclaw onboard --non-interactive`,无需人工介入。
2. **实例清单**——集中展示所有 OpenClaw 实例的主机归属、版本、通道、运行状态、Gateway 可达性、上次健康检查时间。
3. **实例运维**——对单个实例下发:健康检查(`health`/`status`/`doctor`)、启停/重启 Gateway(`gateway start|stop|restart`)、升级/切通道(`update --channel stable|beta|dev`)、备份(`backup create`)、卸载(`uninstall`)、查看日志、远程重连 Admin 自身的 Gateway。
4. **部署审计**——每次部署、每次运维动作落库,可回放完整日志流,用于事故排查与权限追溯。

> 本模块**不重新实现** OpenClaw 的任何业务能力,只"驾驶"官方 CLI。所有对 OpenClaw 行为的假设都必须可用命令行动词复现,不引入私有约定。

## 与已有模块的关系

| 模块 | 被复用的能力 | 耦合点 |
|------|-------------|--------|
| 主机管理 | SSH 凭据(`ssh-manager.js`)、连接偏好(`preferredConnectIp`)、审计日志通道(`audit.js`)、SSE 流基础设施 | `openclaw_instances.host_id` 外键到 `hosts.id`;若主机 `tailscaleOnline=false`,禁止发起部署 |
| TailScale 网络管理 | 设备在线状态、TailScale IP、SSH 走内网的前置条件 | 部署前置校验依赖 `hosts.tailscale_device_id` 非空且在线 |
| OpenClaw 管理(Gateway 客户端,现有页面) | Admin 自身连向 Gateway 的 WebSocket 通道 | 部署完成后,若"设为默认 Gateway"被勾选,更新 `.env` 中的 `OPENCLAW_WS_URL`/`OPENCLAW_AUTH_TOKEN` 并提示用户重启后端(或做到热切换) |

**"OpenClaw 管理(现有页面)"和"OpenClaw 管理(本模块)"是两层含义**:前者是 Admin 以客户端身份连**一个** Gateway 的视图;后者是"机群运维台",管理**多个** Gateway 实例的生命周期。两者通过"当前激活实例"关联——本模块的"设为默认 Gateway"动作会切换 Admin 的上游目标。

## 范围与边界

### 做

- 通过 SSH 在远程主机上执行 `install.sh` + `openclaw onboard --non-interactive`,并回显进度。
- 在部署配置步骤中预先收集:模型 Provider + 凭据、Gateway 端口/Bind/Auth、通道暴露方式、daemon 运行时。凭据以**环境变量**形式写入会话并在远端导出,不落到远端磁盘明文。
- 通过 SSH 调 CLI 实现运维动作;长时动作以 SSE 回传 stdout/stderr。
- 可选:本地同步一份实例的 `openclaw.json`(去敏)到 Admin 库,用于只读展示关键配置差异。

### 不做

- **不重写** `install.sh`。一律以官方脚本为唯一真相。
- **不直接操作** `~/.openclaw/*` 文件(备份除外,通过 `openclaw backup create` 走 CLI)。
- **不做公网暴露助手**。TailScale `serve/funnel` 的生效仍由 OpenClaw `gateway.tailscale` 配置本身控制;本模块只是把配置项前置到 UI。
- **不做多租户**。当前版本默认由单个 Admin 操作员使用,审计字段 `operator` 记录 `AUTH_USERNAME`。

## 成功标准

1. 选中一台 TailScale 在线且 SSH 可达的主机 → 填写一个模型 API Key + 一个 Gateway Token → 点击"部署",2–5 分钟内完成,无任何远端交互。
2. 部署完成后:`openclaw_instances.status='running'` 且 Admin 通过 Gateway WebSocket(经 TailScale IP)验证 `gateway.health` 返回 `ok`。
3. 所有运维动作(restart/update/uninstall/backup/doctor)均产生一条可回放的 SSE 事件流和一条审计记录。
4. 在 TailScale 离线或 SSH 连接失败时,UI 能明确指出原因并给出修复路径(而不是生成一个半成品实例记录)。

## 文档导航

| 文档 | 内容 |
|------|------|
| [architecture.md](./architecture.md) | 分层架构、组件拆分、与已有模块的集成点 |
| [deployment-flow.md](./deployment-flow.md) | 一键部署的端到端流程、阶段划分、回滚策略、环境变量传递 |
| [api.md](./api.md) | 后端 HTTP/SSE 接口规格 |
| [database.md](./database.md) | PostgreSQL 表结构、迁移、索引 |
| [frontend.md](./frontend.md) | 路由、store、页面组件 |
| [implementation-plan.md](./implementation-plan.md) | 分 Phase 的实施计划、依赖关系、验收标准 |

## 术语

- **实例(Instance)**:一台主机上运行的单个 Gateway + 其工作区的合集,对应 `~/.openclaw/` 一整套。同一主机理论上可以跑多个实例(不同 `OPENCLAW_STATE_DIR`),首个版本**不支持**,建表时预留。
- **部署(Deployment)**:一次完整的"安装 + onboard"动作,产生一条 `openclaw_deployments` 记录和多条 `openclaw_deployment_events`。失败时可重试(幂等),但会新建一条 deployment 记录而不是覆盖。
- **通道(Channel)**:对应 `openclaw update --channel`,取值 `stable | beta | dev`。
- **接入方式(Deploy Method)**:当前唯一支持 `ssh-tailscale`——SSH 经 TailScale 内网调用 `install.sh`;预留 `ssh-public` 以后启用。
- **Gateway 暴露(Gateway Exposure)**:`gateway.tailscale` 的三态 `off | serve | funnel`,决定 Admin 是用 loopback + SSH 隧道访问,还是用 TailScale serve URL 直连,还是经 funnel 走公网。
