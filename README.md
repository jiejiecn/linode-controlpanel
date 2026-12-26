# Linode Console · LUMEN

一个可独立运行的 **多账号 Linode 云控制面板**：统一管理云主机、负载均衡、块存储、Kubernetes、VPC、防火墙、Reserved IP、DNS 域名与解析记录、镜像与账单，接入 Linode 官方 **支持工单** 能力，并支持可实际使用的 **开机模板 + 快速创建主机 + 后台批量开机**、**SSH 公钥 / HTTPS 证书凭据中心**、**使用平台证书创建负载均衡**、**置放群组创建与编辑**、**防火墙创建与编辑**、**LKE 集群生命周期与 Kubernetes Cluster Explorer**，以及可配置开关的 **TOTP 两步验证（2FA）**。

![开机模板 + 快速创建：LUMEN 实机界面](docs/screenshots/10-boot-quick-create.png)

> 界面保持 LUMEN 视觉语言：雾白玻璃、墨绿文字、单一信号橙、Instrument Sans / Noto Sans SC / Geist Mono 字体，以及统一的圆角玻璃卡、表单、抽屉、弹窗与通知。无构建步骤，Vue 3 已内置于 `web/vendor`。

## 核心功能

### 1. 开机模板 + 一次确认的快速创建（真实功能）

**开机模板**是一份“怎么开机”的配方：OS 镜像、SSH 密钥 / root 密码策略、公网与 VPC 私网方案、防火墙、cloud-init 初始化脚本和默认标签。硬件规格、数量、区域在每次创建时决定，因此一套模板可以反复创建不同类型的批量主机。

| 能力 | 实现 |
|---|---|
| 模板库 | 每个已添加账号首次载入时自动生成 **4 套预制模板**：Web 生产、Docker 主机、内网服务、CI Runner；支持新建、编辑、复制、删除自定义模板，修改会递增版本 |
| 模板编辑 | OS、Linode 账号 SSH 密钥与平台 SSH 公钥多选、禁用密码登录 / 自动生成 root 密码、公网 + 私网 / 仅私网 / 仅公网、VPC 与子网、防火墙、cloud-init 脚本、默认标签；右侧实时预览，并检查账号资源引用 |
| 快速创建 | 左侧 `01 选择模板 → 02 选择配置 → 03 选择区域`；右侧确认模板、账号、配置、区域、访问 / 网络 / 防火墙、命名、主机预览与估算费用；「访问」行可打开 SSH 密钥选择抽屉，在本次创建中临时更换模板密钥或选择平台公钥 |
| 开机数量 | 位于右侧确认清单内的独立一行，用 `−` / `＋` 调整，**最小 1 台、最大 10 台、默认 5 台**；到边界时对应按钮禁用；数量同步到名称预览、主机列表、费用与主按钮 |
| 配置 | 基础型 / 通用型 / 性能型映射真实 Linode 实例类型；「自定义」可从小型到大型的 Linode 实例类型列表中选择并实时报价 |
| 区域与网络 | 预选东京、新加坡、法兰克福、纽瓦克等常用区域；私有网络按账号内**同名 VPC / 同名子网**解析到所选区域的具体资源 ID，不能解析时 preflight 会阻止创建 |
| 命名规则 | 默认 `<模板短名>-<区域码>-{n:02}`；可编辑 `{n}` / `{n:02}` 等计数令牌，并实时预览主机名；重名或主机名不合法会被服务端校验阻止 |
| Preflight 预检 | 提交前校验账号、配置、区域、VPC / 子网、SSH 密钥、防火墙、权限、命名规则、主机重名；只有通过才允许点击「创建并开机 N 台」 |
| 后台 `BootJob` | 一次确认后由服务端异步创建：**创建实例 → 注入访问凭据 → 分配 IP 与防火墙 → 自动开机 → 就绪**；默认并发 3 台，页面关闭 / 刷新后任务仍继续，服务重启会恢复未完成的任务 |
| 失败与幂等 | 同一 `idempotencyKey` 重复提交不会重复创建；失败主机不会被自动删除；可单台重试或一键重试本批失败主机 |
| 凭据 | 禁用密码策略时每台仍生成一次性随机 root 密码但立即丢弃（仅保留选中的 SSH 公钥）；自动生成策略使用本机 `AES-256-GCM` 密钥加密保存 root 密码，任务完成后仅显示一次，查看后密文即从任务中清除。平台公钥与账号同步密钥都写入实际实例的 `authorized_keys` |
| 实际开机 | 真正调用 Linode API：`POST /linode/instances`（`authorized_keys`、`metadata.user_data`、`interfaces`、`booted:false` 等）、`POST /linode/instances/{id}/boot`、`POST /networking/firewalls/{id}/devices`；不是静态占位页 |

#### 开机模板库与模板编辑

![开机模板库：模板卡、属主账号、配方五要素与本月统计](docs/screenshots/08-boot-template-library.png)

![编辑开机模板：左侧分段配方、右侧实时预览与可用性检查](docs/screenshots/09-boot-template-editor.png)

#### 快速创建 → 自动开机 → 完成

![快速创建主机：左侧选模板 / 配置 / 区域，右侧确认清单与 1–10 台步进数量](docs/screenshots/10-boot-quick-create.png)

![开机队列：真实任务进度，每台五阶段状态、实时 IP 与后台运行提示](docs/screenshots/11-boot-provisioning.png)

![开机完成：5/5 就绪、公网 / 私网 IP 与下一步动作](docs/screenshots/12-boot-completed.png)

**首个实现版本的范围取舍**：界面提供 4 个经过验证的 Linux OS 镜像（Debian 12、Ubuntu 24.04 LTS、Rocky Linux 9、Ubuntu 22.04 LTS）；cloud-init 使用内置脚本目录（nginx-ready、Docker Engine、Internal base、GitLab Runner），尚未提供自由脚本编辑与模板导入导出；库存 / 账户配额不展示虚构数字，最终配额由 Linode API 在创建时校验；任务进度通过页面轮询刷新，尚无 SSE 推送；失败实例的清理按钮与外部凭据保险箱不在本版。完整的界面基线见 [开机模板与快速创建主机 · 设计方案](docs/boot-template-quick-create-design.md) 与 [静态设计稿](mockups/boot-templates/)（设计稿为审批时的静态源稿，功能已由主程序实现）。

#### 权限要求

自动开机除了原有面板登录外，还需要每个使用模板的账号 Token 具备：

- `linodes:read_write`：创建实例、查询状态、自动开机；
- `firewall:read_write`：自动绑定防火墙；
- 读取 `account:read_only`（或更高）以列出 SSH 公钥与账号资源；读取 VPC / 防火墙也需要相应 scope。

快速创建预检和所有写入路由都会在服务端校验权限；如果 Token 是只读或缺少 scope，preflight 会显示具体错误而不会创建主机。Token 明文只保存在服务器本机数据文件，界面只返回末四位，开机模板只存 SSH 密钥 ID，不保存私钥或完整公钥响应。

### 2. 开机模板 · 实现与接口

- 核心实现位于 [server/boot.js](server/boot.js)：模板规范化与引用校验、预制模板生成、区域 VPC / 子网解析、命名展开、预检、后台任务队列、Linode API 调用、密码加密与一次性查看。
- 页面位于 [web/views/boot.js](web/views/boot.js)，开机专用样式位于 [web/boot.css](web/boot.css)；它们使用真实接口而非静态稿数据。
- 数据持久化：`DATA_FILE` 所在目录下的 `boot-templates.json`、`boot-jobs.json` 与自动生成的 `boot-secrets.key`。这些文件属于运行数据，默认位于被忽略的 `server/data/`，不要提交到仓库。
- 页面路由：顶栏「云主机 ▾ → 开机模板」或右上角「快速开机」，可用 `?tab=boot`、`?tab=boot&boot=create&template=<id>`、`?tab=boot&boot=job&job=<jobId>` 等深链接打开；任务详情刷新后可恢复查看。
- 服务端路由：
  - `GET /api/boot-templates`、`POST /api/boot-templates`
  - `GET /api/boot-templates/:id`、`PUT /api/boot-templates/:id`、`DELETE /api/boot-templates/:id`、`POST /api/boot-templates/:id/clone`
  - `POST /api/boot-templates/:id/preflight`
  - `GET /api/boot-options?accountId=<id>`（供编辑 / 创建页读取账号资源）
  - `POST /api/boot-jobs`、`GET /api/boot-jobs/:id`
  - `POST /api/boot-jobs/:id/hosts/:index/retry`、`POST /api/boot-jobs/:id/hosts/:index/password`
- 所有 `/api/boot-*` 路由沿用面板的 Cookie 登录、同源检查与账号级 Token；创建任务使用 `idempotencyKey`。
- 预制模板的账号资源引用来自当前账号实际存在的 SSH 密钥、防火墙、VPC 与子网（按标签优先匹配）；缺少资源时会保存模板并在预检里明确提示，不会静默伪造资源。Mock 环境的生产账号在东京 / 新加坡 / 法兰克福 / 纽瓦克都有同名 `prod-vpc` 与同名子网，用于演示跨区域解析。

### 3. 凭据中心 + 使用平台证书创建负载均衡（真实功能）

