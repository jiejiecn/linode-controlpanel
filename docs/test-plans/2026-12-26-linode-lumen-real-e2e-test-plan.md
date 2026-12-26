# Linode Console · LUMEN 真实环境全链路测试计划

| 项目 | 内容 |
|---|---|
| 文档版本 | v1.0 |
| 制定日期 | 2026-12-26（UTC；本地测试起始于 2026-12-25 晚） |
| 被测项目 | `C:\Project\Linode\linode-lumen`（Linode Console · LUMEN v2.1.0） |
| 代码基线 | `main` @ `0f35a1ded70c862971db3cce0d0a0a44b850c66d`；含未提交的防火墙创建/编辑改动（9 个已修改文件，基线 `git diff` SHA-256：`de143494e75bace61f9c0af5bc2e189150596bb65697b0426cf9b514d11ea26c`） |
| 测试对象 | 真实 Linode 账号、`https://api.linode.com/v4`、真实 LKE/Kubernetes 集群、真实云主机、真实 NodeBalancer、真实 TLS 入口 |
| 测试性质 | 真实云资源端到端验收测试；不修改项目源代码；不改动/不创建任何工单 |
| 计划状态 | 已定稿并执行完毕；实际结果、缺陷与修改建议见 [真实环境测试报告](../test-reports/2026-12-26-linode-lumen-real-e2e-test-report.md) 与 [后续修改建议](../test-reports/2026-12-26-linode-lumen-modification-guide.md) |

## 1. 测试目的与成功标准

用用户提供的真实 Linode Personal Access Token，对 LUMEN 面板的“资源创建 → 异步就绪 → 真实网络/TLS 验证 → 管理修改 → 查询回读”完整闭环做一次可复核的端到端测试，确认：

1. 平台凭据中心里的 SSH 公钥确实被自动注入新建云主机，并能用对应私钥通过 SSH 登录；不是只检查接口返回。
2. VPC、防火墙、云主机、LKE、NodeBalancer、平台 HTTPS 证书、Kubernetes Service/PVC 之间的真实联动成立。
3. 云主机的关机、开机、重启与删除操作真实生效，且面板/上游 API/事件记录能正确回读。
4. 添加 `type: LoadBalancer` 的 Service 时，由 Linode CCM 自动创建并回填 NodeBalancer；添加 PVC 时，由 CSI 自动创建并绑定 Linode Block Storage Volume。
5. 在创建的主机上运行真实反向代理，NodeBalancer 配置可达并能正确转发 HTTP/HTTPS；HTTPS 使用上传到平台的真实证书完成 TLS 终止，证书链、主机名与转发结果均可独立验证。
6. 对创建/修改过的资源，通过面板列表、详情、概览、事件、账单/流量等查询接口回读，与 Linode 官方 API 的独立查询结果一致。
7. 将测试中发现的缺陷、兼容性漂移、缺失能力整理为“后续如何修改”的定位报告与改动建议；本次**不直接改代码**。

**验收通过的判定**：本计划中所有标为 P0 的用例均有 `PASS` 或带原始证据的 `FAIL/BLOCKED` 结论；不存在未解释的云资源；保留资源有完整台账；未出现工单写操作；最终源码差异与基线一致。出现失败不阻止继续执行可独立进行的分支，但必须记录证据与影响范围，禁止用重试掩盖首次失败。

## 2. 测试范围

### 2.1 范围内

| 模块 | 覆盖内容 |
|---|---|
| 登录与账号 | 管理员登录、Cookie 会话、添加真实 Token、Token 权限识别、账号列表/更新/只读 scope 读取、未登录保护 |
| 凭据中心 | 平台 SSH 公钥（Ed25519）上传、解析、列表、指纹、账号绑定；私有 CA 签发证书链上传、私钥/链校验、列表/详情、脱敏、版本替换 |
| VPC | 项目内 VPC 创建入口/API 是否存在；真实 VPC/子网创建（含缺口验证与官方 API 补位）；面板 VPC 列表、详情、子网与主机拓扑、IP 回读 |
| 防火墙 | 通过面板创建带入站/出站规则、默认策略、标签的防火墙；编辑基本信息/规则；验证规则版本、回读与真实设备绑定；主机创建任务自动绑定 |
| 开机模板与云主机 | 模板创建/编辑（平台 SSH 公钥、VPC、防火墙、cloud-init、标签）；preflight；快速创建 1 台真实主机；五阶段任务；SSH 私钥登录；公网/私网 IP 与 `authorized_keys`；配额/名称校验；主机详情/事件/影响面；关机、开机、重启；一次性主机真实删除 |
| 负载均衡 NodeBalancer（平台路径） | 通过面板选项/preflight/UI 创建带平台 HTTPS 证书的 NodeBalancer，HTTPS 443 + HTTP 80 监听、健康检查、后端主机私网节点；证书自动部署；真实 TLS 握手与转发；名称/限速修改；详情/配置/节点/统计回读 |
| 反向代理（真实后端） | 在创建的主机上部署真实 HTTP 应用与 Nginx 反向代理；经 NodeBalancer HTTP 与 HTTPS 访问；验证状态码、响应体、路径/查询、Host、`X-Forwarded-For`、`X-Forwarded-Proto` 与自定义请求头传递；健康检查路径 |
| LKE 与 Kubernetes | 通过面板创建 LKE 集群；版本/区域/节点池/HA 关闭；等待 active；kubeconfig 下载与 Explorer BFF 连接；节点/命名空间/Deployment/Service/PVC/PV/StorageClass 回读；节点池 1→2 扩容；Deployment 创建、扩缩容、重启、暂停/恢复；真实日志；集群标签/名称修改回读 |
| LKE → NodeBalancer | 通过 Explorer 创建 `LoadBalancer` Service（UI 表单，HTTP 80）；确认 Linode CCM 自动创建独立 NodeBalancer 并回填 External IP；真实 HTTP 访问；再通过 BFF 更新 Service annotations + TLS Secret，验证 CCM 在同一 NodeBalancer 上自动创建 HTTPS 443 并自动注入证书；真实 HTTPS 访问 |
| LKE → Block Storage | 使用集群默认 StorageClass，通过 Explorer BFF 创建 PVC（10 GiB，ReadWriteOnce）；等待 Bound；确认 Linode 自动创建并挂载 Block Storage Volume；PV/PVC/Volume 三处回读 |
| 跨模块管理与查询 | `/api/instances`、`/api/volumes`、`/api/vpcs`、`/api/firewalls`、`/api/lke`、`/api/nodebalancers` 的列表/详情；`/api/events`、`/api/overview`、`/api/billing`、`/api/transfer`、`/api/maintenance`、`/api/images`、`/api/placementgroups` 等只读查询；写后立即回读与缓存失效；基础负向校验 |
| 交付物 | 原始/脱敏证据、资源台账、测试报告、后续修改建议与设计修正文档、未改代码的校验记录 |

### 2.2 明确不做（Out of Scope）

- **不创建、不回复、不修改、不关闭任何工单**；不调用工单写接口。若概览页自动发起工单只读 GET 以渲染角标，仅视为页面数据加载，不进入任何工单流程。最终通过账号事件审计确认无支持工单写动作。
- **不修改项目源代码**（含 `server/`、`web/`、`test/`、`package.json` 等）；只新增 `docs/` 下的测试计划、报告、证据与运行期临时文件。运行期数据放在系统 TEMP 目录，不写入仓库。
- **不做资源清理**：除第 2.3 节明确的一次性删除验证主机外，所有创建出的 VPC、子网、防火墙、主机、模板、平台凭据、证书、负载均衡、LKE 集群、节点、Service、PVC/PV、块存储均**保留**。
- 不启用 LKE HA（+$60/月）、LKE Enterprise（+$300/月）、Premium NodeBalancer、自动伸缩、删除集群/节点池/PVC/Service、镜像构建/复制、块存储删除等非必要变更，避免额外费用与破坏证据链。
- 不使用公开 CA 域名作为验收依赖：本次没有可由测试方完成 ACME 域名验证的域名，因此用**自建 Root CA → Intermediate CA → 叶子证书**验证证书链、私钥加密保存、自动部署、TLS 终止与轮换；根证书只通过 `CREDENTIAL_TRUSTED_ROOTS_FILE` 注入测试运行实例。该限制会在报告中明确标注，公开 CA 兼容性单列为待验证项。
- 只使用一个真实账号与一个真实 Token；不新建/删除 Token，不改账号密码，不改 2FA。

