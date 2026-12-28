# Linode Console · LUMEN

一个可独立运行的**多账号 Linode 云控制面板**：在一个界面里管理云主机、负载均衡、块存储、Kubernetes、VPC、防火墙、Reserved IP、DNS 域名、镜像、SSH 公钥 / HTTPS 证书、账单与支持工单，并支持开机模板、快速创建、后台批量开机，以及独立管理员登录和 TOTP 两步验证（2FA）。

后端使用 Node.js 标准库，前端使用内置的 Vue 3；**无构建步骤、无 npm 运行依赖**，支持本机、内网与离线运行。

> 功能模块、每项功能的使用步骤、权限说明与界面截图已整理到 **[项目 Wiki](https://github.com/jiejiecn/linode-controlpanel/wiki)**。

## 功能模块

| 分组 | 使用文档 |
|---|---|
| 开始 | [部署与运行](https://github.com/jiejiecn/linode-controlpanel/wiki/Getting-Started) · [登录、账号与安全](https://github.com/jiejiecn/linode-controlpanel/wiki/Login-Accounts) · [概览](https://github.com/jiejiecn/linode-controlpanel/wiki/Overview) |
| 计算 | [云主机](https://github.com/jiejiecn/linode-controlpanel/wiki/Compute-Instances) · [开机模板与快速创建](https://github.com/jiejiecn/linode-controlpanel/wiki/Boot-Templates) · [镜像](https://github.com/jiejiecn/linode-controlpanel/wiki/Images) · [Kubernetes（LKE）](https://github.com/jiejiecn/linode-controlpanel/wiki/LKE) · [Kubernetes Explorer](https://github.com/jiejiecn/linode-controlpanel/wiki/Kubernetes-Explorer) · [置放群组](https://github.com/jiejiecn/linode-controlpanel/wiki/Placement-Groups) |
| 存储 | [块存储](https://github.com/jiejiecn/linode-controlpanel/wiki/Block-Storage) |
| 网络 | [负载均衡](https://github.com/jiejiecn/linode-controlpanel/wiki/NodeBalancers) · [VPC](https://github.com/jiejiecn/linode-controlpanel/wiki/VPC) · [防火墙](https://github.com/jiejiecn/linode-controlpanel/wiki/Firewalls) · [Reserved IP](https://github.com/jiejiecn/linode-controlpanel/wiki/Reserved-IPs) · [域名与 DNS](https://github.com/jiejiecn/linode-controlpanel/wiki/Domains) |
| 安全 | [登录与两步验证（TOTP）](https://github.com/jiejiecn/linode-controlpanel/wiki/Login-Accounts#两步验证totp) · [凭据中心](https://github.com/jiejiecn/linode-controlpanel/wiki/Credentials) |
| 费用与日志 | [历史账单](https://github.com/jiejiecn/linode-controlpanel/wiki/Billing) · [流量使用](https://github.com/jiejiecn/linode-controlpanel/wiki/Transfer) · [操作日志与维护日志](https://github.com/jiejiecn/linode-controlpanel/wiki/Activity-and-Maintenance) |
| 支持 | [支持工单](https://github.com/jiejiecn/linode-controlpanel/wiki/Support-Tickets) |

开发者文档见 Wiki 的 [开发与测试](https://github.com/jiejiecn/linode-controlpanel/wiki/Development)。

## 界面语言

登录页和登录后的右上角均提供 **English / 中文** 切换链接。语言偏好保存在浏览器本地，登录、刷新或退出后仍会沿用；所有页面右下角展示 [项目 GitHub 仓库](https://github.com/jiejiecn/linode-controlpanel) 链接和 GitHub 图标。

英文界面使用 Linode Cloud Manager 的产品术语（Linodes、NodeBalancers、Volumes、Images、Placement Groups 等）。翻译词典位于 `web/i18n-en.js`，运行时本地化与动态文案规则位于 `web/i18n.js`，无需构建步骤，也不依赖外部翻译服务。

## 部署

环境要求：Node.js 18+，现代浏览器。无需 `npm install`。

```bash
git clone https://github.com/jiejiecn/linode-controlpanel.git
cd linode-controlpanel
node server/index.js        # 默认 http://127.0.0.1:8080，可用 PORT / HOST 修改
```

### 首次使用

1. 打开面板，按提示初始化管理员账号并登录。首次从其他机器访问时，需要填写服务端启动控制台打印的**初始化码**。也可以用 `PANEL_USER` / `PANEL_PASSWORD` 预设管理员。
2. 登录后点击右上角 **添加账号**，粘贴 Linode Personal Access Token；建议按需授予权限，完整 scope 对照见 [权限速查](https://github.com/jiejiecn/linode-controlpanel/wiki/Login-Accounts#权限速查)。
3. 两步验证（TOTP）默认关闭；需要时把 `server/config.json` 中的 `security.require2fa` 改为 `true` 并重启服务。开启后首次登录会进入绑定向导，扫码绑定身份验证器，并保存 10 个一次性恢复码。

登录账号、密码、TOTP 与账号管理详情见 [登录、账号与安全](https://github.com/jiejiecn/linode-controlpanel/wiki/Login-Accounts)。

### 两步验证（2FA）

面板内置基于 TOTP 的两步验证，默认关闭。开启后，登录由「用户名 + 密码」变为「用户名 + 密码 + 6 位动态码（或一次性恢复码）」。

1. 把 `server/config.json`（或 `PANEL_CONFIG_FILE` 指定的配置文件）中的 `security.require2fa` 改为 `true`，重启服务。
2. 首次用管理员密码登录后会进入绑定向导：用 Google Authenticator、Microsoft Authenticator 等 TOTP App 扫描二维码或手动输入密钥，再输入 App 当前显示的 6 位动态码。
3. 绑定完成后会生成 **10 个一次性恢复码**；请离线妥善保存。之后每次登录都需输入 TOTP 动态码，无法获取动态码时可使用一个恢复码代替。
4. 把 `security.require2fa` 改回 `false` 并重启即可恢复仅密码登录；已有 TOTP 密钥与恢复码不会被删除，再次开启后可继续使用。

安全细节：

- 动态码每 30 秒更新且只能使用一次，允许 ±1 个时间步的时钟偏差；连续 5 次第二步验证失败会暂停验证 5 分钟。
- TOTP 密钥使用 AES-256-GCM 加密后保存在 `auth.json`，恢复码只保存 HMAC-SHA256 哈希，使用后立即失效。
- 开启开关会使此前仅凭密码签发的旧会话失效；当前 2FA 面向唯一的管理员账号，不包含多用户 RBAC。

### 部署配置

| 变量 | 作用 |
|---|---|
| `PORT` / `HOST` | 面板监听端口和地址，默认 `127.0.0.1:8080` |
| `DATA_FILE` | Token 数据文件，默认 `server/data/tokens.json`；模板、任务、凭据等运行数据默认在该文件同目录 |
| `AUTH_FILE` | 管理员密码哈希、会话密钥，以及启用 2FA 后的加密 TOTP 密钥与恢复码哈希，默认 `DATA_FILE` 同目录的 `auth.json` |
| `PANEL_USER` / `PANEL_PASSWORD` | 预设管理员账号，优先于 `auth.json`；此时网页端不能修改密码 |
| `PANEL_CONFIG_FILE` | 可选，覆盖配置文件路径，默认 `server/config.json`；其中的 `security.require2fa` 控制是否启用 TOTP 两步验证（默认 `false`） |
| `LINODE_API_URL` | 仅用于切换 Mock / 其他 API 基址；不设置时请求 Linode 官方 API |

完整的开机、凭据与 Mock 环境变量，以及备份、数据文件说明，见 [部署与运行](https://github.com/jiejiecn/linode-controlpanel/wiki/Getting-Started)。

### 公网访问与数据安全

- 默认只监听本机。需要从其他机器访问时，建议设置 `HOST=0.0.0.0` 并放在 **HTTPS 反向代理**之后，将 `X-Forwarded-Proto: https` 传给面板（登录 Cookie 会自动加 `Secure`）。
- 反向代理需要保留原始 `Host` 和同源 `Origin`，否则写操作的 Origin 校验可能失败。
- `server/data/` 下保存 Token（明文）、登录配置、加密密钥和任务数据，已在 `.gitignore` 中；**不要提交到 Git**，迁移前请备份整个目录。
- 即使面板自带登录，也请只部署在可信网络或主机上；公网使用时建议开启 [TOTP 两步验证](https://github.com/jiejiecn/linode-controlpanel/wiki/Login-Accounts#两步验证totp)。

## 本地演示与测试

```bash
npm test
```

测试使用内置的假 Linode API，不会访问真实账号。需要不接触真实账号体验完整界面时，可按 [用自带 Mock API 本地演示](https://github.com/jiejiecn/linode-controlpanel/wiki/Getting-Started#用自带-mock-api-本地演示) 启动 Mock 与面板。

更多测试命令、代码结构、Mock 规则和设计文档索引见 [开发与测试](https://github.com/jiejiecn/linode-controlpanel/wiki/Development)。