顶栏新增一级入口「凭据」，页面分为 **SSH 密钥** 与 **HTTPS 证书** 两个页签；数据保存在服务端本机数据目录，不依赖 Linode 账号的额外 scope 写入。

#### SSH 公钥

- **上传 / 解析**：支持上传 `.pub` 文件或粘贴一行 OpenSSH 公钥；页面即时显示算法、位宽、注释与 SHA-256 指纹。服务端用独立的 OpenSSH 解析器重新校验，拒绝私钥、PEM 公钥、畸形 Base64、过短 RSA 密钥与重复指纹（同一把公钥只能存在一次）。当面板通过非 HTTPS 局域网 IP 打开、浏览器没有 `crypto.subtle` 时，预览自动改用服务端解析接口。
- **管理**：可编辑显示名称、用途备注与适用账号，可停用 / 重新启用 / 删除；按名称、备注、指纹与适用账号搜索 / 筛选；支持勾选后批量停用、启用、删除。
- **在创建主机时使用**：开机模板新增 `credentialKeyIds`，模板编辑器的「平台 SSH 公钥」与原来的 Linode 账号同步密钥可以同时选择。快速创建主机的「访问」行新增「更改」，打开右侧密钥选择抽屉：平台密钥与 Linode 账号密钥分组展示，可按名称 / 备注 / 指纹搜索，可多选，也可就地打开上传弹窗；选中的密钥仅作用于本次开机任务（`POST /boot-jobs` 的 `sshKeyIds` / `credentialKeyIds` 覆盖），不会写回模板。实际创建实例时，平台公钥以完整 OpenSSH 公钥写入 `authorized_keys`；`passwordPolicy=disabled` 时至少要求一把可用密钥。
- **引用守卫**：公钥的引用包括开机模板、已创建 / 正在创建的主机（`BootJob` 的 `credentialKeyIds`）以及进行中的任务。仍被引用时删除返回 `409` 并说明引用位置；停用始终允许，但停用后 preflight 会阻止把它用于新建。

#### HTTPS 证书

- **上传 / 验证**：支持上传或粘贴完整证书链（服务器证书在最前，其后是中间证书；可包含受信任根证书）和 PEM 私钥，可填写仅用于当次解密的私钥密码。服务端使用 `node:crypto` 的 X.509 解析与 TLS 上下文完成：证书链顺序与签名、叶子证书公钥与私钥 SPKI 精确匹配、证书链锚定到系统信任根（或 `CREDENTIAL_TRUSTED_ROOTS_FILE` 补充的根）、当前有效期、DNS SAN 解析；自动提取主域名 / SAN / 签发机构 / 序列号 / 算法 / 指纹 / 有效期。RSA 与 ECDSA 证书均支持。
- **私钥保护**：明文私钥只在内存中存在，用于校验和生成规范的 PKCS#8 PEM；随后用 `AES-256-GCM` 加密后写入 `credentials.json`。密钥文件 `credential-secrets.key` 单独生成（32 字节 Base64，`0600`）。任何接口响应、列表、详情、预览与前端状态都不包含私钥、密文或密码；私钥不提供下载 / 导出。
- **状态与轮换**：有效、即将到期（剩余不足 30 天）、已过期、已停用四类状态由服务端时间计算。替换证书会生成新版本（保留最近 3 个旧版本的加密材料），但**不会自动修改已运行的负载均衡**；证书详情抽屉会在引用行标记「待更新」，点击「更新监听」才会把当前版本显式应用到该 LB 的 HTTPS 443 配置，随后引用恢复「运行中」。被引用的证书不能删除；停用只影响新建，不改变存量监听。
- **到期策略**：临近到期仍可保存并用于新建但会带出橙色提醒；已过期、已停用、不适用于当前账号或私钥无法解密的证书会被 preflight 阻止用于新建。平台不会自动续期或删除到期证书。

#### 创建负载均衡

- 负载均衡列表右上角新增「创建负载均衡」，打开与效果图一致的创建视图：基础信息（名称、账号、区域、普通 / 高级）、后端节点选择（同账号同地域且带私网 IPv4 的实例）、HTTPS 443 监听（HTTPS 后端端口与健康检查路径）、以及「HTTPS 终止」区块从凭据中心挑选可用证书或就地打开上传弹窗。
- 右侧确认栏实时展示 HTTPS 流量路径、证书指纹信息、检查项、估算费用与实际 preflight 错误；每次修改都会去掉旧幂等键并重新预检。创建使用 `POST /api/nodebalancers`，服务端按顺序创建 NodeBalancer → HTTPS 配置 → HTTPS 节点 → 可选 HTTP 配置与节点，任一步失败会尽力回滚新 NodeBalancer 并明确报告；支持 `idempotencyKey` 防止重复创建。
- 平台通过 `lb-records.json` 记录由本平台创建的 LB 与证书的归属（`certificateId`、`certificateVersion`、监听和节点），用来计算证书引用计数、版本差异以及执行「更新监听」。外部在 Linode 控制台手动创建的 LB 不会被这个本地记录误认为已由平台管理。
- **与 Linode API 实际能力对齐的两处调整**（设计稿中的前瞻画法在实现时已按真实能力收紧，页面上也如实说明）：
  - Linode NodeBalancer 的每个 HTTPS 配置只支持一张证书、**不支持 SNI 多证书**，因此「SNI 附加证书 + 添加」改为只读说明，多域名请使用一张 SAN 证书；
  - NodeBalancer 没有内置 HTTP→HTTPS 重定向字段，因此 HTTP 80 监听只做转发，301 跳转需由后端应用配置；页面不把它标成自动重定向。
- 相关 API：`GET /api/credentials`、`POST /api/credentials/ssh-keys/preview`、`POST/GET/PUT/DELETE /api/credentials/ssh-keys[...]`、`PATCH /api/credentials/ssh-keys/:id/status`；`POST /api/credentials/certificates/preview`、`POST/GET/PUT/DELETE /api/credentials/certificates[...]`、`PATCH /api/credentials/certificates/:id/status`、`POST /api/credentials/certificates/:id/replace`；`GET /api/nodebalancer-options?accountId=`、`POST /api/nodebalancers/preflight`、`POST /api/nodebalancers`、`POST /api/accounts/:accountId/nodebalancers/:id/certificate`。写路由沿用 Cookie 登录、同源 Origin 检查与服务端参数校验。
- 数据文件（位于 `DATA_FILE` 同目录，默认在已被忽略的 `server/data/`）：`credentials.json`、`credential-secrets.key`、`lb-records.json`。不要把这三个文件提交到仓库；替换或丢失 `credential-secrets.key` 后已保存的私钥将无法解密，需要重新上传证书。
- 设计与本次实现的范围说明见 [凭据中心设计稿说明](mockups/credentials/README.md)。

![凭据中心 · SSH 公钥列表（实机）](docs/screenshots/13-credentials-ssh-keys.png)

![凭据中心 · HTTPS 证书列表（实机）](docs/screenshots/14-credentials-certificates.png)

![上传 HTTPS 证书：验证通过后显示解析结果（实机）](docs/screenshots/15-credential-upload-certificate.png)

![创建负载均衡：选择平台证书与后端节点（实机）](docs/screenshots/16-create-loadbalancer.png)

### 4. 支持工单 · Customer Support

- 跨账号合并 **Linode 官方 Support Tickets**，支持按状态（全部 / 待处理 / 处理中 / 已关闭）、账号、关键词搜索过滤。
- 会话面板按原文、支持团队、我方回复区分消息；支持回复、创建工单（优先级映射到 Linode API 数值）、已关闭只读、无权限时禁用入口并说明原因。
- 概览页有 Ticket 状态条（待处理 / 处理中 / 已关闭 + 最近工单），点击即跳转到预筛选列表或具体工单。
- 相关代码：`server/tickets.js`、`web/tickets.js`、`web/views/tickets.js`、`web/views/overview.js`；工单列表与详情代理使用 `account` scope，读取只读、创建 / 回复需要 `read_write`。

![支持工单列表与筛选](docs/screenshots/03-support-tickets.png)

![创建支持工单](docs/screenshots/04-new-ticket-modal.png)

### 5. 置放群组 · 创建与编辑（真实功能）

置放群组由只读展示补齐为可创建、可编辑：列表标题下的「创建置放群组」沿用 NodeBalancer 的创建按钮落点，行尾新增编辑铅笔，详情页右上新增「编辑置放群组」；只读 Token 对应的入口会禁用并说明原因。