### 2.3 “删除”与“保留资源”的处理原则

用户同时要求测试“云主机删除”并要求测试后保留创建的资源。为兼顾两项要求：

- 额外创建且**仅用于删除验证**的主机（命名 `lumen-e2e-1226-del`）允许被本项目面板真实删除；这是唯一主动删除的测试资源，删除成功本身即该用例的通过证据。
- 主验证环境（`lumen-e2e-1226-rp`、VPC/子网、防火墙、模板、平台 SSH 公钥、平台证书、LKE 集群与节点、NodeBalancer、Service、PVC/块存储等）全部保留。
- 若产品自身的创建流程发生回滚（例如 NodeBalancer 配置失败后的代码内建回滚），按实际结果记录失败与回滚证据，不重复创建、不手工清理其他残留；如发现残留则列入台账并报告。

## 3. 测试环境与预检查

### 3.1 已确认的真实环境事实（测试前只读探测）

| 项目 | 事实 |
|---|---|
| Token 权限 | 有效；`X-OAuth-Scopes: *`；`/profile` 200 |
| 账号能力 | 包含 Linodes、NodeBalancers、Block Storage、Kubernetes、Cloud Firewall、VPCs、Linode Interfaces、Block Storage Encryption 等 |
| 起始资源 | 云主机 0、NodeBalancer 0、LKE 集群 0、VPC 0、防火墙 0、Volume 0；SSH key 0；已有 6 张历史账单、17 条历史事件，本次测试前无本次创建的资源 |
| 可用 Kubernetes 版本 | `1.37`、`1.36`（`/lke/versions`） |
| LKE 类型价格 | `lke-sa` 控制平面 $0/月；`lke-ha` $60/月；`lke-e` $300/月 |
| 候选区域 | `sg-sin-2`（Singapore 2）：具备 `Kubernetes`、`NodeBalancers`、`VPCs`、`Block Storage`、`Cloud Firewall`、`Metadata`、`Linode Interfaces`、`Premium NodeBalancers`；作为唯一测试区域降低跨区变量 |
| 测试出口 IP | `<tester-ip>`（运行期防火墙 SSH 仅放行该 `/32`；报告与仓库证据中统一脱敏为 `203.0.113.82`） |
| 默认镜像 | Debian 12 / Ubuntu 24.04 / Ubuntu 22.04 / Rocky 9；主机模板采用 Debian 12（`linode/debian12`） |
| API 规范版本 | 对照 Linode API 文档 v4.215.0；发现 2026 年的接口演进（详见 3.2） |
| 项目自动化基线 | 默认套件 59/59 通过；`test/lke.integration.test.js` 1/1 通过（本地 mock） |

### 3.2 预检查发现的 API 契约风险（待实测确认）

这些是测试前通过官方 OpenAPI 与实际只读响应发现的风险，写入计划以指导观察，不作为最终结论：

1. 当前 NodeBalancer `POST /v4/nodebalancers` 支持顶层 `vpcs`（`vpc_id`、`subnet_id`、`ipv4_range`/`ipv4_range_auto_assign`）用于 VPC 后端。平台 `loadbalancers.js` 创建请求只传 `{label, region, type}`，未传 VPC 路由信息；VPC 内主机作为后端时可能无法路由。
2. 当前 `POST /nodebalancers/{id}/configs` 的请求 schema 将 `nodes` 列为必填（可在创建 config 时内联节点）；平台实现先 `POST /configs`（不带 `nodes`），再逐个 `POST .../nodes`。可能触发 400 并走代码内建回滚。
3. 当前创建配置时，VPC 后端节点 schema 含 `subnet_id`；平台仅发送 `{label, address, weight, mode}`。
4. 新 LKE 集群在未指定 `vpc_id/subnet_id` 时会自动分配 VPC/子网；LKE CCM 若按新 VPC 模式工作，与平台自建 NodeBalancer 的旧“私网 IPv4”假设可能不同。
5. 项目使用的新路径（`/vpcs`、`/volumes`、`/profile/sshkeys`）与当前 API 一致；旧文档里的 `/linode/volumes`、`/vpc/vpcs`、`/account/ssh-keys` 已返回 404，不能使用。
6. 项目当前没有 VPC 创建路由/UI，也没有 PVC 创建表单、Kubernetes Secret 写入入口、Service TLS annotations 表单；这些“需求能力缺口”与“后端 API 能力是否可用”分开记录。

### 3.3 测试数据与命名

统一前缀：`lumen-e2e-1226`。资源名满足 Linode 约束（NodeBalancer 标签 `[A-Za-z0-9-_]{3,32}`，主机标签最多 64 字符）。

| 逻辑资源 | 计划名称/值 | 规模/配置 | 最终处理 |
|---|---|---|---|
| VPC | `lumen-e2e-1226-vpc` | `sg-sin-2`，子网 `lumen-e2e-1226-net`：`10.42.0.0/24`；NodeBalancer 预留 `10.42.0.240/30` | 保留 |
| 防火墙 | `lumen-e2e-1226-fw` | 入站：SSH 22 仅 `<tester-ip>/32`；TCP 80/443 公网；默认 DROP；出站默认 ACCEPT | 保留 |
| 平台 SSH 公钥 | `lumen-e2e-1226-ed25519` | 本机生成 Ed25519 密钥对，只上传公钥；私钥留 TEMP；绑定唯一 Linode 账号 | 公钥记录保留 |
| 平台 HTTPS 证书 | `Lumen E2E Wildcard 2026-12` | 私有 Root → Intermediate → Leaf，SAN `*.sslip.io`；v1 与 v2 由同一 Intermediate 签发；Root 通过测试运行实例的 `CREDENTIAL_TRUSTED_ROOTS_FILE` 信任 | 证书记录保留 |
| 开机模板 | `Lumen E2E Reverse Proxy 1226` | Debian 12；平台 SSH 公钥；`passwordPolicy=disabled`；`public_private`；指定 VPC/子网；指定防火墙；`bootstrapId=nginx-ready`；标签 `e2e:lumen-1226`、`role:reverse-proxy` | 保留 |
| 主云主机 | `lumen-e2e-1226-rp` | `g6-nanode-1`，1 台；公网 + VPC 私网；模板创建 | 保留 |
| 删除验证云主机 | `lumen-e2e-1226-del` | 同模板、同规格，1 台，仅用于真实删除 | 用例内删除（唯一例外） |
| 平台 NodeBalancer | `lumen-e2e-1226-nb` | `common`；HTTPS 443 + HTTP 80；后端主机私网 IP:80；健康检查 `/healthz` | 保留 |
| LKE 集群 | `lumen-e2e-1226-lke` | `sg-sin-2`，Kubernetes `1.37`，standard，非 HA，tags 含 `e2e:lumen-1226` | 保留 |
| LKE 节点池 | 默认池，规格 `g6-standard-2` | 初始 count=1；扩容到 count=2；不启用自动伸缩 | 保留 |
| K8s Deployment | `lumen-e2e-web`（`default` 命名空间） | `nginx:1.27-alpine`，初始 1 副本，端口 80 | 保留 |
| K8s LoadBalancer Service | `lumen-e2e-web-svc` | ClusterIP 先不建；直接 LoadBalancer；HTTP 80→80；随后增加 HTTPS 443→80 与 TLS annotations | 保留 |
| K8s TLS Secret | `lumen-e2e-tls` | `kubernetes.io/tls`，`tls.crt` 为 Leaf+Intermediate，`tls.key` 为 Leaf 私钥（测试用） | 保留（集群内） |
| K8s PVC | `lumen-e2e-data` | 10 GiB，ReadWriteOnce，使用集群默认 StorageClass | 保留 |
| 反向代理后端 | `/opt/lumen-e2e/echo.py` → `127.0.0.1:8080` | 无第三方依赖的 Python `http.server`，返回 JSON，回显 method/path/headers 与唯一 marker | 随主机保留 |
| Nginx 配置 | `/etc/nginx/conf.d/lumen-e2e.conf` | `/healthz` 200；`/api/` → `127.0.0.1:8080`；透传 Host/XFF/XFP/X-Request-ID；日志落盘 | 随主机保留 |

