# Linode Console · LUMEN

一个可独立运行的 **多账号 Linode 云控制面板**：统一管理云主机、负载均衡、块存储、Kubernetes、VPC、防火墙、镜像与账单，接入 Linode 官方 **支持工单** 能力，并在本轮新增了可实际使用的 **开机模板 + 快速创建主机 + 后台批量开机**、**SSH 公钥 / HTTPS 证书凭据中心**，以及 **使用平台证书创建负载均衡**。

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

### 5. LUMEN 主面板

- 固定玻璃顶栏：**8 个一级入口** —— 概览、云主机 ▾、Kubernetes、网络 ▾、块存储、凭据、费用 ▾、日志 ▾。云主机采用拆分菜单：点击文字直接进入实例列表，点击右侧箭头展开「开机模板 / 镜像 / 置放群组」，进入任一副页时父级保持高亮；网络包含负载均衡 / VPC / 防火墙；费用包含历史账单 / 流量使用；日志（由原「运维」更名）包含操作日志 / 维护日志。支持工单从主导航移到右侧工具栏的「工单」按钮，并以橙色角标显示待处理数量。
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

## 启动

需要 Node.js 18+（无构建步骤、无 npm 依赖）。

```powershell
cd C:\Project\Linode\linode-lumen
node server\index.js        # 默认 http://127.0.0.1:8080；PORT / HOST 可改
npm test                    # 全部 Node 单元与 HTTP 集成测试
```

首次打开如果没有配置管理员：本机可以直接设置；其他机器需要服务器控制台打印的初始化码。也可以使用环境变量 `PANEL_USER` / `PANEL_PASSWORD` 预设管理员。添加账号后，在界面「添加账号」粘贴 Linode Personal Access Token；Token 只保存在服务器本机。

### 用自带 Mock API 看完整效果（不会碰真实账号）

`test/mock-api.js` 是独立进程的内存假 Linode API：3 个演示账号、实例、负载均衡、块存储、VPC、防火墙、工单、SSH 密钥，以及开机所需的实例创建 / 自动开机 / 防火墙绑定接口；同时支持 NodeBalancer 创建、HTTPS / HTTP 配置创建与节点添加、配置更新，用于本地完整体验「上传证书 → 创建负载均衡 → 替换证书 → 更新监听」。仓库提供了三账号演示 Token 文件 `test/demo-accounts.json`。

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

打开 `http://127.0.0.1:18080/login.html`，用 `admin / ChangeMe#2026` 登录，点击顶栏「快速开机」即可从零体验。Mock 账号的 Token 规则：包含 `dev` 走测试账号、包含 `global` 走海外账号、其余走生产账号；`test/demo-accounts.json` 中分别是 `lumen-prod-a`、`lumen-dev-b`、`lumen-global-c`。重启 Mock 会恢复初始实例数据；第一次读取模板时面板自动生成每账号 4 套预制模板。
体验凭据中心时，在「凭据」页上传一把 OpenSSH 公钥或一套公钥基础设施签发的完整证书链（需要被操作系统信任的根；本地自签测试可用 `CREDENTIAL_TRUSTED_ROOTS_FILE` 指向包含根证书的 PEM 文件）。Mock 环境同样会真实校验证书链、私钥配对与有效期，不会放行自签测试证书，除非把它的根加入信任来源。

> Mock 只用于本地演示。接入真实 Linode 时不要设置 `LINODE_API_URL`（默认 `https://api.linode.com/v4`）。Mock 的 `203.0.113.x` / `10.0.1.x` IP、价格与耗时来自本地模拟。

## 环境变量

| 变量 | 作用 |
|---|---|
| `PORT` / `HOST` | 面板监听地址，默认 `127.0.0.1:8080` |
| `DATA_FILE` | 面板 Token 存储文件，默认 `server/data/tokens.json`；开机模板、任务与密钥默认放在同目录 |
| `AUTH_FILE` | 管理员哈希 / 签名密钥文件，默认与 `DATA_FILE` 同目录的 `auth.json` |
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

安全说明：管理员密码使用 scrypt 加盐哈希保存，会话为 HttpOnly + SameSite=Strict 签名 Cookie；写操作拒绝跨站 Origin；新增接口不返回 Token。自动生成的 root 密码仅加密保存，查看接口需要管理员登录且只能成功读取一次。HTTPS 证书私钥仅以 AES-256-GCM 密文落盘，接口从不返回私钥 / 密文 / 密码，也不提供导出。`server/data/` 已被 `.gitignore` 忽略，切勿提交 Token、任务文件、`boot-secrets.key`、`credentials.json`、`credential-secrets.key` 或 `lb-records.json`。

## 测试与验证

```powershell
npm test
# 等价于 node --test test/core.test.js test/tickets.integration.test.js test/boot.integration.test.js test/credentials.integration.test.js
```