- **创建**：全页工作台沿用已审批效果图（[效果图目录](mockups/placement-groups/README.md)）——01 基本信息（名称、账号、地域；类型只提供当前可用的反亲和 `anti_affinity:local`）、严格 / 宽松策略卡（上限取所选地域的 `placement_group_limits`，缺省回退为 5 / 250 台）、02 可选初始成员（同账号、同地域、尚未入组的主机；已属于其它群组的主机置灰并标出来源，支持搜索和筛选）。右侧「本次创建」实时回显成员分布预览、校验项、自动流程与 CTA。
- **编辑**：只开放名称与成员。账号、地域、类型、策略是带锁的只读面板；当前成员可移出 / 撤销，可加入候选可勾选，右侧「本次变更」列出改名、移出、加入的 diff 与保存后的分布预览。离开未保存的编辑会二次确认。
- **多步操作如实反馈**：创建带成员是 `POST /placement/groups` → `POST /placement/groups/:id/assign`；编辑依次按需执行 `PUT /placement/groups/:id`（只改名称）→ `unassign` → `assign`。服务端逐项返回 `steps`、`partial` 与实际群组，前端重新拉取列表并展示真实结果；例如严格策略拒绝加入时，群组仍会创建或名称 / 移出仍可能生效，Toast 会明确写明「已保存部分变更」并提供「查看群组」，不会显示虚假成功。
- **真实边界**：Linode API 只允许改 `label`，成员通过独立的 assign / unassign 接口增删，策略、地域、类型创建后不可更改；一台主机只能属于一个置放群组。服务端校验名称规则、重复名称、区域配额、账号写权限（`linodes:read_write`）与全部成员资格；未授权 / 只读 Token 返回 403。
- **实现位置**：服务端 [server/placementgroups.js](server/placementgroups.js)（校验、options、create / update 编排），路由 `GET /api/placement-group-options?accountId=&groupId=`、`POST /api/placement-groups`、`PUT /api/placement-groups/:accountId/:id` 位于 [server/index.js](server/index.js)；前端 [web/views/placementgroup-editor.js](web/views/placementgroup-editor.js)、[web/views/placementgroups.js](web/views/placementgroups.js)、[web/placementgroup.js](web/placementgroup.js) 与 [web/placementgroups.css](web/placementgroups.css)。

![置放群组列表：创建按钮、行尾编辑与详情入口（实机）](docs/screenshots/19-placement-groups-list.png)

![创建置放群组：策略卡、初始成员与右侧摘要（实机）](docs/screenshots/20-create-placement-group.png)

![编辑置放群组：改名、移出 / 加入成员与变更摘要（实机）](docs/screenshots/21-edit-placement-group.png)

### 6. 防火墙 · 创建与编辑（真实功能）

防火墙由只读展示补齐为可创建、可编辑：列表页头新增「新建防火墙」，每行尾部新增编辑铅笔，详情页页头新增「编辑防火墙」。只读 Token 对应入口禁用并说明原因；所属账号在编辑时锁定，关联设备只读展示，本轮不提供绑定 / 解绑或删除。

- **新建 / 编辑工作台**：左侧「01 基本信息 → 02 规则与默认策略」，右侧「本次创建 / 本次变更」摘要。创建时可选择可写账号、填写名称与标签，并逐条配置入站 / 出站规则；默认策略（`DROP` / `ACCEPT`）单独可改。规则编辑器支持 TCP / UDP / ICMP / ALL / IPENCAP / 其他 IANA 协议号、端口格式与范围校验、IPv4 / IPv6 CIDR chip 输入（裸 IP 自动补全为 `/32` 或 `/128`）、允许 / 拒绝、规则名称与说明、实时自然语言预览。入站 + 出站共享 **25 条**上限；每条规则最多 **255 个地址**、**15 个端口或范围片段**。
- **编辑真实差异**：名称、标签、启停状态、默认策略与规则都可以修改；右侧只列实际变化、预计规则版本与保存后的条数。只改名称 / 标签时只调用 `PUT /networking/firewalls/{id}`，不会平白递增规则版本；规则变化才调用 `PUT /networking/firewalls/{id}/rules` 并**整组替换**（保留顺序、入站与出站两组）。规则表支持行尾编辑 / 删除、删除后撤销、鼠标拖拽与聚焦手柄后 `↑` / `↓` 键盘排序。
- **风险守卫**：只有保存后相较当前新增或扩大的入站公网暴露才弹二次确认——公网 SSH / RDP、ALL 或缺少端口限制的公网允许规则、无 DROP 兜底的默认允许；默认按钮是「返回修改」，并展示触发规则、暴露地址、生效范围与更安全的替代做法。已有风险在摘要中如实显示，不因改名或无加重编辑反复弹窗。创建时同样走守卫。
- **部分失败如实反馈**：更新基本信息与更新规则是两个写接口；服务端按需调用并返回逐步 `steps`、`partial` 与重新读取的真实防火墙。若基本信息已保存而规则写入失败，页面保留规则草稿、顶部显示橙色横幅与「重试规则更新」；再次提交只发送失败的规则更新。存在进行中的在线迁移等 API 原因会原样展示。
- **保留原样**：既有 Rule Set 引用（`{ruleset:id}`）与 Prefix List 引用以只读项 / 只读 chip 展示，整组替换时原样回传；规则数字协议号、无标签 / 说明 / 端口的既有规则可编辑而不丢语义。旧规则的原值会用于「已修改」标记与 diff。
- **权限与 Mock**：所有写入需要 `firewall:read_write`；`/api/firewall-options`、`POST /api/firewalls`、`PUT /api/firewalls/:accountId/:id` 位于 [server/index.js](server/index.js)，服务端编排位于 [server/firewalls.js](server/firewalls.js)。Mock API 补齐了防火墙创建、元数据更新、整组规则更新与 `MOCK_FW_REJECT_RULES_LABELS` 一次性失败钩子；浏览器与 HTTP 测试覆盖创建、编辑、权限、校验、风险确认、撤销 / 排序 / 离开确认与部分失败重试。

![防火墙列表：页头新建与行尾编辑（实机）](docs/screenshots/40-firewalls-list.png)

![新建防火墙：规则草稿与本次创建摘要（实机）](docs/screenshots/41-create-firewall.png)

![规则编辑器：协议、端口、来源地址与实时预览（实机）](docs/screenshots/42-firewall-rule-editor.png)

![编辑防火墙：差异清单与预计规则版本（实机）](docs/screenshots/43-edit-firewall.png)

![公网风险二次确认：默认返回修改（实机）](docs/screenshots/44-firewall-risk-confirmation.png)

![部分失败：基本信息已保存、保留规则草稿并可重试（实机）](docs/screenshots/45-firewall-partial-retry.png)

### 7. LUMEN 主面板

- 固定玻璃顶栏：**8 个一级入口** —— 概览、云主机 ▾、Kubernetes、网络 ▾、块存储、凭据、费用 ▾、日志 ▾。云主机采用拆分菜单：点击文字直接进入实例列表，点击右侧箭头展开「开机模板 / 镜像 / 置放群组」，进入任一副页时父级保持高亮；网络包含负载均衡 / VPC / 防火墙 / Reserved IP / 域名；费用包含历史账单 / 流量使用；日志（由原「运维」更名）包含操作日志 / 维护日志。支持工单从主导航移到右侧工具栏的「工单」按钮，并以橙色角标显示待处理数量。
- 统一 LUMEN 视觉的 KPI、玻璃卡、详情抽屉、账号与 Token 弹窗、确认气泡、Toast 通知与加载状态；登录页和登录前的公共静态资源白名单也已更新。
- 多账号 Token、账号级错误隔离、资源搜索与筛选、手动刷新、跨资源跳转入口均保留。

#### 菜单重新整理（实际落地）

- 一级入口由 12 个（8 个平铺页面 + 4 个下拉分组，其中「支持」只有一项）整理为 **8 个**；同模块页面收进二级菜单，高频入口保留直达。
- 面包屑随新归属更新：云主机 / 开机模板 / 镜像 / 置放群组 / Kubernetes → `计算`，块存储 → `存储`，负载均衡 / VPC / 防火墙 → `网络`，操作日志 / 维护日志 → `日志`，凭据 → `安全`（凭据页面使用自己的页头）。原有 16 个 `tab` 名称、页面组件和深链接完全不变。
- 键盘与交互：右侧箭头按钮可展开云主机二级菜单，`Escape` 关闭菜单，点击菜单外区域关闭菜单；其他分组点击菜单标题开合。支持键盘聚焦（原生按钮）并带有 `aria-expanded` / `aria-haspopup` / `role=menu` 标注。
- 设计对比稿与落地说明见 [navigation-refresh 效果图](mockups/navigation-refresh/README.md)；对应实现位于 `web/app.js`（导航配置、拆分菜单、工单按钮、面包屑）与 `web/lumen.css`（菜单与角标样式）。
- 浏览器实测 33 项全部通过（含 16 个页面逐一通过新菜单访问、面包屑、父级高亮、Escape / 外部点击 / 再次点击收起、云主机文字直达），无 console error / runtime exception；记录见 [menu-refresh-ui-results.json](docs/verification/menu-refresh-ui-results.json)。

![调整后的云主机拆分菜单（实机）](docs/screenshots/17-menu-refresh-compute.png)

![调整后的网络二级菜单与工单按钮（实机）](docs/screenshots/18-menu-refresh-network.png)

![概览：跨账号 KPI 与支持工单状态](docs/screenshots/02-overview-with-tickets.png)

![云主机列表](docs/screenshots/05-instances.png)

![账号与 Token 管理](docs/screenshots/07-accounts-tokens.png)

### 8. 两步验证（TOTP）· 可选配置，默认关闭