### 3.4 费用与资源上限

以测试前 `/linode/types`、`/lke/types` 与公开价格估算，**不启用** HA、Premium、备份、自动伸缩，限额如下：

| 资源 | 数量/规格 | 预估月费（USD） |
|---|---|---|
| 主云主机 | 1 × `g6-nanode-1` | ≈ $5 |
| 删除验证主机 | 1 × `g6-nanode-1`（仅测试期间） | ≈ $5（按小时计，随后删除） |
| LKE 节点 | 2 × `g6-standard-2`（初始 1，扩容后 2） | ≈ $48 |
| LKE 标准控制平面 | 1 | $0 |
| NodeBalancer | 2 × common（平台 1 + CCM 自动 1） | ≈ $20 |
| Block Storage | 1 × 10 GiB（由 PVC 自动创建） | ≈ $1 |
| **保留资源稳态合计** | 主机 1 + LKE 节点 2 + NB 2 + 卷 1 + 网络免费项 | **≈ $74/月**（实际按 Linode 小时计费与税费为准） |

执行中设硬上限：不创建第 3 个 NodeBalancer、不创建第 3 个 LKE 节点、不创建第 2 个 PVC、不创建大于 20 GiB 的卷、不创建第 3 台主机、不开启付费附加项。一旦资源数到顶必须停下检查，先记录证据再决定是否继续。资源清单与花费变化在报告中列明。

### 3.5 隔离、凭据与运行期数据

- 独立运行目录：`%TEMP%\linode-lumen-e2e-20261226\`（系统临时目录，不进入仓库与交付物）。包含 Token 副本、`tokens.json`、认证数据、凭据密钥、模板/任务数据、CA/服务器私钥、节点私钥、证书链、kubectl 配置、测试脚本与原始截图。
- 面板进程：`HOST=127.0.0.1`、独立 `PORT`、`DATA_FILE`、`AUTH_FILE`、`CREDENTIAL_TRUSTED_ROOTS_FILE`、`CREDENTIALS_FILE`、`LB_RECORDS_FILE` 等均指向运行目录；设置 `PANEL_USER/PANEL_PASSWORD` 临时管理员，不写入仓库。
- 日志与报告**绝不出现完整 Token、私钥、证书私钥、管理员密码**；证书只记录指纹/序列号/SAN/有效期；Token 仅显示末 4 位。公开 IP 在仓库证据中脱敏。
- 真实 Token 由用户提供，本次只写入运行期 `tokens.json`（项目自身机制）并通过面板添加；仓库最终 `git status` 必须不存在 Token/密钥/证书私钥。

## 4. 测试策略与方法

### 4.1 证据层级

| 层级 | 方法 | 用途 |
|---|---|---|
| L0 基线 | 真实运行项目自带 Node 测试（默认 12 个文件 + LKE integration） | 确认改动前已有行为；不作为真实环境通过依据 |
| L1 面板 API 实测 | 带 Cookie 会话调用面板 BFF；记录请求、HTTP 状态、响应摘要、耗时 | 验证业务编排、校验、缓存失效、数据形状 |
| L2 浏览器真实操作 | Chrome 1600×1000，CDP 点击/输入/等待；关键页面截图；收集 console error / pageerror；记录关键网络请求 | 验证实际 UI 能走通核心流程；不只看接口 |
| L3 官方 API 独立 Oracle | 直接 `GET https://api.linode.com/v4/...` | 独立确认资源、配置、证书指纹、Volume、External IP、事件等真实状态 |
| L4 环境实测 | SSH 登录主机、`authorized_keys`、systemd/nginx、`curl`、`openssl s_client`、DNS 解析、Kubernetes API/kubectl | 验证“真的能用”：转发、TLS、健康、扩缩容、自动供给 |

后续每个关键用例都要求 L1/L2/L3/L4 中适用的层级相互印证；仅 HTTP 200 或仅出现“成功”Toast 不算通过。

### 4.2 浏览器与自动化

- 使用本机 Chrome headless（`--remote-debugging-port`，独立 `--user-data-dir` 于 TEMP）+ Node 24 原生 WebSocket CDP；脚本放 TEMP，不修改项目。
- 记录每个关键场景的截图（原始放 TEMP，筛选后复制至证据目录；确认无 Token/私钥/密码）。
- 对每个页面收集 `Runtime.exceptionThrown`、`Log.entryAdded`（error 级）、`console.error`；关键操作后检查 DOM 与网络响应。
- 主要 UI 流程：登录 → 凭据上传 → 防火墙创建/编辑 → 开机模板创建 → 快速创建（1 台）→ 任务完成/主机详情 → 负载均衡创建 → 主机操作 → LKE 创建/扩容 → Explorer Service。若某步 UI 无法完成，记录 UI 缺陷，不把它伪装成通过；允许用对应面板 API 继续验证后端编排，并在报告中区分“UI 失败”和“后端通过”。

### 4.3 等待与轮询约定

- 云主机创建任务：轮询 `/api/boot-jobs/{id}`，每 5–10 秒；期望 5–15 分钟；单步骤上限 20 分钟，超时记失败并保留当前阶段。
- 云主机电源操作：轮询官方 API 实例 `status` 至 `running/stopped`，再等约 15–30 秒让 SSH 恢复；重启后等待 25 秒并重试。
- NodeBalancer：创建后等待 30–120 秒让节点健康变 `UP`；E2E HTTP/HTTPS 最多重试 20 次/每次间隔 5 秒；若一直 DOWN，记录 config/nodes/health 证据。
- LKE 创建：每 30 秒轮询 `/api/accounts/{a}/lke/{id}` 或上游，最多 45 分钟；节点 Ready 需 Kubernetes 读数；不把 `provisioning` 视为成功。
- Service External IP：每 10–15 秒轮询，最多 15 分钟；随后官方 `GET /nodebalancers` 查新 ID/配置。
- PVC：每 5–10 秒轮询至 `Bound`，最多 10 分钟；随后查 Volume 与 PV。若 `WaitForFirstConsumer`，先创建引用 PVC 的 Pod/Deployment（用独立 nginx 挂载）或使用 Immediate StorageClass；按实际 StorageClass 行为处理并记录。
- 不静默重试创建操作：写请求失败时先看响应与官方 API 是否已产生资源，禁止重复创建。读取轮询可重试。

### 4.4 查询回读与一致性判定

对每个创建/修改操作记录：操作前快照 → 请求/响应 → 面板回读（列表 + 详情）→ 官方 API 回读 → 外部实测。一致性字段至少包括：