- **35 项 Node 测试全部通过**：原有 34 项核心 / 工单 / 开机集成测试，加上 `test/credentials.integration.test.js` 的完整凭据与 LB 集成测试：SSH 上传 / 重复指纹 / 私钥拒绝 / 启停 / 引用守卫 / 创建主机时注入 `authorized_keys`；HTTPS 证书链、私钥配对、有效性与信任校验（含加密私钥与错误密码）、密钥加密落盘、替换版本、显式更新 LB 监听、引用删除守卫，以及 NodeBalancer 创建 / 幂等 / 实际配置和节点校验。`test/cert-helper.js` 是测试专用的最小 X.509 证书链生成器，不参与运行时。
- **浏览器实测 63 项全部通过**（Chrome 1600×1000，真实点击与输入）：
  - 既有回归 **35 项**：支持工单、概览 Ticket、VPC / LKE / 防火墙等详情、抽屉与账号弹窗，无 console error；
  - 开机快速创建 **17 项**：模板库搜索、数量 1↔10 边界（含禁用态）、配置 / 区域切换、命名冲突 preflight 阻止创建、5 台后台批量开机、五阶段 / IP / 防火墙校验、新主机出现在「云主机」、任务深链接刷新恢复、模板使用量与本月统计更新；
  - 模板编辑与凭据 **11 项**：新建自定义模板、自动密码策略、自定义 Linode 类型配置、使用模板创建 1 台、一次性密码弹窗与查看后消失、查看后 API 不再保留可读密文。
- **本轮新增功能浏览器实测**（Chrome 1600×1000，真实点击、输入与文件选择）：SSH 粘贴 / 文件上传、公钥预览、名称 / 备注编辑、停用 / 启用、删除确认；HTTPS 粘贴验证、解析信息、保存、详情抽屉、停用 / 启用、替换证书与版本差异标记；快速创建主机打开密钥抽屉并加入平台公钥、preflight 通过；创建负载均衡选择平台证书并成功创建、证书引用计数与「更新监听」切换。验证过程无 console error（仅 Chromium 对无 form 包裹密码框的 verbose 建议）。
- 本轮浏览器验证记录：[credentials-ui-results.json](docs/verification/credentials-ui-results.json)。
- 记录文件：[既有 UI 回归结果](docs/verification/ui-test-results.json)、[快速创建浏览器测试结果](docs/verification/boot-quick-create-ui-results.json)、[编辑器与凭据浏览器测试结果](docs/verification/boot-editor-ui-results.json)。截图位于 [docs/screenshots](docs/screenshots/)。

## 目录（本版本）

```
web/views/boot.js           开机模板库、模板编辑、快速创建、开机队列 / 完成页
web/boot.css                开机功能专用样式（取自已审批设计稿并适配主程序）
web/views/credentials.js    凭据中心：SSH / HTTPS 表格、详情抽屉、删除守卫
web/credentials-dialog.js   凭据上传 / 编辑 / 替换通用弹窗
web/views/loadbalancer-create.js  使用平台证书创建 NodeBalancer 的全屏创建视图
web/credentials.css         凭据中心 / 弹窗 / SSH 选择抽屉 / 创建 LB 专用样式
web/app.js                  顶栏分组导航 / 云主机拆分菜单 / 工单按钮 / 面包屑与 View 接入
web/views/tickets.js        支持工单：列表、会话、回复、新建
web/lumen.css, fonts/       LUMEN 样式与本地字体
server/boot.js              模板 / 预检 / 后台 BootJob 编排 / 加密凭据
server/credentials.js       SSH 公钥解析、X.509 校验、私钥 AES-256-GCM 加密、CRUD 与引用守卫
server/loadbalancers.js     NodeBalancer 创建 / 预检、平台证书部署与显式更新监听
server/index.js             面板 API 与服务端静态资源
server/tickets.js           工单校验与标准化
test/boot.integration.test.js  开机模板 + 快速创建的 HTTP 集成测试
test/credentials.integration.test.js  SSH / HTTPS 凭据 + 创建 LB 完整 HTTP 集成测试
test/cert-helper.js         测试用 ECDSA X.509 证书链生成器
test/mock-api.js            可变演示数据与 Mock API（含 SSH 密钥 / 实例创建 / 防火墙）
test/core.test.js           原有核心逻辑测试
test/tickets.integration.test.js  工单接口完整 HTTP 集成测试
test/demo-accounts.json     Mock 三账号演示 Token（仅本地演示）
docs/boot-template-quick-create-design.md  已审批设计基线 + 实现状态与取舍
mockups/boot-templates/     静态设计稿（可离线打开；不是实际程序运行所需）
mockups/credentials/        凭据中心与创建 LB 的审批效果图、总览板与实现说明
docs/screenshots/           实机截图
docs/verification/          浏览器测试记录
mockups/navigation-refresh/ 菜单重新整理的前后对比效果图、可编辑 HTML 与实际落地说明
```

## 设计稿与实现的关系

[开机模板与快速创建主机 · 设计方案](docs/boot-template-quick-create-design.md) 与 [mockups/boot-templates](mockups/boot-templates/) 是审批时的视觉与交互基线：左侧三步 + 右侧确认清单、开机数量在右侧独立一行、模板编辑页左右分栏、开机队列五阶段等都在实际页面中实现。文档顶部和末尾已补充「已实现」状态、实际范围取舍与文件入口；静态稿保留用于离线对照，不参与运行时。

[凭据中心设计稿说明](mockups/credentials/README.md) 与 [mockups/credentials](mockups/credentials/) 记录了本轮 SSH 密钥 / HTTPS 证书中心、上传弹窗、证书详情抽屉、创建主机选密钥与创建 LB 选证书的效果图。实际实现沿用相同的页面结构、字段与视觉语言；与 Linode API 能力不一致的两处（SNI 多证书、自动 HTTP→HTTPS 301）在实现时已按真实能力收紧，并在页面上明确说明。静态稿保留作为评审基线，不参与运行时。

![LUMEN 登录页](docs/screenshots/01-login.png)