- **默认关闭**：`server/config.json` 中 `security.require2fa` 默认为 `false`；登录保持原来的「用户名 + 密码」流程，不出现 2FA。配置文件或该字段不存在时也按关闭处理。
- **开启方式**：把 `security.require2fa` 改为 `true` 后重启服务（可用 `PANEL_CONFIG_FILE` 指定其他配置文件）。首次登录时，密码校验通过后不会直接签发会话，而是进入向导：扫描二维码绑定登录令牌（TOTP，6 位 / 30 秒）→ 输入 App 动态码校验 → 保存 10 个一次性恢复码（支持下载 TXT / 复制全部）→ 完成并进入控制台。
- **已绑定后的登录**：密码验证通过后输入 6 位动态码，也可改用恢复码登录。动态码允许 ±1 步时钟偏差且只能使用一次；验证失败连续 5 次暂停 5 分钟；密码错误仍是连续 3 次锁定 10 分钟。
- **关闭开关**：登录恢复为密码单因素；已保存的 TOTP 密钥与恢复码保留不删除。重新开启时旧绑定继续生效，未绑定的账号重新进入绑定向导；开启开关会使此前按密码单独签发的旧会话失效。
- **数据保护**：TOTP 密钥使用 `auth.json` 随机 secret 派生的 AES-256-GCM 密钥加密保存；恢复码只保存 HMAC-SHA256 哈希，使用后即从可用列表中移除；`auth.json` 不保存明文密钥或恢复码。
- **范围说明**：本次实现的是唯一管理员账号的 2FA 认证与配置开关；设计稿中的多用户权限 / 创建普通用户 / 管理员重置他人凭据见 [access-control 设计稿](mockups/access-control/README.md)，未包含在本次代码中。
- 公开资源白名单新增 `login-2fa.css` 与 `vendor/qrcode.js`（MIT，qrcode-generator 1.4.4，本地离线生成绑定二维码）。
- 相关接口：`POST /api/auth/login`（开启时返回 `next: 'totp' | 'enroll'`）、`POST /api/auth/totp`、`POST /api/auth/recovery`、`POST /api/auth/enroll-start`、`POST /api/auth/enroll-verify`；`GET /api/auth/state` 增加 `twoFactorRequired`、`twoFactorEnrolled`、`pending` 等状态。

![首次绑定登录令牌：扫描二维码或手动输入密钥](docs/screenshots/22-2fa-enroll.png)

![保存 10 个一次性恢复码](docs/screenshots/23-2fa-recovery-codes.png)

![登录第二步：输入动态令牌](docs/screenshots/24-2fa-login.png)

### 9. LKE 集群生命周期 + Kubernetes Explorer（真实功能）

在 LKE 集群创建之后，继续在同一套 LUMEN 界面里管理集群本身以及集群内的 Kubernetes 资源。设计基线来自 [LKE 生命周期效果图](mockups/lke/README.md) 与 [LKE Explorer 效果图](mockups/lke-explorer/README.md)，实现落在 `server/lke.js`、`server/kube.js`、`web/views/lke.js`、`web/views/lke-create.js`、`web/views/lke-pool-editor.js`、`web/views/lke-confirm.js`、`web/views/lke-explorer.js`、`web/views/lke-deployment-create.js`、`web/views/lke-service-create.js`、`web/views/lke-yaml.js` 与作用域化样式 `web/lke-console.css`。

![LKE 集群列表：真实 API 数据与 LUMEN 视觉](docs/screenshots/25-lke-clusters.png)

![LKE 集群概览：拓扑、资源分布、节点池状态与 Explorer 入口](docs/screenshots/26-lke-cluster-overview.png)

#### LKE 生命周期

| 能力 | 已实现的行为 |
|---|---|
| 集群列表 | 聚合多账号 LKE 集群、KPI（集群 / 节点 / vCPU / 内存）、按账号 / 地域 / 版本分组、状态与版本筛选、搜索、刷新；入口按钮为 Dashboard、下载 kubeconfig、打开 Explorer |
| 创建向导 | 三步：基础与版本 → 控制平面与访问 → 节点池。选项来自当前账号的 `/lke/versions`、`/regions`、`/linode/types`、`/lke/types`；实时校验名称、地域、版本、池规格、自动伸缩范围、标签与污点；请求前调用 preflight 并展示估算月费用；默认关闭 HA 与 ACL，需用户主动开启 |
| 控制平面 | 概览显示控制平面拓扑、HA 副本、ACL 摘要、API Endpoint、节点池与节点；只允许升级到下一个可用次版本，拒绝降级 / 跳版；支持为已有标准集群开启 HA（有节点逐台替换与本地数据清空的强提醒），开启后拒绝关闭 |
| 节点池 | 新增（规格 / 数量 / 自动伸缩 / 标签 / 污点）、编辑数量与自动伸缩、标签与污点原地整组更新、删除、回收整个节点池、逐节点回收；数量受 1–100 约束；拒绝修改规格；拒绝删除最后一个节点池；旧节点版本检测为待回收并支持一键回收所有旧版本节点池 |
| 访问与安全 | 读取 / 保存 ACL 允许列表（IPv4 / IPv6 与 CIDR 校验、默认 DENY 警告、首次启用不可撤销确认、开关与规则变更确认）；查看 HA 状态、scope 与实际可用写操作；kubeconfig 下载、重新生成、Dashboard；删除集群前展示影响确认 |
| 真实调用 | 所有写操作通过账号 Token 调用 Linode API v4，并由服务端按 scope 检查；`lke:read_only` 账号的写按钮禁用，服务端同样拒绝写入 |

![LKE 节点池：版本、Ready、自动伸缩、标签 / 污点与回收操作](docs/screenshots/27-lke-node-pools.png)

![LKE 访问与安全：ACL 规则、HA、凭据与权限说明](docs/screenshots/28-lke-access-security.png)

创建向导与节点池弹窗（同一组件也用于已有集群编辑节点池）：

![创建向导：基础信息与版本，右侧实时费用摘要](docs/screenshots/29-lke-create-basics.png)

![节点池弹窗：规格来自 Linode types，可配置自动伸缩、标签与污点](docs/screenshots/30-lke-pool-editor.png)

![创建向导：节点池清单、估算费用与创建](docs/screenshots/31-lke-create-node-pools.png)

#### Kubernetes Cluster Explorer

集群详情提供「LKE Explorer」入口；保留 LUMEN 顶栏，上下文条固定在 Explorer 顶部（集群、版本、地域、HA / ACL、命名空间选择器、API 连接状态、刷新、Dashboard），左侧是 Rancher 风格的分组资源菜单。

| 资源域 | 已实现的行为 |
|---|---|
| 概览 | Pods / Deployments / Nodes / PVC 统计来自 Kubernetes API；异常列表、Deployment 健康（`Available` 来自 `status.conditions`）、最近事件；支持按命名空间刷新 |
| Deployments | 列表（状态、副本、镜像、策略、创建时间）、状态筛选与搜索；行菜单：扩缩容、重启（restart annotation）、暂停 / 恢复发布（`spec.paused`）、查看 / 编辑 YAML、下载 YAML、删除；创建表单实时生成 YAML |
| Pods 与日志 | 列表与阶段 / 就绪 / 重启 / 节点 / Pod IP 查看；Pod 详情展示状态、容器、标签与条件；日志支持容器选择、末尾 200 / 1000 行、时间戳开关、上一个已终止容器、每 5 秒自动刷新与下载 `.log`；不提供 exec / terminal / port-forward |
| Services | 列表显示类型、Cluster IP、External IP（含 Pending）、端口映射、selector 与 Endpoint 估算；创建 Service 支持 ClusterIP（含 Headless）/ NodePort / LoadBalancer、选择器、端口、协议、会话亲和、NodePort、外部流量策略；LoadBalancer 明确提示 Linode CCM 创建 NodeBalancer 与费用；支持查看 / 编辑 YAML、下载与删除 |
| Storage | PVC 列表显示 Bound / Pending、容量、访问模式、StorageClass、绑定 PV；Pending / Retain 风险提示；PV / StorageClass 只读列表；PVC 支持 YAML 查看 / 编辑 / 删除 |
| Nodes | 列表显示 Ready / NotReady、角色、kubelet、内网 IP、CPU / 内存 requests 与 allocatable、Pod 数；explain requests 不是实时使用率；只读，不提供删除 Node；节点扩缩容、回收与升级入口回 LKE 节点池 |
| 其他菜单 | Namespaces、Events、StatefulSets、DaemonSets、Jobs、CronJobs、Ingresses、PersistentVolumes、StorageClasses、ConfigMaps、Secrets 已接入真实列表 / 搜索 / YAML 查看；Secrets 的值由 BFF 移除，只返回键名与类型 |

![Explorer 概览：服务端 kubeconfig 连接、资源统计、需要关注与事件](docs/screenshots/32-lke-explorer-overview.png)

![Deployments 列表与行操作菜单](docs/screenshots/33-lke-explorer-deployments.png)

![创建 Deployment：表单与同步 YAML](docs/screenshots/34-lke-explorer-create-deployment.png)

![Pod 详情与容器日志](docs/screenshots/35-lke-explorer-pod-logs.png)

![Services 列表](docs/screenshots/36-lke-explorer-services.png)

![创建 LoadBalancer Service](docs/screenshots/37-lke-explorer-create-service.png)

![Nodes requests 与 Ready 状态](docs/screenshots/38-lke-explorer-nodes.png)

![PersistentVolumeClaims](docs/screenshots/39-lke-explorer-pvc.png)

#### 服务端连接、权限与边界