- 标识：ID、label、accountId、region、tags、tags 大小写、创建时间。
- 配置：主机规格/镜像/状态/IP/防火墙；防火墙 label/tags/status/规则/版本/设备；NodeBalancer label/throttle/type/configs/ports/protocol/ssl_commonname/ssl_fingerprint/nodes/health/stats；LKE label/version/pools/count/nodes/status；K8s spec/status/annotations/External IP。
- 关系：VPC 子网内主机 IP；NodeBalancer 后端 → 主机私网 IP；Service → External IP → 新 NodeBalancer ID；PVC → PV → Volume ID → 挂载节点；防火墙 devices → 主机 ID。
- 缓存：若写后立即读出现旧值，记录为缓存失效缺陷（并区分 `refresh=1` 是否恢复）；不能只凭强制刷新后的值判通过。
- 所有比较使用原始值/规范化值并写测试用例 ID 到证据 JSON；报告给出 PASS/FAIL/BLOCKED 与缺陷编号。

### 4.5 负向与边界（控制成本）

在创建主资源前执行不产生新资源或只读的校验：

- 未登录访问受保护 API → 401；错误 HTTP 方法/未知路径 → 404/405（不修改状态）。
- 开机模板：引用不存在的 VPC/子网、禁用密码且无 SSH key、重名主机、非法主机名，preflight 应拒绝，不创建主机。
- 防火墙：不合法的公网/端口/协议、重复名称应拒绝；风险规则应进入确认（不提交公网 SSH）。只读/scope 拒绝因当前只有 `*` Token，无法真实触发；记录为未覆盖并引用既有 mock 测试。
- NodeBalancer：重复 label、无节点、无证书、后端主机不在区域/无私网 IP，preflight 应拒绝。
- LKE：非法集群名、不可用版本、空节点池、跳版/降版、删除最后一个节点池等应拒绝；不在本次真实执行中触发破坏性操作。

## 5. 进入准则、暂停条件与退出准则

### 5.1 进入准则

- 用户明确授权使用提供的 Token 创建真实资源并保留；Token 有效、scope 足够。
- 测试计划已产出；已记录基线 `git diff` 哈希与自动化测试结果。
- 运行目录、管理员凭据、CA/SSH 密钥已准备在 TEMP；确认不会写入仓库敏感信息。
- 资源上限/费用上限已确认（3.4 节）。

### 5.2 暂停/停止条件

出现以下任一情况先停下并记录，不继续扩大创建：

1. Token 失效/权限不足，或账号开始出现非本测试的并发资源/异常计费。
2. 预期外出现重复计费资源（例如同一幂等操作创建 2 台主机或 2 个 NB）或资源数超过 3.4 上限。
3. NodeBalancer 创建失败后回滚残留、LKE 创建失败产生孤儿资源、LKE 节点 pool 一直异常且无法判断是否继续。
4. 任何操作可能触达工单写流程，或验证中误触工单；立即停止该分支。
5. 发现可能危害账号安全的情况（Token/私钥外泄、意外公网 SSH 暴露）。已经按风险最小化配置（SSH 仅本机 /32、无密码登录），若发现公网 22 暴露立即停止并只做风险评估、不删除保留资源。

允许在记录后继续的分支：单项 API schema 兼容失败（改为官方 API 补位以验证下游真实能力，并在报告中分开判定）、UI 自动化选择器失效（记录并改用面板 API 验证后端，之后单独定位 UI）。

### 5.3 退出准则

- 计划内用例全部执行/有结论；P0 全部 PASS 或 FAIL/BLOCKED 有证据。
- 主资源全部处于预期运行状态/已保留；删除验证主机确认已删；台账与官方 API 核对一致。
- 没有未记录的创建请求；没有工单创建/修改；事件日志可证明。
- `docs/test-reports/` 产出：实测报告（结果矩阵、缺陷/缺口、证据索引、资源清单、费用）、后续修改建议文档（按优先级、根因、建议修改文件/接口/测试）、资源保留清单。
- 源码 `git diff` 与基线一致（只新增 `docs/` 文件）；验证记录附上哈希/状态。

## 6. 详细测试用例

> 状态标记：`PASS` / `FAIL` / `BLOCKED` / `N/A`。P0 为核心验收，P1 为重要管理与回读，P2 为补充/可选项。实际结果及证据 ID 在执行后写入测试报告。表中“期望”是判定基线。

### 6.1 基线、登录与账号

| ID | 级别 | 步骤与方法 | 期望与判定 | 证据 |
|---|---|---|---|---|
| BASE-01 | P0 | 运行 `node --test` 默认全部 12 个测试文件；另运行 `test/lke.integration.test.js` | 默认 59/59、LKE 1/1 通过；记录耗时与 Node 版本；mock 结果只作基线 | 测试输出、版本 |
| ENV-01 | P0 | 用测试管理员登录面板；通过面板 API 添加真实 Token（若可行亦在 UI 核对账号列表）；读取 `/api/accounts`、`/api/meta` | 登录成功；Token 仅回显末 4 位；scope 解析为全部读写；邮箱/账号名正确；`/api/meta` 返回区域/类型 | HTTP 记录、脱敏截图 |
| ENV-02 | P1 | 未带 Cookie 请求 `/api/instances`；带 Cookie 访问初始资源列表 | 未登录 401（含 `auth:true`）；登录后 0 个实例/NB/VPC/防火墙/LKE/卷，与官方 API 一致 | 状态码、页面截图 |
| ENV-03 | P1 | 浏览器首次加载主要页面（概览、云主机、网络、LKE、凭据、费用、日志）；收集 console/pageerror；只读核对 | 页面正常渲染无 runtime error；无 token 泄漏；不触发工单写 | 页面哈希/截图、错误日志 |

### 6.2 凭据中心（SSH 与 HTTPS 证书）

| ID | 级别 | 步骤与方法 | 期望与判定 | 证据 |
|---|---|---|---|---|
| CRED-SSH-01 | P0 | 在 TEMP 生成 Ed25519 密钥对；通过凭据中心（优先 UI，失败记录并走 API）上传公钥：`lumen-e2e-1226-ed25519`，备注、绑定账号；读取列表/详情与 `/api/credentials` | 解析算法 Ed25519、指纹与 `ssh-keygen -lf` 一致；仅返回公钥；私钥未上传/未返回；适用账号正确 | 生成本地记录、上传响应、列表、指纹比对 |
| CRED-SSH-02 | P1 | 更新公钥显示名称/备注，读回；校验不允许私钥/畸形公钥输入（若做负向） | 修改回读一致；私钥输入被拒绝；接口从不返回私钥 | 请求/响应 |
| CRED-CERT-01 | P0 | 生成 Root CA、Intermediate CA、Leaf v1（SAN `*.sslip.io`，2048/EC 耐用到 2027+）；以仅测试运行实例信任 Root 的配置启动面板；上传 `certificateChain=leaf+intermediate`、`privateKey`；预览与保存；读取 `/api/credentials` | 链顺序/签名/有效期/私钥配对校验通过；返回 primaryDomain/SAN/issuer/指纹/日期；响应不含私钥/密文；证书状态 valid；列表详情一致 | 本地 openssl 校验结果、API 响应、脱敏截图 |
| CRED-CERT-02 | P0 | 浏览器 UI 上传/查看证书（或 UI 预览），检查页面 DOM 不出现私钥；尝试 GET 接口 | 页面只显示元数据/指纹；`privateKey`/`encryptedPrivateKey` 不出现在响应/页面源码；文件权限/模式保存在运行目录 | 页面截图、响应脱敏记录 |
| CRED-CERT-03 | P1 | 检查不合法链顺序/不受信根/短有效期等负向预览（纯校验，不保存） | 明确拒绝并解释；不落库；无部分保存 | 响应摘要 |

### 6.3 VPC

