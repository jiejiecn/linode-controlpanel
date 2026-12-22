# Linode Console · LUMEN

一个可独立运行的 **多账号 Linode 云控制面板**：统一管理云主机、负载均衡、块存储、Kubernetes、VPC、防火墙、镜像与账单，接入 Linode 官方 **支持工单** 能力，并在本轮新增了可实际使用的 **开机模板 + 快速创建主机 + 后台批量开机**。

![开机模板 + 快速创建：LUMEN 实机界面](docs/screenshots/10-boot-quick-create.png)

> 界面保持 LUMEN 视觉语言：雾白玻璃、墨绿文字、单一信号橙、Instrument Sans / Noto Sans SC / Geist Mono 字体，以及统一的圆角玻璃卡、表单、抽屉、弹窗与通知。无构建步骤，Vue 3 已内置于 `web/vendor`。

## 核心功能

### 1. 开机模板 + 一次确认的快速创建（真实功能）

**开机模板**是一份“怎么开机”的配方：OS 镜像、SSH 密钥 / root 密码策略、公网与 VPC 私网方案、防火墙、cloud-init 初始化脚本和默认标签。硬件规格、数量、区域在每次创建时决定，因此一套模板可以反复创建不同类型的批量主机。

| 能力 | 实现 |
|---|---|
| 模板库 | 每个已添加账号首次载入时自动生成 **4 套预制模板**：Web 生产、Docker 主机、内网服务、CI Runner；支持新建、编辑、复制、删除自定义模板，修改会递增版本 |
| 模板编辑 | OS、SSH 密钥多选、禁用密码登录 / 自动生成 root 密码、公网 + 私网 / 仅私网 / 仅公网、VPC 与子网、防火墙、cloud-init 脚本、默认标签；右侧实时预览，并检查账号资源引用 |
| 快速创建 | 左侧 `01 选择模板 → 02 选择配置 → 03 选择区域`；右侧确认模板、账号、配置、区域、访问 / 网络 / 防火墙、命名、主机预览与估算费用 |
| 开机数量 | 位于右侧确认清单内的独立一行，用 `−` / `＋` 调整，**最小 1 台、最大 10 台、默认 5 台**；到边界时对应按钮禁用；数量同步到名称预览、主机列表、费用与主按钮 |
| 配置 | 基础型 / 通用型 / 性能型映射真实 Linode 实例类型；「自定义」可从小型到大型的 Linode 实例类型列表中选择并实时报价 |
| 区域与网络 | 预选东京、新加坡、法兰克福、纽瓦克等常用区域；私有网络按账号内**同名 VPC / 同名子网**解析到所选区域的具体资源 ID，不能解析时 preflight 会阻止创建 |
| 命名规则 | 默认 `<模板短名>-<区域码>-{n:02}`；可编辑 `{n}` / `{n:02}` 等计数令牌，并实时预览主机名；重名或主机名不合法会被服务端校验阻止 |
| Preflight 预检 | 提交前校验账号、配置、区域、VPC / 子网、SSH 密钥、防火墙、权限、命名规则、主机重名；只有通过才允许点击「创建并开机 N 台」 |
| 后台 `BootJob` | 一次确认后由服务端异步创建：**创建实例 → 注入访问凭据 → 分配 IP 与防火墙 → 自动开机 → 就绪**；默认并发 3 台，页面关闭 / 刷新后任务仍继续，服务重启会恢复未完成的任务 |
| 失败与幂等 | 同一 `idempotencyKey` 重复提交不会重复创建；失败主机不会被自动删除；可单台重试或一键重试本批失败主机 |
| 凭据 | 禁用密码策略时每台仍生成一次性随机 root 密码但立即丢弃（仅保留选中的 SSH 公钥）；自动生成策略使用本机 `AES-256-GCM` 密钥加密保存 root 密码，任务完成后仅显示一次，查看后密文即从任务中清除 |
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
- 页面路由：顶栏「开机模板」或「快速开机」，可用 `?tab=boot`、`?tab=boot&boot=create&template=<id>`、`?tab=boot&boot=job&job=<jobId>` 等深链接打开；任务详情刷新后可恢复查看。
- 服务端路由：
  - `GET /api/boot-templates`、`POST /api/boot-templates`
  - `GET /api/boot-templates/:id`、`PUT /api/boot-templates/:id`、`DELETE /api/boot-templates/:id`、`POST /api/boot-templates/:id/clone`
  - `POST /api/boot-templates/:id/preflight`
  - `GET /api/boot-options?accountId=<id>`（供编辑 / 创建页读取账号资源）
  - `POST /api/boot-jobs`、`GET /api/boot-jobs/:id`
  - `POST /api/boot-jobs/:id/hosts/:index/retry`、`POST /api/boot-jobs/:id/hosts/:index/password`
- 所有 `/api/boot-*` 路由沿用面板的 Cookie 登录、同源检查与账号级 Token；创建任务使用 `idempotencyKey`。
- 预制模板的账号资源引用来自当前账号实际存在的 SSH 密钥、防火墙、VPC 与子网（按标签优先匹配）；缺少资源时会保存模板并在预检里明确提示，不会静默伪造资源。Mock 环境的生产账号在东京 / 新加坡 / 法兰克福 / 纽瓦克都有同名 `prod-vpc` 与同名子网，用于演示跨区域解析。

### 3. 支持工单 · Customer Support

- 跨账号合并 **Linode 官方 Support Tickets**，支持按状态（全部 / 待处理 / 处理中 / 已关闭）、账号、关键词搜索过滤。
- 会话面板按原文、支持团队、我方回复区分消息；支持回复、创建工单（优先级映射到 Linode API 数值）、已关闭只读、无权限时禁用入口并说明原因。
- 概览页有 Ticket 状态条（待处理 / 处理中 / 已关闭 + 最近工单），点击即跳转到预筛选列表或具体工单。
- 相关代码：`server/tickets.js`、`web/tickets.js`、`web/views/tickets.js`、`web/views/overview.js`；工单列表与详情代理使用 `account` scope，读取只读、创建 / 回复需要 `read_write`。