- **只在服务端使用 kubeconfig。** Explorer BFF 用当前账号 Token 调用 `GET /lke/clusters/{id}/kubeconfig`，Base64 解码后在 Node 进程内存中缓存（按 `accountId + clusterId`，5 分钟 TTL）；API 返回 401 时废弃缓存并重取一次。Explorer 的响应从不包含 kubeconfig。既有的「下载 kubeconfig」是用户主动发起的 LKE 凭据导出功能，文件由浏览器下载，不等同于 Explorer 的资源接口。
- **连接前置条件。** Linode 的 kubeconfig 接口需要 `lke:read_write`；只有 `lke:read_only` 的账号能看集群列表但不能拉 kubeconfig，Explorer 会显示连接失败原因，写按钮与 API 都会拒绝。kubeconfig 默认是集群管理员凭据，所以资源操作仍由 Kubernetes RBAC 强制执行，并受面板同源 Cookie 与账号 scope 双重保护。
- **kubeconfig 解析支持** HTTPS API Endpoint、CA data / CA 文件、Bearer token、客户端 certificate / key 与 Basic auth；不支持依赖 `exec` 插件的 kubeconfig。**BFF 资源白名单**：只映射白名单资源，不把浏览器 URL 直接透传给任意的 Kubernetes API 路径；Deployment 只开放带校验的 scale / restart / pause / YAML PUT / delete，Service / PVC / Pod 等只开放实现中声明的动作。Secret 在 BFF 中删除 `data` / `stringData`，只保留 `dataKeys`。
- **不伪造状态。** 列表与概览只展示 API 返回的 `status.conditions` / `phase` / `status.loadBalancer.ingress` 等字段；Pending、空 Endpoints、没有 metrics-server 时不会编造成功或使用率。节点池版本从节点实例 image 的 `kube-v…` 标识推导，无法解析时不标记“待回收”（升级后的旧池状态仍以实际节点镜像为准）。
- **本版未纳入**：Deployment 基于历史 ReplicaSet 的回滚、Helm / Apps / CRD / Operator、Pod exec / attach / port-forward、RBAC 编辑、PV / StorageClass / Node 的写操作、Secret 的写入、告警 / 日志聚合与多集群联合搜索。kubeconfig 刷新、metrics-server 接入与 Watch 推送（当前列表刷新与日志自动刷新为轮询）可作为后续迭代。
- **Mock 环境**：`test/mock-api.js` 同时提供 `/kube/{clusterId}/api/...` 的假 Kubernetes API；kubeconfig 指向它，BFF 走与真实集群相同的 kubeconfig → API 调用链路。新增的 Node 池、ACL、升级与回收在 Mock 数据上生效，便于本地体验；真实账号仍以 Linode / Kubernetes API 返回为准。集群页面所有版本、IP、Pod、价格等演示数据均来自 Mock，不能当作生产数据。

#### 路由与数据入口

- LKE：`GET /api/lke-options?accountId=`、`POST /api/lke-clusters/preflight`、`POST /api/lke-clusters`；`GET/PUT/DELETE /api/accounts/:a/lke/:id`；`GET/PUT /api/accounts/:a/lke/:id/control_plane_acl`；`POST /api/accounts/:a/lke/:id/pools`；`PUT/DELETE /api/accounts/:a/lke/:id/pools/:pid`；`POST …/pools/:pid/recycle`、`POST …/nodes/:nid/recycle`、`POST …/kubeconfig/regenerate`。
- Explorer：`GET/POST /api/kube/:accountId/:clusterId/:kind`（namespace 存在时 scoped）；`GET/PUT/DELETE /api/kube/:accountId/:clusterId/:kind/:namespace/:name`；`POST …/deployments/:ns/:name/scale|restart|pause`；`GET …/pods/:ns/:name/logs?container=&tailLines=&timestamps=&previous=`。资源类型使用 `namespaces / nodes / events / deployments / statefulsets / daemonsets / pods / jobs / cronjobs / services / ingresses / pvc / pv / storageclasses / configmaps / secrets` 等白名单位。
- 代码目录：`server/lke.js` 负责 LKE 集群 / 池 / ACL 的校验与 Linode API 编排；`server/kube.js` 负责 kubeconfig 解析、受控 Kubernetes HTTP 客户端与 Secret 清洗；`web/lke-console.css` 由已审批的静态稿样式作用域化生成并适配主程序布局，只影响 `.lke-app` 内部。

#### 验证

- 自动化测试：`test/lke-helpers.test.js`（YAML 往返、kubeconfig 解析、ACL / 标签 / 污点校验、Secret 清洗）与 `test/lke.integration.test.js`（真实形状的 Mock Linode API + Mock Kubernetes API 上覆盖创建、preflight、升级、节点池、ACL、HA、回收、删除、Explorer BFF、资源 CRUD、RBAC 与 Secret 脱敏）已加入 `npm test` / `npm run test:integration`。
- 真实浏览器验证（Chrome 1600×1000，CDP 驱动真实 DOM 点击 / 输入，无 console error、无未捕获异常）：**39 / 39 通过**，包括 LKE 列表 / 详情 / 创建向导 / 节点池弹窗 / 新集群创建、Explorer 概览与统计、Deployments 菜单 / 扩缩容 / 重启 / 暂停恢复 / YAML 编辑保存 / 创建、Pods 日志、Services 与 LoadBalancer 创建、Nodes、PVC、Secrets 脱敏、StatefulSets / Events 通用列表以及命名空间切换。完整结果见 [lke-ui-results.json](docs/verification/lke-ui-results.json)；本轮实机截图见上面 25–39 号图。
  - 本轮未连接真实 Linode / LKE 账号：真实集群上的 API 行为仍取决于账号权限、集群版本、network / dashboard 可用性与 Linode API 当前返回。建议上线前在测试 LKE 集群确认 kubeconfig 格式（token / 客户端证书）与节点 image 的版本标识。

### 10. Reserved IP 与 DNS 域名 · 真实功能（按已审批设计落地）

Reserved IP 与域名（Linode DNS Manager）按 [设计稿说明](mockups/reserved-ip-domain/README.md) 落地为「网络」分组下的两个完整页面。设计稿的结构、配色与交互保留；**字体与控件密度改为使用 [web/typography.css](web/typography.css) 的全局排版 token**（12 / 13 / 14px 体系，`--fs-*` / `--lh-*`），不沿用效果图中 8–11px 的静态字号；`test/typography.test.js` 同时覆盖两张新样式表。

#### Reserved IP

- **列表**：跨账号聚合 `/networking/reserved/ips`，按账号 / 地域分组；4 个 KPI（数量、已绑定、待分配、预计月费估算）；按绑定状态与地域筛选、顶部全局搜索、30 秒自动刷新开关；行内显示地址 / 标签 / 区域 / 绑定对象 / 网关·掩码 / RDNS / 操作。只读账号显示「只读」且不出现分配入口。
- **保留新地址**：`POST /networking/reserved/ips` 只提交 `{region, tags?}`（API 没有名称 / 描述字段）；账号、不可变地域（`RegionPicker`）、标签、实时定价与 730h 月费估算；区域来自 `/api/reserved-ips/options`，价格来自 `/networking/reserved/ips/types`（实测 `hourly: 0.0068`、`monthly: null`，页面标为估算、以账单为准）。
- **转换现有公网 IPv4**：懒加载 `/api/reserved-ips/convertible`（从 `/networking/ips` 过滤 `type=ipv4 && public=true && reserved!==true`）；该响应没有 tags，因此转换表单不设标签；转换后地址与绑定关系不变、开始按 Reserved IP 计费，成功进入新地址详情。
- **详情**：绑定拓扑（Linode / NodeBalancer / NAT Gateway / 未绑定）、RDNS 独立保存、标签整组替换（`PUT /networking/reserved/ips/{address}` 保留旧标签后提交全量）、地址属性、计费、生命周期与释放区。RDNS 仅 Linode 绑定可编辑（`PUT /networking/ips/{address}`），清空并保存提交 `rdns: null` 恢复默认；未绑定 / NodeBalancer / NAT Gateway 只读并解释原因。
- **分配 / 改绑**：只列出「同账号、同区域、非当前绑定」的 Linode；展示目标当前公网 IPv4，调用 `POST /networking/ips/assign` `{region, assignments:[{address, linode_id}]}`，同时需要 `ips:read_write` + `linodes:read_write`。目标 Linode 当前可以没有公网 IPv4；操作结束后所有涉及的 Linode 都必须至少保留 1 个公网 IPv4，API 拒绝时原样展示原因。NodeBalancer 的 Reserved IP 只在创建时选择；NAT Gateway 在其自身流程中管理地址，本模块不提供改绑。
- **释放**：没有「解绑但继续保留」的 API，因此只提供改绑 / 释放；`DangerDialog` 要求输入完整 IP 才能启用危险按钮。已绑定 Linode / NodeBalancer 释放后转为临时 IP 仍附着资源（删除资源时回收）；未绑定立即回池；NAT Gateway 绑定地址先要求在其自身流程解除。`DELETE /networking/reserved/ips/{address}`；真实写操作验证覆盖创建 → 改标签 → 释放，并完成清理。
- **路由与代码**：[server/reserved-ips.js](server/reserved-ips.js)、[web/views/reserved-ips.js](web/views/reserved-ips.js)、[web/reserved-ips.css](web/reserved-ips.css)。范围为 `ips`；`server/linode.js` 的 `SCOPE_KEYS` 已加入 `ips` / `domains`。

#### 域名 · DNS Manager