| ID | 级别 | 步骤与方法 | 期望与判定 | 证据 |
|---|---|---|---|---|
| VPC-01 | P0 | 查找并尝试项目内 VPC 创建：UI 网络→VPC 页面是否存在“新建 VPC”入口；HTTP 路由清单是否存在 `POST /api/vpcs`（及 `POST /api/accounts/:id/vpcs`）；如无入口，记录缺口 | **预期当前版本缺失**：无 UI 入口、无创建 API；用户要求的“项目内创建 VPC”判 FAIL（产品缺口），不得用官方 API 的成功覆盖此项 | 页面截图/路由表、尝试响应（若调用） |
| VPC-02 | P0 | 为使其后用例能验证 VPC 联动，以官方 `POST /v4/vpcs` 创建 `lumen-e2e-1226-vpc`（region `sg-sin-2`，子网 `10.42.0.0/24`） | 上游创建成功；记录 VPC/子网 ID 与 CIDR；这是测试夹具补位，不是 VPC-01 通过 | 官方响应、资源台账 |
| VPC-03 | P0 | 通过面板读取 `/api/vpcs`、`/api/accounts/{id}/vpcs/{id}`；浏览器打开 VPC 列表/详情，确认子网、IP、主机拓扑；创建主机后再查 | 列表/详情包含新 VPC 与子网；`/ips` 返回主机 VPC IP/接口映射；拓扑/计数与官方 API 和实例 IP 一致；无错误横幅 | API 回读、页面截图 |

### 6.4 防火墙

| ID | 级别 | 步骤与方法 | 期望与判定 | 证据 |
|---|---|---|---|---|
| FW-01 | P0 | 通过 UI 新建 `lumen-e2e-1226-fw`：标签、三条入站规则（TCP 22 仅 `<tester-ip>/32` 允许；TCP 80 公网允许；TCP 443 公网允许）、出站默认 ACCEPT、入站默认 DROP；保存 | 创建 201；详情/列表/官方 API 回读一致；规则顺序/端口/来源 CIDR/动作/策略/标签正确；初始 rule version 递增 | UI 截图、保存请求响应、官方回读 |
| FW-02 | P0 | 编辑 `FW-01`：改标签/增加标签、改备注类规则名称、新增一条出站规则或调整非风险规则；保存后读取详情、官方 API、规则版本；验证仅元数据改动不递增规则版本（可做一次纯改名） | 基本信息与规则更新成功；只改元数据不递增 rules version；规则变更递增并保留入站/出站；UI 与官方一致；不存在“200 但未保存” | 编辑前后快照、版本对比 |
| FW-03 | P1 | 负向：重复名称；非法端口/前缀/超过 25 条预算（不提交创建） | 被拒绝且不产生新防火墙；错误信息可读 | 错误响应 |
| FW-04 | P0 | 在开机任务中绑定该防火墙与主机；启动后检查防火墙 devices、主机详情、官方 `/networking/firewalls/{id}/devices`；从外网测试 22/80/443 实际可达性 | 主机创建后自动绑定；设备列表含主办主机关联；SSH 仅测试 IP 可通，80/443 经主入口可达；非允许端口被阻断（如能安全验证） | 任务状态、设备回读、端口测试 |

### 6.5 开机模板与快速创建主机

| ID | 级别 | 步骤与方法 | 期望与判定 | 证据 |
|---|---|---|---|---|
| TPL-01 | P0 | UI 新建自定义模板：名称/描述、Debian 12、平台 SSH 公钥（CRED-SSH-01）、禁用密码登录、公网+私网 VPC/子网、防火墙 FW-01、cloud-init `nginx-ready`、标签；保存并读取详情 | 模板创建成功、版本 1；labels 解析正确；平台公钥 ID 引用存在；模板列表/卡片/详情与官方无对应项（本地数据）一致 | 表单与保存响应、模板截图 |
| TPL-02 | P1 | 编辑模板描述/标签（不改变关键引用），保存并读回；对新模板运行 preflight；负向：临时将 VPC 引用改为不存在/重名等不保存或测试失败分支 | 版本 +1，回读更新；preflight 对合法配置返回 `ok:true`、1 台费用/名称/网络/密钥/firewall 解析正确；非法引用被 preflight 拒绝且不产生任务 | API/官方回读、preflight 摘要 |
| HOST-01 | P0 | 快速创建：选模板、自定义 `g6-nanode-1` 规格、区域 `sg-sin-2`、数量 1、命名 `lumen-e2e-1226-rp`、`idempotencyKey`；运行 preflight 后提交 `POST /api/boot-jobs`（优先 UI 操作） | preflight 通过；返回 202 任务；仅 1 台；幂等键重复提交不新增主机（如执行）；后续 5 阶段推进 | 请求/响应、任务截图、官方实例 |
| HOST-02 | P0 | 轮询任务至完成；核对 `hosts[0].status=ready`、steps 全 done、instanceId/publicIPv4/privateIPv4、firewallAttached、hostname；官方 API 核对实例规格/镜像/标签/IP/状态 | 任务 completed；1 台主机存在且 running；公网/私网 IP 与官方及 VPC 子网一致；配置/标签/镜像正确；无多余主机; 密码/私钥未泄露 | 任务 JSON、官方实例、VPC 回读 |
| HOST-03 | P0 | 用本地私钥 `ssh -i ... root@<public-ip>` 登录；检查 `/root/.ssh/authorized_keys` 含平台公钥；`hostname`；检查 cloud-init 完成（`cloud-init status --wait`）、nginx 运行、`curl http://<public-ip>/healthz` 返回 ok | SSH 仅凭平台公钥成功（无密码交互）；`authorized_keys` 有且算法/指纹匹配；cloud-init/nginx 生效；公网 `/healthz` 可达；证明“平台凭证自动注入”闭环成立 | SSH 命令输出（不含密钥）、远端文件行、curl 结果 |
| HOST-04 | P0 | 读取 `/api/instances`、`/api/accounts/{a}/instances/{id}`、`/api/accounts/{a}/instances/{id}/events`、`/impact`、`/ip-addresses`（按路由）；浏览器打开云主机列表/详情 | 列表/详情字段正确（规格、IP、标签、防火墙、K8s 无）；事件包含创建/开机；impact 有效；浏览器页面可显示；缓存立即失效读到新主机 | API 回读、页面截图、官方对比 |
| HOST-05 | P0 | UI/面板 API 对主主机执行关机 → 轮询 stopped/offline → 开机 → running → 重启 → running；每步用官方状态、面板详情、SSH/`/healthz` 验证；读事件 | shutdown 后实例 stopped 且 SSH/HTTP 不可达；boot 后 running 且服务恢复；reboot 后 running、SSH 恢复、事件含 reboot；操作期间不产生重复主机；按钮/确认气泡行为正常（UI） | 各阶段状态/时间线、事件、SSH 返回 |
| HOST-06 | P0 | 用同模板快速创建第 2 台 `lumen-e2e-1226-del`（数量 1，独立幂等键），等待 ready 并 SSH 验证；通过 UI 删除确认（输入名称）或面板 DELETE 删除；随后轮询官方/面板，检查事件、防火墙设备 | 第 2 台主机真实创建/可登录；删除确认/操作成功；官方 GET 404、面板列表不含；事件含 delete；防火墙设备自动移除；主主机及其余资源不受影响 | 创建/删除请求、官方 404、事件、设备列表 |
| HOST-07 | P1 | 负向：不存在的实例 ID 操作；模板 preflight 名称冲突（现有 `lumen-e2e-1226-rp`）；非法命名；无 SSH key 且禁用密码 | 返回合适 4xx，不创建/不删除任何资源；错误可读；无状态改变 | 响应摘要 |

### 6.6 真实反向代理（主机侧）