![支持工单列表与筛选](docs/screenshots/03-support-tickets.png)

![创建支持工单](docs/screenshots/04-new-ticket-modal.png)

### 4. LUMEN 主面板

- 固定玻璃顶栏：概览、云主机、开机模板、负载均衡、块存储、Kubernetes、镜像；分组下拉覆盖网络（VPC / 防火墙 / 置放群组）、运维（操作日志 / 维护日志）、支持（支持工单）、费用（历史账单 / 流量使用）。
- 统一 LUMEN 视觉的 KPI、玻璃卡、详情抽屉、账号与 Token 弹窗、确认气泡、Toast 通知与加载状态；登录页和登录前的公共静态资源白名单也已更新。
- 多账号 Token、账号级错误隔离、资源搜索与筛选、手动刷新、跨资源跳转入口均保留。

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

`test/mock-api.js` 是独立进程的内存假 Linode API：3 个演示账号、实例、负载均衡、块存储、VPC、防火墙、工单、SSH 密钥，以及开机所需的实例创建 / 自动开机 / 防火墙绑定接口。仓库提供了三账号演示 Token 文件 `test/demo-accounts.json`。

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
| `MOCK_PORT` | Mock API 监听端口，默认 `18999` |
| `MOCK_CREATE_MS` / `MOCK_BOOT_MS` | Mock 实例创建到可开机、开机到 running 的模拟延迟（默认 900ms / 1400ms） |

安全说明：管理员密码使用 scrypt 加盐哈希保存，会话为 HttpOnly + SameSite=Strict 签名 Cookie；写操作拒绝跨站 Origin；新增接口不返回 Token。自动生成的 root 密码仅加密保存，查看接口需要管理员登录且只能成功读取一次。`server/data/` 已被 `.gitignore` 忽略，切勿提交 Token、任务文件或 `boot-secrets.key`。

## 测试与验证

```powershell
npm test
# 等价于 node --test test/core.test.js test/tickets.integration.test.js test/boot.integration.test.js
```

- **34 项 Node 测试全部通过**：原有 29 项核心测试、工单纯函数与 HTTP 集成测试，加上 `test/boot.integration.test.js` 的完整 HTTP + Mock 集成测试（模板自动生成、跨区域 VPC 解析、预检、名称冲突、幂等 5 台批量开机、防火墙 / 私网 IP 绑定、模板 CRUD / 复制保护，以及自动生成密码的一次性查看与密文清除）。
- **浏览器实测 63 项全部通过**（Chrome 1600×1000，真实点击与输入）：
  - 既有回归 **35 项**：支持工单、概览 Ticket、VPC / LKE / 防火墙等详情、抽屉与账号弹窗，无 console error；
  - 开机快速创建 **17 项**：模板库搜索、数量 1↔10 边界（含禁用态）、配置 / 区域切换、命名冲突 preflight 阻止创建、5 台后台批量开机、五阶段 / IP / 防火墙校验、新主机出现在「云主机」、任务深链接刷新恢复、模板使用量与本月统计更新；
  - 模板编辑与凭据 **11 项**：新建自定义模板、自动密码策略、自定义 Linode 类型配置、使用模板创建 1 台、一次性密码弹窗与查看后消失、查看后 API 不再保留可读密文。
- 记录文件：[既有 UI 回归结果](docs/verification/ui-test-results.json)、[快速创建浏览器测试结果](docs/verification/boot-quick-create-ui-results.json)、[编辑器与凭据浏览器测试结果](docs/verification/boot-editor-ui-results.json)。截图位于 [docs/screenshots](docs/screenshots/)。

## 目录（本版本）

```
web/views/boot.js           开机模板库、模板编辑、快速创建、开机队列 / 完成页
web/boot.css                开机功能专用样式（取自已审批设计稿并适配主程序）
web/app.js                  顶栏「开机模板 / 快速开机」入口与 BootView 接入
web/views/tickets.js        支持工单：列表、会话、回复、新建
web/lumen.css, fonts/       LUMEN 样式与本地字体
server/boot.js              模板 / 预检 / 后台 BootJob 编排 / 加密凭据
server/index.js             面板 API 与服务端静态资源
server/tickets.js           工单校验与标准化
test/boot.integration.test.js  开机模板 + 快速创建的 HTTP 集成测试
test/mock-api.js            可变演示数据与 Mock API（含 SSH 密钥 / 实例创建 / 防火墙）
test/core.test.js           原有核心逻辑测试
test/tickets.integration.test.js  工单接口完整 HTTP 集成测试
test/demo-accounts.json     Mock 三账号演示 Token（仅本地演示）
docs/boot-template-quick-create-design.md  已审批设计基线 + 实现状态与取舍
mockups/boot-templates/     静态设计稿（可离线打开；不是实际程序运行所需）
docs/screenshots/           实机截图
docs/verification/          浏览器测试记录
```

## 设计稿与实现的关系

[开机模板与快速创建主机 · 设计方案](docs/boot-template-quick-create-design.md) 与 [mockups/boot-templates](mockups/boot-templates/) 是审批时的视觉与交互基线：左侧三步 + 右侧确认清单、开机数量在右侧独立一行、模板编辑页左右分栏、开机队列五阶段等都在实际页面中实现。文档顶部和末尾已补充「已实现」状态、实际范围取舍与文件入口；静态稿保留用于离线对照，不参与运行时。

![LUMEN 登录页](docs/screenshots/01-login.png)