- **列表**：跨账号聚合 `/domains`；4 个 KPI（域名、渲染活跃、主域 / 从域、业务记录）；NS 委托提示条与 5 个 Linode nameserver；按账号分组、`全部 / 主域 / 从域 / 已停用` 筛选与顶部搜索。业务记录数通过 `GET /domains/{id}/records?page_size=25` + `X-Filter: {"type":{"+neq":"NS"}}` 读取 `results` 懒加载（不使用 `page_size=1`）；计数失败显示「计数失败」而不影响域名本身。
- **详情三 Tab**：解析记录（业务记录与系统 NS 拆分，NS 单列在右侧；类型筛选、客户端分页 10 条/页、顶部搜索、`@` 根域名显示、TTL「默认」与显式值区分、编辑 / 删除）；域名设置（域名与类型锁定，SOA 邮箱 / 主服务器 IP、状态、描述、标签、TTL / Refresh / Retry / Expire、AXFR 白名单；只提交变更字段、右侧 diff、停用二次确认、未保存离开保护）；区域文件（懒加载 `/domains/{id}/zone-file`，只读深色代码块、行号、复制全部与下载 `.zone`；行数来自 API 返回字符串数组，不把设计排版当 API 行数）。
- **记录编辑器**：9 种类型（A / AAAA / CNAME / MX / TXT / NS / SRV / CAA / PTR），按类型切换字段并清空无关字段；编辑时类型锁定（`PUT` 不发送 `type`）。`@` 仅作展示，提交前规范化为 `''`；A 记录可通过「从 Reserved IP 填入」选择同账号地址，**只填目标，不建立绑定**；支持「保存并再添加」与未保存离开确认。
- **TTL 语义**：域名计时合法档位与 0=默认；记录 TTL 选择「跟随域名默认（Default，0）」或显式合法档位。创建 Default 记录时省略 `ttl_sec`；编辑回 Default 时提交 `ttl_sec: 0`。真实 API 验证结果：省略创建返回 `ttl_sec: 0`，`ttl_sec: 300`→300，`ttl_sec: 0` 更新被接受并返回 0；改域名默认 TTL 不重写显式 TTL 记录。
- **创建 / 从域 / AXFR 导入工作台**：全页三 Tab（新建主域 / 创建从域 / 从 AXFR 导入）、账号卡、SOA / 主服务器 / TTL 合法档位、标签与 AXFR 高级项、右侧 NS / 摘要 / 上线检查；导入展示 4 个 Linode AXFR 来源 IP 与失败保留表单说明。克隆域名（`POST /domains/{id}/clone`）使用轻量模态；源域名已停用时弹窗会明确提示克隆保留停用状态，创建后的 warn toast 再次提示需在详情中手动启用。删除域名使用 `DangerDialog`，要求输入完整域名，说明级联删除与注册商所有权不变。
- **权限**：`domains:read_only` 仅可读；`domains:read_write` 之外，创建域名 / 记录需要 `account_domain_creator`，更新 / 删除 / 克隆 / 导入 / 记录编辑需要 `domain_admin`。角色无法从 OAuth scope 预知，403 时保留官方 reason 并就地显示角色提示，不自动重试。
- **路由与代码**：[server/domains.js](server/domains.js)、[web/views/domains.js](web/views/domains.js)、[web/domain-workbench.js](web/domain-workbench.js)、[web/domains.css](web/domains.css)。`status=active` 仅表示 DNS Manager 正在渲染；NS 委托仍需在注册商完成（详情中的 NS 列表在 API 尚未返回 NS 记录时回退为 `ns1`–`ns5.linode.com`）。

#### 验证摘要