| ID | 级别 | 步骤与方法 | 期望与判定 | 证据 |
|---|---|---|---|---|
| RP-01 | P0 | SSH 到 `lumen-e2e-1226-rp`：部署 `/opt/lumen-e2e/echo.py`（监听 `127.0.0.1:8080`，返回 JSON，包含 method/path/query/headers 与 `marker=lumen-e2e-1226`），用 systemd 托管；本机 `curl http://127.0.0.1:8080/api/echo?from=local` | 服务启动、开机自启；返回 JSON 含路径、查询、请求头与 marker；回显 `X-Forwarded-*` 等收到的值 | 远端脚本/单元、远端 curl |
| RP-02 | P0 | 配置 Nginx：`/healthz` 返回 `lumen-e2e-ok`；`/api/` 反代到 127.0.0.1:8080，透传 Host、X-Forwarded-For/Proto/Host、X-Request-ID，保留请求头；`nginx -t` 后 reload；直连公网验证 `/healthz` 与 `/api/echo?direct=1` | Nginx 配置校验通过；直连公网 `/healthz` 200 文本；`/api/echo` 200 JSON，带转发头；日志可见 upstream 请求；证明真实反向代理而非默认页 | nginx 配置、`nginx -t`、直连 curl、日志 |
| RP-03 | P0 | 临时停止 Nginx（或阻止 upstream）观察 NodeBalancer 健康节点变 DOWN，随后恢复；观测节点状态变化 | 健康检查反映真实后端状态；恢复后回 UP；不误报 healthy | NodeBalancer 节点状态时间线 |

### 6.7 平台 NodeBalancer（含平台证书自动注入）

| ID | 级别 | 步骤与方法 | 期望与判定 | 证据 |
|---|---|---|---|---|
| NB-00 | P1 | 通过面板读取 `/api/nodebalancer-options?accountId=` 与 preflight（无副作用） | 区域列表含 `sg-sin-2`；主机含主主机且私网 IP 正确；证书可选；preflight 对缺节点/缺证书/重复名拒绝；合法参数 `ok:true` | options/preflight 响应 |
| NB-01 | P0 | 通过 UI 新建 NodeBalancer：label `lumen-e2e-1226-nb`、普通型、`sg-sin-2`、证书 CRED-CERT-01、节点主主机、HTTPS 后端端口 80、启用 HTTP 80→80、健康检查 `/healthz`；提交并等待就绪 | **目标**：自动创建 NB → HTTPS 443 config（ssl_cert/ssl_key）→ HTTPS node → HTTP 80 config → HTTP node；全部成功并读回。**若因 3.2 的 API 漂移失败**：记录真实错误/回滚/是否有残留（FAIL），进入 NB-FALLBACK；不得判 PASS | 创建请求响应、官方 NB/configs/nodes、面板详情、截图 |
| NB-FALLBACK | P0 | 仅当 NB-01 失败时：使用官方 API 按当前 v4.215.0 契约创建等价 NB（含 `vpcs`/`subnet_id`/内联 nodes 等经核实必填字段），并为真实转发测试准备 HTTPS 证书。**明确标注：这是夹具补位，不抵消 NB-01 的项目缺陷** | 官方创建成功；记录与面板请求的字段差异及正确请求；不手工修改项目状态数据 | 官方创建请求/响应、字段 diff |
| NB-02 | P0 | 对最终可用 NB 执行：检查官方 configs 的 `ssl_commonname` 与 `ssl_fingerprint`；`openssl s_client -connect <nb-ip>:443 -servername <sslip-host> -CAfile root.pem -showcerts`；`curl --cacert root.pem https://<sslip-host>/healthz` | 443 配置为 https；证书 CN/SAN 与上传证书一致；指纹与平台证书/本地上传叶子一致；TLS 链验证通过（用测试 Root）；HTTP 80 可用；不出现证书错误 | openssl/curl 输出、官方 config 摘要 |
| NB-03 | P0 | 等待并核对 HTTP/HTTPS config 的 `nodes_status`/node `status` 为 UP；读取 `/api/accounts/{a}/nodebalancers/{id}`（configs+nodes+stats）与列表 `/api/nodebalancers` | 两个 config 的节点均 UP；面板详情/节点健康/统计与官方一致；列表含 NB 与端口 | 官方/面板 JSON、时间线 |
| NB-04 | P0 | 经 NodeBalancer 发真实请求：`GET http://<nb-ip>/healthz`、`GET http://<nb-ip>/api/echo?via=http`；`GET https://<sslip-host>/api/echo?via=https` 带自定义 `X-E2E-Marker` 与 `X-Request-ID`；重复 5–10 次 | 全部 200；响应来自主机 nginx→echo 后端；body 的 path/query/Host 正确；`X-Forwarded-For` 包含客户端 IP、`X-Forwarded-Proto=https`（HTTPS）、自定义头完整；无 502/503/504；证明双向链路与正确转发 | 多次 curl 原始响应、远端日志、NB 统计 |
| NB-05 | P0 | 修改 NB 的 label/`client_conn_throttle`（例如 5→7 或合法新值）并读回列表/详情/官方；必要时测试节点增删接口（可在主机加第二监听端口） | 修改成功并立即回读一致；列表缓存失效；不改端口/证书；节点增删若执行也可回读（失败记缺陷） | before/after 快照 |
| NB-06 | P1 | 如 NB-01 由平台创建：用 CRED-CERT-REG 证书替换（v2，新 SAN 或新密钥），检查旧证书仍被服务；通过面板“更新监听”/API 应用当前版本；再走 NB-02/NB-04 验证新证书和新指纹 | 替换保存生成 v2；旧监听未自动切换；显式应用后服务新证书、指纹更新、HTTPS 仍转发正确；证书引用版本一致。若 NB-01 失败导致无平台记录，本项记 BLOCKED 并解释 | 证书版本历史、TLS 指纹前后、HTTPS 响应 |

### 6.8 LKE 集群生命周期与 Kubernetes Explorer

| ID | 级别 | 步骤与方法 | 期望与判定 | 证据 |
|---|---|---|---|---|
| LKE-01 | P0 | 读取 `/api/lke-options?accountId=`；preflight 合法配置；通过 UI 创建集群 `lumen-e2e-1226-lke`：`sg-sin-2`、版本 `1.37`（以 options 最新稳定为准）、standard、非 HA、1 个 `g6-standard-2` 节点池 count=1、tags；不启 ACL（或读默认） | preflight 通过；POST 成功；集群进入 provisioning → active；无同名冲突；节点池/节点创建；控制平面 endpoint/可访问；初始费用估算正确 | preflight、创建响应、轮询时间线、官方 cluster |
| LKE-02 | P0 | 等待 active 与 node Ready；读取面板列表 `/api/lke`、详情 `/api/accounts/{a}/lke/{id}`（pools/nodes/endpoints/versions）、官方 cluster/pools；下载 kubeconfig（保存 TEMP，不打印）；通过 BFF Explorer 读取 nodes/namespaces/pods/deployments/services/pvc/storageclasses；验证 kubeconfig 可连真实 API | 集群 active、1/1 节点 Ready；详情节点标签/IP/K8s 版本正确；kubeconfig 下载成功且能连接；BFF 各类列表 200、无 401/500；只返回必要数据；无 kubeconfig 泄漏在普通响应 | 面板/官方 JSON、kubectl 输出、BFF 列表摘要 |
| LKE-03 | P0 | 通过面板（优先 UI 节点池弹窗或 API `PUT .../pools/{pid}`）将 count 1→2；轮询详情/官方 pool 与实例，等待 2 个节点 Ready；核对新增节点名称/IP/K8s 版本，旧节点未重建（记录） | 节点池 count=2；官方出现第 2 个节点实例；2/2 Ready；BFF Nodes 与官方/上游实例一致；面板列表/详情回读正确；无额外节点池 | pool 前后、节点时间线、BFF 回读 |
| LKE-04 | P0 | 通过 BFF 创建 Deployment `lumen-e2e-web`（`default`，`nginx:1.27-alpine`，1 副本，labels `app=lumen-e2e-web`，port 80）；等待 Available；然后执行 scale 1→2→1、restart（annotation 变化/Pod 滚动）、pause/resume；读取 Pod 日志（尾部） | Deployment 创建成功，Ready=1 后 Available；scale 读数正确、Pod 数量与镜像一致；restart 导致新 Pod/新 RS；pause/resume 的 spec.paused 正确；日志非空可下载；BFF 回读与 kubectl 一致 | Deployment/Pod JSON、时间线、日志摘要 |
| LKE-05 | P0 | 查看 StorageClasses（BFF 与 kubectl）；通过 BFF `POST /api/kube/{a}/{id}/pvc?namespace=default` 创建 `lumen-e2e-data`（10Gi，RWO，默认 SC）；轮询 PVC/PV；从官方 `/volumes` 查新卷；需要时创建引用 PVC 的测试 Pod 以满足 WaitForFirstConsumer；读取 `/api/volumes`、面板卷详情 | PVC 最终 Bound、容量 10Gi、SC 正确；PV 生成且绑定；官方出现新 Volume（10Gi，关联节点/Linode，状态 active/attached），面板 `/api/volumes` 列表/详情包含它；如 UI 无创建入口，记录 UI 缺口但后端 API 路径通过 | PVC/PV/Volume 三处、SC、官方卷、BFF 列表 |
| LKE-06 | P0 | 在 Explorer 创建 `LoadBalancer` Service `lumen-e2e-web-svc`（UI 表单：selector `app=lumen-e2e-web`，80→80；不选 TLS）；轮询 `status.loadBalancer.ingress`；对比创建前 NodeBalancer 列表，识别 CCM 新 NB；等待 endpoint/IP；HTTP `curl http://<external-ip>/` 或服务主机名 | Service 创建成功；CCM 自动新建独立 NodeBalancer（ID 非平台 NB），并配置 80 端口和节点；External IP 回填；经 External IP HTTP 返回 nginx 页面；面板 NB 列表/详情能回读该新 NB（缓存刷新后）；未手工创建该 NB；资源成本 +$10 月记录 | 创建前后 NB 列表、官方 NB/config/nodes、Service YAML/status、curl 响应 |
| LKE-07 | P0 | 在集群中用 kubectl 创建 TLS Secret `lumen-e2e-tls`（type `kubernetes.io/tls`，cert=leaf+intermediate，key）；通过 BFF PUT 更新同一 Service：增加 port 443→80 与 annotations `linode-loadbalancer-default-protocol: http`、`linode-loadbalancer-port-443: {"protocol":"https","tls-secret-name":"lumen-e2e-tls"}`；轮询官方 NB configs 出现 443 https/证书；用 `<nb-ip-dashed>.sslip.io` + `--cacert` 做 HTTPS 转发验证 | 443 config 在同一 NB 上创建且 ssl_commonname/fingerprint 与证书一致；HTTP 80 保持可用；HTTPS 返回 nginx 页面/正确状态；TLS 链验证通过；Secret 内容未进入普通 API 响应；如 UI 无法配置 annotations/TLS，记录 UI 缺口但 BFF+K8s+CCM 路径通过 | Service 更新前后、NB config、TLS 握手、curl HTTPS、Secret 脱敏检查 |
| LKE-08 | P1 | 通过面板修改集群 label/tags（`PUT /api/accounts/{a}/lke/{id}`），列表/详情回读；再读 ACL 只读接口是否正常 | 修改成功并立即回读；ACL 读取 200/合理空态；不启 HA、不删集群；无节点重建 | 修改前后 JSON |
| LKE-09 | P1 | 负向：非法名称/不可用版本/跳版升级/删除最后一个节点池/不存在资源；若已在 mock 覆盖可只做少量真实校验 | 正确 4xx，无资源变化；面板信息可读 | 响应摘要 |

### 6.9 跨模块查询、缓存与事件

| ID | 级别 | 步骤与方法 | 期望与判定 | 证据 |
|---|---|---|---|---|
| QUERY-01 | P0 | 创建/修改全部完成后，读取面板核心集合：`/api/instances`、`/api/volumes`、`/api/vpcs`、`/api/firewalls`、`/api/lke`、`/api/nodebalancers`、`/api/placementgroups`、`/api/images`、`/api/accounts`；逐项与官方 API 对账 | 各自计数、ID、label、status、关系字段正确；占位 VPC 子网/卷等来自真实上游；无缓存旧值；无 500；多账号（仅 1 个）无串数据 | 对账 JSON、ID 列表 |
| QUERY-02 | P0 | 逐个读取已创建资源的详情端点：主机详情/事件/影响面，VPC 详情，防火墙详情，LKE 详情，NodeBalancer 详情/configs/nodes/stats，Volume 详情，K8s Service/PVC/PV | 均 200；创建/修改字段一致；NodeBalancer 显示 2 个实例及最新 label；Volume 显示由 PVC 自动创建；Service annotations 完整；不存在 404/旧值 | 详情摘要、对账表 |
| QUERY-03 | P1 | 读取 `/api/events`（7/30/90 天）、`/api/overview`、`/api/billing`、`/api/transfer`、`/api/maintenance` | 事件出现本次 instance create/boot/shutdown/reboot/delete、volume create/attach、NB create/update、LKE create；概览计数反映新资源；账单/流量无异常；无工单写动作；billing 历史不因测试被篡改 | 事件筛选、概览数字、账单/流量摘要 |
| QUERY-04 | P1 | 验证缓存/刷新：写后立刻读取（不强制 refresh）与 `refresh=1` 对比；重复读取；读取 `/api/cache-stats` | 写后列表/详情立即返回新值；`refresh=1` 可强制上游复核；统计正常；无 stale 旧值；如失败记录具体资源与等待后的恢复情况 | 时间序列、cache-stats |
| QUERY-05 | P1 | 浏览器逐页打开资源相关页（云主机、负载均衡、块存储、Kubernetes、VPC、防火墙、凭据、事件、概览）；检查显示/console error | 页面无 runtime error；列表/详情显示本次资源；没有错误 Toast/空态；截图留存 | 截图、console 记录 |
| QUERY-06 | P1 | 审计证据：统计本测试脚本/浏览器对 `/api/tickets` 的调用；查询官方事件中 support/ticket 相关动作；确认无工单创建/回复/修改 | 工单写调用 0；官方事件无 ticket/create/reply；不出现工单流程截图 | 请求日志汇总、事件筛选 |
| QUERY-07 | P1 | 负向 API：不存在的资源详情/操作、未登录、非法请求体（选择无副作用项） | 返回 401/404/400 等，未改变资源；错误信息不泄漏敏感信息 | 响应摘要 |

## 7. 执行顺序与时间安排

按依赖与耗时并行化；预计墙钟 2–4 小时（主要耗时 LKE 创建/节点 Ready/Service LB）。

| 阶段 | 内容 | 预计耗时 | 依赖/说明 |
|---|---|---|---|
| P0 预检 | 基线测试、Token/账号/区域/配额探测、API 规范对照、计划落盘、git 基线 | 15 分钟（部分已完成） | 无 |
| P1 夹具准备 | 生成 SSH/CA/证书密钥；TEMP 启动面板；登录、添加账号；上传平台 SSH 公钥与证书 v1；创建 VPC（VPC-01 缺口记录 + 官方补位）；准备 kubectl | 20 分钟 | 账号可用；VPC 创建缺失先记录 |
| P2 防火墙与模板 | UI/API 创建防火墙，修改并回读；创建模板、preflight、修改版本 | 15 分钟 | P1 |
| P3 主机 | 快速创建主主机（1 台）并等 ready；SSH、cloud-init、nginx 验证；读回 | 5–15 分钟 | P2；可与 P5 LKE 创建并行 |
| P4 反向代理 + NodeBalancer | 部署 echo/Nginx；平台 NB 创建验证；若失败记录并官方补位；TLS/HTTP 转发与回读、证书轮换 | 20–40 分钟 | P3、证书 |
| P5 LKE | 创建集群 → active；Explorer；扩容 → 2 nodes Ready；Deployment；Service→NB；TLS Secret+annotations→HTTPS；PVC→Volume；读回 | 40–90 分钟 | P1；创建可尽早启动并与 P3/P4 并行 |
| P6 主机生命周期/删除 | 主机关机/开机/重启与恢复验证；创建/删除一次性主机；事件与设备核对 | 20–30 分钟 | P3；尽量不打断 P4 的转发验证，可在 P4 完成后执行 |
| P7 总对账与 UI 巡检 | 全集合对账、详情回读、缓存、事件、概览、工单审计、逐页 UI 巡检 | 20 分钟 | P3–P6 |
| P8 报告 | 证据归档、资源台账、失败归因、后续修改建议、计划符合性自检、git 复核 | 30–45 分钟 | 全部结束 |