- **自动化**：`npm test` **134 / 134 通过**；新增 [reserved-ips.test.js](test/reserved-ips.test.js)、[reserved-ips.integration.test.js](test/reserved-ips.integration.test.js)、[domains.test.js](test/domains.test.js)、[domains.integration.test.js](test/domains.integration.test.js)，全局排版守卫 [typography.test.js](test/typography.test.js)，以及覆盖紧凑交互字号、Reserve 弹窗不截断、分配需显式选目标、disabled 克隆告警的 [ui-regression.test.js](test/ui-regression.test.js)。Mock API 补齐了保留 / 转换 / 分配 / RDNS / 标签 / 释放、域名 CRUD / 记录 / 克隆 / AXFR 导入 / 区域文件、记录计数过滤与 `roips` / `rodom` / `rolin` 权限 token。
- **浏览器实测**（Chrome headless CDP 1600×1000，本地 Mock + 面板，无 console error / 未捕获异常 / Vue errorHandler）：Reserved IP 流程 **15 / 15**、域名流程 **25 / 25** 通过；另由 UI 实现回归覆盖从域 / 导入 / 记录分页 / 空错态 / 1100–1280 宽度等 63 项。记录见 [docs/verification/reserved-ip-domain-ui-results.json](docs/verification/reserved-ip-domain-ui-results.json)。
- **真实 API 兼容性**：使用本地运行时测试 Token 完成只读探测与临时资源验证（不打印 Token / 真实资源标识，结束后清理并复核）：保留 → 改标签 → 释放全部成功；创建临时域名 → 添加 Default A 记录（返回 0）→ 改 300 → 改回 0 → `X-Filter` 业务计数 = 1 → 区域文件 → 删除域名全部成功。清理后真实账号 domains=0、reserved=0、instances=3 与此前一致。分配 / 改绑 / RDNS / 转换的真实写入未在现有资源上执行（这些路径由 Mock 集成与浏览器流程覆盖，避免改动既有真实资源）；上线前可在测试 Linode 上补一次实际分配。
- 实机截图见下方 [46–59](#reserved-ip-domain-screenshots)；设计基线仍保留在 [mockups/reserved-ip-domain](mockups/reserved-ip-domain/)。
- 全量审查与修复后的复验记录见 [Reserved IP 与 Domain 全量验证及排版审计报告](docs/test-reports/2026-12-26-reserved-ip-domain-full-verification-report.md)；其中 46–59 截图是修复前的界面基线，修复后的弹窗宽度、字号与告警以报告的复验章节为准。

<a id="reserved-ip-domain-screenshots"></a>

![Reserved IP 列表：多账号 KPI、状态 / 地域筛选与行内绑定信息（实机）](docs/screenshots/46-reserved-ips-list.png)

![保留公网 IPv4：双 Tab、账号、地域、标签与 730h 估算（实机）](docs/screenshots/47-reserve-reserved-ip.png)

![分配 / 改绑到 Linode：仅同区域目标与变更摘要（实机）](docs/screenshots/48-assign-reserved-ip.png)

![Reserved IP 详情：绑定拓扑、RDNS、标签与生命周期（实机）](docs/screenshots/49-reserved-ip-detail.png)

![释放 Reserved IP：完整地址输入守卫与绑定语义说明（实机）](docs/screenshots/50-release-reserved-ip.png)

![转换现有公网 IPv4：无标签，地址与绑定保持不变（实机）](docs/screenshots/51-convert-reserved-ip.png)

![域名列表：NS 委托提示、状态筛选、业务记录数与只读账号（实机）](docs/screenshots/52-domains-list.png)

![新增域名工作台：主域 / 从域 / AXFR 导入、SOA 与 NS 摘要（实机）](docs/screenshots/53-create-domain.png)

![域名详情 · 解析记录：类型筛选、@ 根域名、TTL 默认与系统 NS（实机）](docs/screenshots/54-domain-detail-records.png)

![添加解析记录：动态字段、TTL 跟随默认与从 Reserved IP 填入（实机）](docs/screenshots/55-record-editor.png)

![域名设置：锁定域名 / 类型、变更 diff 与停用确认提示（实机）](docs/screenshots/56-domain-settings.png)

![区域文件：只读快照、行号、复制与下载（实机）](docs/screenshots/57-zone-file.png)

![删除域名确认：级联删除说明与完整域名输入守卫（实机）](docs/screenshots/58-delete-domain-confirm.png)

![只读账号域名详情：写操作锁定与 scope 提示（实机）](docs/screenshots/59-domain-readonly.png)

## 启动

需要 Node.js 18+（无构建步骤、无 npm 依赖）。

```powershell
cd C:\Project\Linode\linode-lumen
node server\index.js        # 默认 http://127.0.0.1:8080；PORT / HOST 可改
npm test                    # 全部 Node 单元与 HTTP 集成测试
```

首次打开如果没有配置管理员：本机可以直接设置；其他机器需要服务器控制台打印的初始化码。也可以使用环境变量 `PANEL_USER` / `PANEL_PASSWORD` 预设管理员。添加账号后，在界面「添加账号」粘贴 Linode Personal Access Token；Token 只保存在服务器本机。2FA 默认关闭；需要时把 `server/config.json` 中的 `security.require2fa` 改为 `true` 并重启，开启后会要求绑定登录令牌并验证动态码。

### 用自带 Mock API 看完整效果（不会碰真实账号）

`test/mock-api.js` 是独立进程的内存假 Linode API：3 个演示账号、实例、负载均衡、块存储、VPC、防火墙、工单、SSH 密钥，以及开机所需的实例创建 / 自动开机 / 防火墙绑定接口；同时支持 NodeBalancer 创建、HTTPS / HTTP 配置创建与节点添加、配置更新，以及置放群组的 options、创建、改名、加入 / 移出成员（含区域能力与 `placement_group_limits`）。测试账号（`lumen-dev-b`）在新加坡共有 6 台可选初始成员实例，便于体验严格 / 宽松策略与成员增删。仓库提供了三账号演示 Token 文件 `test/demo-accounts.json`。

```powershell
# 终端 A：假 Linode API（默认 18999；可设 MOCK_PORT）
node test\mock-api.js

# 终端 B：面板
$env:LINODE_API_URL = 'http://127.0.0.1:18999'
$env:DATA_FILE = "$env:TEMP\linode-lumen-live\tokens.json"
New-Item -ItemType Directory -Force "$env:TEMP\linode-lumen-live" | Out-Null
Copy-Item .\test\demo-accounts.json $env:DATA_FILE -Force
$env:AUTH_FILE = "$env:TEMP\linode-lumen-live\auth.json"
$env:PANEL_USER = 'admin'
$env:PANEL_PASSWORD = 'ChangeMe#2026'
$env:PORT = '18080'
node server\index.js
```

打开 `http://127.0.0.1:18080/login.html`，用 `admin / ChangeMe#2026` 登录，点击顶栏「快速开机」即可从零体验；进入「云主机 ▾ → 置放群组」可体验创建、改名与成员增删。Mock 账号的 Token 规则：包含 `dev` 走测试账号、包含 `global` 走海外账号、其余走生产账号；`test/demo-accounts.json` 中分别是 `lumen-prod-a`、`lumen-dev-b`、`lumen-global-c`。Token 末尾为 `rolin` 时模拟 `linodes:read_only`，用于验证置放群组写入口禁用。重启 Mock 会恢复初始实例数据；第一次读取模板时面板自动生成每账号 4 套预制模板。
体验凭据中心时，在「凭据」页上传一把 OpenSSH 公钥或一套公钥基础设施签发的完整证书链（需要被操作系统信任的根；本地自签测试可用 `CREDENTIAL_TRUSTED_ROOTS_FILE` 指向包含根证书的 PEM 文件）。Mock 环境同样会真实校验证书链、私钥配对与有效期，不会放行自签测试证书，除非把它的根加入信任来源。

> Mock 只用于本地演示。接入真实 Linode 时不要设置 `LINODE_API_URL`（默认 `https://api.linode.com/v4`）。Mock 的 `203.0.113.x` / `10.0.1.x` IP、价格与耗时来自本地模拟。

## 环境变量

| 变量 | 作用 |
|---|---|
| `PORT` / `HOST` | 面板监听地址，默认 `127.0.0.1:8080` |
| `DATA_FILE` | 面板 Token 存储文件，默认 `server/data/tokens.json`；开机模板、任务与密钥默认放在同目录 |
| `AUTH_FILE` | 管理员哈希 / 签名密钥文件，默认与 `DATA_FILE` 同目录的 `auth.json` |
| `PANEL_CONFIG_FILE` | 可选：覆盖配置文件路径，默认 `server/config.json`；`security.require2fa` 控制是否强制 TOTP 2FA（默认 `false`） |
| `PANEL_USER` / `PANEL_PASSWORD` | 预设管理员，优先于 `auth.json`；此时网页不能修改密码 |
| `LINODE_API_URL` | 仅用于切换 Mock / 其他 API 基址；不设则请求官方 API |
| `BOOT_TEMPLATES_FILE` / `BOOT_JOBS_FILE` | 可选覆盖开机模板 / 任务数据文件路径 |
| `BOOT_CONCURRENCY` | 开机任务并发主机数，默认 `3` |
| `BOOT_POLL_MS` / `BOOT_TIMEOUT_MS` | 等待实例状态轮询间隔（默认 600ms）与单阶段超时（默认 300000ms） |
| `CREDENTIALS_FILE` / `CREDENTIAL_KEY_FILE` | 可选覆盖凭据数据文件与 AES-256-GCM 密钥文件，默认位于 `DATA_FILE` 同目录的 `credentials.json` / `credential-secrets.key` |
| `CREDENTIAL_TRUSTED_ROOTS_FILE` | 可选的 PEM 根证书文件（可包含多张证书），用于信任私有 CA / 内部 PKI；系统信任根始终保留 |
| `LB_RECORDS_FILE` | 可选覆盖平台创建的负载均衡与证书归属记录，默认 `DATA_FILE` 同目录的 `lb-records.json` |
| `MOCK_PORT` | Mock API 监听端口，默认 `18999` |
| `MOCK_CREATE_MS` / `MOCK_BOOT_MS` | Mock 实例创建到可开机、开机到 running 的模拟延迟（默认 900ms / 1400ms） |

安全说明：管理员密码使用 scrypt 加盐哈希保存，会话为 HttpOnly + SameSite=Strict 签名 Cookie；开启 2FA 后会话只在动态令牌验证通过后签发，密码验证通过只会得到短期 `lp_2fa` 挑战 Cookie；写操作拒绝跨站 Origin；新增接口不返回 Token。TOTP 密钥仅以 AES-256-GCM 密文保存，恢复码仅保存哈希。自动生成的 root 密码仅加密保存，查看接口需要管理员登录且只能成功读取一次。HTTPS 证书私钥仅以 AES-256-GCM 密文落盘，接口从不返回私钥 / 密文 / 密码，也不提供导出。`server/data/` 已被 `.gitignore` 忽略，切勿提交 Token、任务文件、`boot-secrets.key`、`credentials.json`、`credential-secrets.key` 或 `lb-records.json`。

## 测试与验证

```powershell
npm test
# 测试文件清单见 package.json；默认套件已包含 Reserved IP / Domain / 全局排版测试
```

- **默认 Node 测试套件 130 项全部通过**（本轮实测 130 pass / 0 fail）：在既有 core / cache / 2FA / tickets / boot / credentials / placement groups / firewalls / LKE / VPC / Kubernetes 等测试基础上，新增 Reserved IP 与域名的单元 / HTTP 集成测试（共 20 项），并把全局 [typography.test.js](test/typography.test.js) 排版守卫加入套件。`test/cert-helper.js` 是测试专用的最小 X.509 证书链生成器，不参与运行时。
- **此前各轮浏览器实测记录保留**（Chrome 1600×1000，真实点击与输入）：
  - 既有回归 **35 项**：支持工单、概览 Ticket、VPC / LKE / 防火墙等详情、抽屉与账号弹窗，无 console error；
  - 开机快速创建 **17 项**：模板库搜索、数量 1↔10 边界（含禁用态）、配置 / 区域切换、命名冲突 preflight 阻止创建、5 台后台批量开机、五阶段 / IP / 防火墙校验、新主机出现在「云主机」、任务深链接刷新恢复、模板使用量与本月统计更新；
  - 模板编辑与凭据 **11 项**：新建自定义模板、自动密码策略、自定义 Linode 类型配置、使用模板创建 1 台、一次性密码弹窗与查看后消失、查看后 API 不再保留可读密文。
- **防火墙浏览器实测全部通过**（Chrome headless CDP 1600×1000，本地 Mock API + 面板，无 console error / runtime warning）：创建 3 条入站规则、保存并进入新详情（v1）；从列表行尾编辑与详情页头编辑均可用；改名 + 新增标签 + 受限 TCP 9100 规则形成 3 项 diff，保存后 v2；新增公网 SSH 规则被风险确认拦截，返回修改保留 5 条草稿，仍然保存后 v3 且详情显示「SSH 对公网」；另有键盘上移 / 下移、删除后撤销、出站空态与目标地址校验、未保存离开确认。在 `MOCK_FW_REJECT_RULES_LABELS` 钩子下验证部分失败：横幅、仅剩规则待保存、重试后 v8 与列表 / API 一致。验证记录见 [firewalls-ui-results.json](docs/verification/firewalls-ui-results.json)；实机截图见 [40–45](docs/screenshots/)。
- **本轮 Reserved IP / 域名浏览器实测全部通过**（同一 Mock + 面板与 CDP 环境）：Reserved IP 15 / 15（保留带标签、自动进入详情、分配 Linode、RDNS、标签整组替换、释放前地址守卫、转换公网 IPv4、只读行）；域名 25 / 25（筛选、建主域工作台校验、Apex `@`、Default TTL、编辑锁类型、Reserved IP 仅填入、设置 diff / 停用确认、区域文件、克隆、删除守卫、只读详情）；另有 UI 实现期 63 项回归覆盖从域、从域创建、AXFR 导入与分页等。记录见 [reserved-ip-domain-ui-results.json](docs/verification/reserved-ip-domain-ui-results.json)；截图见 [46–59](docs/screenshots/)。
- 此前的置放群组浏览器实测 32 项、各轮功能浏览器实测记录仍保留：[placement-groups-ui-results.json](docs/verification/placement-groups-ui-results.json)、[credentials-ui-results.json](docs/verification/credentials-ui-results.json)、[既有 UI 回归结果](docs/verification/ui-test-results.json)、[快速创建浏览器测试结果](docs/verification/boot-quick-create-ui-results.json)、[编辑器与凭据浏览器测试结果](docs/verification/boot-editor-ui-results.json)。截图位于 [docs/screenshots](docs/screenshots/)。

## 目录（本版本）

```
web/views/boot.js           开机模板库、模板编辑、快速创建、开机队列 / 完成页
web/boot.css                开机功能专用样式（取自已审批设计稿并适配主程序）
web/views/credentials.js    凭据中心：SSH / HTTPS 表格、详情抽屉、删除守卫
web/credentials-dialog.js   凭据上传 / 编辑 / 替换通用弹窗
web/views/loadbalancer-create.js  使用平台证书创建 NodeBalancer 的全屏创建视图
web/credentials.css         凭据中心 / 弹窗 / SSH 选择抽屉 / 创建 LB 专用样式
web/views/placementgroup-editor.js  置放群组创建 / 编辑全页工作台
web/views/placementgroups.js  置放群组列表、详情与写入入口
web/views/lke.js             LKE 集群列表、概览、节点池与访问安全
web/views/lke-create.js      LKE 创建向导（基础 / 控制平面 / 节点池）
web/views/lke-pool-editor.js 节点池规格、数量、自动伸缩、标签与污点弹窗
web/views/lke-explorer.js    LKE Explorer 上下文条、侧栏、概览与资源列表
web/views/lke-deployment-create.js / lke-service-create.js / lke-yaml.js / lke-confirm.js
web/lke-console.css          LKE / Explorer 作用域化样式
web/placementgroup.js       置放群组浏览器侧共享 helper（标签 / 配额 / 默认地域）
web/placementgroups.css     置放群组工作台、列表与详情入口样式
web/views/firewall-editor.js  防火墙新建 / 编辑工作台、规则编辑器与公网风险确认
web/firewalls.css           防火墙工作台 / 弹窗 / 列表入口与响应式样式
web/views/reserved-ips.js   Reserved IP 列表、保留 / 转换、详情、分配 / 改绑与释放
web/reserved-ips.css        Reserved IP 专用样式（.rsv-*，全部使用全局排版 token）
web/views/domains.js        域名列表、详情三 Tab、记录编辑器、设置、区域文件、克隆与删除
web/domain-workbench.js     新建主域 / 创建从域 / AXFR 导入全页工作台
web/domains.css             域名专用样式（.dom-*，全部使用全局排版 token）
web/typography.css          全局字体与字号 / 行高 token（全站唯一允许字面字号的样式表）
web/app.js                  顶栏分组导航 / 云主机拆分菜单 / 工单按钮 / 面包屑与 View 接入
web/views/tickets.js        支持工单：列表、会话、回复、新建
web/lumen.css, fonts/       LUMEN 样式与本地字体
server/boot.js              模板 / 预检 / 后台 BootJob 编排 / 加密凭据
server/credentials.js       SSH 公钥解析、X.509 校验、私钥 AES-256-GCM 加密、CRUD 与引用守卫
server/loadbalancers.js     NodeBalancer 创建 / 预检、平台证书部署与显式更新监听
server/placementgroups.js   置放群组 options / 校验 / 创建与成员变更编排（含部分失败）
server/firewalls.js         防火墙 options / 校验 / 创建与基本信息 + 整组规则编排（含部分失败）
server/reserved-ips.js      Reserved IP 校验、聚合 / 定价 / 转换、分配、RDNS、标签与释放编排
server/domains.js           域名 / 记录校验、聚合计数、CRUD、克隆、AXFR 导入与区域文件编排
server/lke.js                LKE 校验、创建 / 升级 / 节点池 / ACL 与 HA 编排
server/kube.js               Explorer BFF：kubeconfig 解析、Kubernetes 客户端、Secret 清洗
server/index.js             面板 API 与服务端静态资源
server/tickets.js           工单校验与标准化
test/boot.integration.test.js  开机模板 + 快速创建的 HTTP 集成测试
test/credentials.integration.test.js  SSH / HTTPS 凭据 + 创建 LB 完整 HTTP 集成测试
test/placementgroups.integration.test.js  置放群组 helper、HTTP 编排、权限与部分失败集成测试
test/firewalls.integration.test.js  防火墙 helper、创建 / 编辑 / 权限 / 风险与部分失败集成测试
test/reserved-ips.test.js / reserved-ips.integration.test.js  Reserved IP 校验、服务与 HTTP 流程 / 权限测试
test/domains.test.js / domains.integration.test.js  域名 / 记录校验、TTL Default、@ 规范化、CRUD / 克隆 / 导入与权限测试
test/typography.test.js     全局排版 token 与字面字号守卫
test/lke-helpers.test.js    LKE / Kubernetes helper 单元测试
test/lke.integration.test.js  LKE 生命周期与 Explorer BFF 集成测试
test/mock-kube.js           Mock Kubernetes API（供本地与测试使用）
test/cert-helper.js         测试用 ECDSA X.509 证书链生成器
test/mock-api.js            可变演示数据与 Mock API（含 SSH 密钥 / 实例创建 / 防火墙 / Reserved IP / 域名与记录）
test/core.test.js           原有核心逻辑测试
test/tickets.integration.test.js  工单接口完整 HTTP 集成测试
test/demo-accounts.json     Mock 三账号演示 Token（仅本地演示）
docs/boot-template-quick-create-design.md  已审批设计基线 + 实现状态与取舍
mockups/boot-templates/     静态设计稿（可离线打开；不是实际程序运行所需）
mockups/credentials/        凭据中心与创建 LB 的审批效果图、总览板与实现说明
mockups/placement-groups/   置放群组创建 / 编辑的审批效果图、总览板与落地状态说明
mockups/firewalls/          防火墙新建 / 编辑设计稿、效果图与实机截图索引（已落地）
mockups/reserved-ip-domain/ Reserved IP × Domain 设计稿、总览板、静态 HTML 与交互说明（已落地）
docs/screenshots/           实机截图
docs/verification/          浏览器测试记录
mockups/navigation-refresh/ 菜单重新整理的前后对比效果图、可编辑 HTML 与实际落地说明
```

## 设计稿与实现的关系

[开机模板与快速创建主机 · 设计方案](docs/boot-template-quick-create-design.md) 与 [mockups/boot-templates](mockups/boot-templates/) 是审批时的视觉与交互基线：左侧三步 + 右侧确认清单、开机数量在右侧独立一行、模板编辑页左右分栏、开机队列五阶段等都在实际页面中实现。文档顶部和末尾已补充「已实现」状态、实际范围取舍与文件入口；静态稿保留用于离线对照，不参与运行时。

[凭据中心设计稿说明](mockups/credentials/README.md) 与 [mockups/credentials](mockups/credentials/) 记录了本轮 SSH 密钥 / HTTPS 证书中心、上传弹窗、证书详情抽屉、创建主机选密钥与创建 LB 选证书的效果图。实际实现沿用相同的页面结构、字段与视觉语言；与 Linode API 能力不一致的两处（SNI 多证书、自动 HTTP→HTTPS 301）在实现时已按真实能力收紧，并在页面上明确说明。静态稿保留作为评审基线，不参与运行时。

[置放群组效果图说明](mockups/placement-groups/README.md) 记录了创建 / 编辑工作台、列表与详情入口的视觉基线（[效果图目录](mockups/placement-groups/)）。实现沿用同一结构：只开放 Linode API 真正可改的 `label` 与成员增删，账号 / 地域 / 类型 / 策略以带锁只读呈现；严格 / 宽松策略卡、上限与部分失败的说明文案按真实 API 返回值呈现。静态效果图保留作为审批基线，实机截图见 [docs/screenshots](docs/screenshots/) 的 19–21。

[防火墙新建与编辑设计稿说明](mockups/firewalls/README.md) 记录了静态设计基线（[效果图目录](mockups/firewalls/)）：列表 / 详情入口、全页新建与编辑工作台、单条规则编辑器、公网风险二次确认，以及按 Linode API 收紧的规则上限与部分失败说明。现已按稿落地：实际代码位于 [server/firewalls.js](server/firewalls.js)、[web/views/firewall-editor.js](web/views/firewall-editor.js)、[web/views/firewalls.js](web/views/firewalls.js)、[web/firewall.js](web/firewall.js) 与 [web/firewalls.css](web/firewalls.css)，实机截图见 [docs/screenshots](docs/screenshots/) 的 40–45，交互与边界记录在 [firewalls-ui-results.json](docs/verification/firewalls-ui-results.json)。

[Reserved IP × Domain 设计稿说明](mockups/reserved-ip-domain/README.md) 是 13 屏效果图、总览板、静态 HTML 与交互 / API 映射基线（[效果图目录](mockups/reserved-ip-domain/)）。现已按稿落地：实际代码位于 [server/reserved-ips.js](server/reserved-ips.js)、[server/domains.js](server/domains.js)、[web/views/reserved-ips.js](web/views/reserved-ips.js)、[web/views/domains.js](web/views/domains.js)、[web/domain-workbench.js](web/domain-workbench.js)、[web/reserved-ips.css](web/reserved-ips.css) 与 [web/domains.css](web/domains.css)。实现保留设计稿结构、交互与配色，并按全站 [typography.css](web/typography.css) 的 12 / 13 / 14px 字号与行高 token 适配（不用效果图的 8–11px 静态字号）；视觉验收见 [docs/screenshots](docs/screenshots/) 的 46–59，浏览器与真实 API 兼容性记录见 [reserved-ip-domain-ui-results.json](docs/verification/reserved-ip-domain-ui-results.json)。

![LUMEN 登录页](docs/screenshots/01-login.png)