**并行安排**：LKE 集群创建/节点就绪可在防火墙/模板准备后尽早发起；主机与 NodeBalancer测试互不依赖 LKE。扩容放在 LKE 集群初始节点 Ready 后；Service/PVC 放在扩容或初始即可（若资源紧张，待 2 节点 Ready 后执行）。

## 8. 证据、台账与文档交付

### 8.1 证据目录（均在 `docs/test-reports/evidence/`，脱敏）

- `live-test-results.json`：用例 ID、状态、开始/结束时间、操作摘要、关键数字、证据文件引用。
- `resource-inventory.json`：最终保留资源 ID/名称/规格/状态/关系/费用估算；删除验证资源单独标注。
- `api-readback-matrix.json`：每个资源的面板列表/详情 vs 官方 API 字段对账。
- `baseline-tests.txt`、`browser-checks.json`、`console-errors.json`、`ticket-audit.json`、`git-integrity.txt`。
- `screenshots/`：关键 UI 截图（登录/凭据/防火墙/主机创建/任务/LB/LKE/Explorer/Service/PVC 等，经过检查无敏感信息）。
- 原始 HTTP/TLS/SSH 输出经过截断/脱敏后保存；原始日志/私钥/Token 永不放仓库，仅留在 TEMP 并在报告说明位置。
- 不在仓库保存任何完整 Token、私钥、密码、证书私钥或带凭据的 URL。

### 8.2 资源台账

执行时实时维护；计划模板如下（结果填入报告）；每个创建动作后立刻记录 ID、名称、区域、状态、关联关系、创建时间与操作人。删除验证主机记录创建/删除双向证据。最终以官方 API 再做一次完整清点，确保与记录一致，且未误删保留资源。

### 8.3 测试报告结构

1. 摘要（结论、P0 通过率、关键缺陷/缺口、费用与资源）。
2. 环境与基线（代码版本、Token 权限、区域/规格、自动化基线）。
3. 测试执行结果矩阵（计划用例 ID → 结果/证据）。
4. 缺陷与缺口（按严重级别；每项：现象、复现、期望、实际、上游/面板证据、影响、根因定位到文件/接口、建议修复方向、回归用例）。
5. 真实环境能力验证结果（SSH 注入、反向代理、TLS、Service→NB、PVC→Volume、生命周期）。
6. 查询/回读/缓存对账结果。
7. 资源保留清单与费用估算（含删除验证主机说明）。
8. 证据索引、限制与未覆盖项、工单/源码合规审计。
9. 后续修改建议优先级与回归建议（详细文档另见修改建议）。

### 8.4 “后续如何修改”文档（不直接改代码）

独立文档 `docs/test-reports/2026-12-26-linode-lumen-modification-guide.md`，要求：

- 按 P0（阻断真实使用）/P1（重要能力缺失/数据不正确）/P2（体验与稳健性）排序。
- 每项给出：涉及文件/函数/路由/请求字段（只给方案，不改源码）、与 Linode API v4.215.0 的差异、最小修改建议、兼容/回滚考虑、应补的自动化测试（mock + 真实环境回归）和验收命令。
- 重点覆盖：
  1. NodeBalancer 创建适配（`vpcs` 路由、内联/分步 nodes、`subnet_id`、config 必填字段、回滚检测）。
  2. VPC 创建/管理能力缺失（如属于本次需求：需要新增 UI 工作台 + 面板 BFF + 真实 API 调用 + 权限/校验）。
  3. Kubernetes Explorer 的 PVC 创建 UI 缺口、Secret 写入/TLS annotations 的 UI 缺口、CCM TLS 使用路径。
  4. 所有实测失败（若存在）的精确根因与最小改动。
  5. 当前 API 已变更路径的防回归（文档/实现保持新路径，测试断言防旧路径回归）。
- 文档必须明确“本次未改代码”；与 git 基线复核记录对应。

## 9. 风险与应对

| 风险 | 可能性/影响 | 预防/应对 |
|---|---|---|
| 真实 API 契约已演进（NodeBalancer config/nodes、VPC 路由等）导致创建失败 | 高 / 高 | 先小步 preflight；失败保留完整响应；检查官方是否产生残留；按计划区分项目缺陷与夹具补位，不重复创建 |
| LKE 创建/节点 Ready 慢或容量不足 | 中 / 高 | 区域选 `sg-sin-2`，标准集群 2×4GB 节点，不启 HA；最长 45 分钟轮询；若容量失败记录并换同类可用规格前评估费用 |
| Service LB 或 PVC 未自动创建资源 | 中 / 高 | 验证 StorageClass/CCM 工作负载、Events、Pod 状态；等待并抓取官方资源；作为核心验证结论，不手工伪造通过 |
| 凭证/私钥泄露到仓库或报告 | 低 / 高 | 运行期目录置于 TEMP；输出前脱敏；报告/证据不含 Token/私钥；最终扫描仓库关键词与 git status |
| 按“删除主机”验证误删保留资源 | 低 / 高 | 只对专用 `lumen-e2e-1226-del` 操作，操作前核对 ID/label；删除后确认主主机仍在；不删除任何其他资源 |
| 公网 SSH 暴露 | 低 / 高 | 防火墙入站 SSH 仅 `<tester-ip>/32`；模板禁用密码；私钥仅 TEMP；检查实际端口与规则；不开放 22 到 0.0.0.0/0 |
| 费用超出预期 | 低 / 中 | 固定规格与数量上限；关闭备份/HA/Premium；不重复创建；报告中列月费与新增数量 |
| 工单误触 | 低 / 高 | 不调用工单写接口；UI 不进入工单创建/回复；审计请求与事件 |
| 浏览器自动化不稳定 | 中 / 中 | 使用显式等待、API 状态确认、无头 Chrome 1600×1000；关键流程可降级为 API 验证并记录 UI 缺陷，不把 UI 失败当后端通过 |

## 10. 测试完成定义（DoD）

- [ ] 本计划 P0 用例全部有 `PASS/FAIL/BLOCKED` 结果与证据，P1 尽量执行。
- [ ] 主环境资源保留且官方清点；删除验证主机删除成功且仅此一台被删除。
- [ ] 真实反向代理经 NodeBalancer 的 HTTP 与 HTTPS 转发结果可复现。
- [ ] Service 自动 NodeBalancer、PVC 自动 Volume、平台证书自动注入、SSH 自动注入四个关键闭环均有真实环境证据或明确 FAIL 证据。
- [ ] 主机开机/关机/重启/删除、LKE 扩容与 K8s 管理操作均有前后状态回读。
- [ ] 查询/缓存/事件/概览回读与官方一致；工单写操作为 0。
- [ ] 未修改源码；`git diff` 哈希与基线一致；仓库无敏感材料。
- [ ] 测试报告、后续修改建议、证据索引与资源台账完成并可由用户直接阅读。

---

**附：执行时实际资源 ID、时间线与最终结果不在本计划中预填，统一记录在 `docs/test-reports/2026-12-26-linode-lumen-real-e2e-test-report.md`，避免把预期当成结果。**
