# Linode Console · LUMEN

一个可独立运行的**多账号 Linode 云控制面板**：在一个界面里管理云主机、负载均衡、块存储、Kubernetes、VPC、防火墙、Reserved IP、DNS 域名、镜像、SSH 公钥 / HTTPS 证书、账单与支持工单，并支持开机模板、快速创建与后台批量开机。

后端使用 Node.js 标准库，前端使用内置的 Vue 3；**无构建步骤、无 npm 运行依赖**，支持本机、内网与离线运行。

> 功能模块、每项功能的使用步骤、权限说明与界面截图已整理到 **[项目 Wiki](https://github.com/jiejiecn/linode-controlpanel/wiki)**。

## 功能模块

| 分组 | 使用文档 |
|---|---|
| 开始 | [部署与运行](https://github.com/jiejiecn/linode-controlpanel/wiki/Getting-Started) · [登录、账号与安全](https://github.com/jiejiecn/linode-controlpanel/wiki/Login-Accounts) · [概览](https://github.com/jiejiecn/linode-controlpanel/wiki/Overview) |
| 计算 | [云主机](https://github.com/jiejiecn/linode-controlpanel/wiki/Compute-Instances) · [开机模板与快速创建](https://github.com/jiejiecn/linode-controlpanel/wiki/Boot-Templates) · [镜像](https://github.com/jiejiecn/linode-controlpanel/wiki/Images) · [Kubernetes（LKE）](https://github.com/jiejiecn/linode-controlpanel/wiki/LKE) · [Kubernetes Explorer](https://github.com/jiejiecn/linode-controlpanel/wiki/Kubernetes-Explorer) · [置放群组](https://github.com/jiejiecn/linode-controlpanel/wiki/Placement-Groups) |
| 存储 | [块存储](https://github.com/jiejiecn/linode-controlpanel/wiki/Block-Storage) |
| 网络 | [负载均衡](https://github.com/jiejiecn/linode-controlpanel/wiki/NodeBalancers) · [VPC](https://github.com/jiejiecn/linode-controlpanel/wiki/VPC) · [防火墙](https://github.com/jiejiecn/linode-controlpanel/wiki/Firewalls) · [Reserved IP](https://github.com/jiejiecn/linode-controlpanel/wiki/Reserved-IPs) · [域名与 DNS](https://github.com/jiejiecn/linode-controlpanel/wiki/Domains) |
| 安全 | [凭据中心](https://github.com/jiejiecn/linode-controlpanel/wiki/Credentials) |
| 费用与日志 | [历史账单](https://github.com/jiejiecn/linode-controlpanel/wiki/Billing) · [流量使用](https://github.com/jiejiecn/linode-controlpanel/wiki/Transfer) · [操作日志与维护日志](https://github.com/jiejiecn/linode-controlpanel/wiki/Activity-and-Maintenance) |
| 支持 | [支持工单](https://github.com/jiejiecn/linode-controlpanel/wiki/Support-Tickets) |

开发者文档见 Wiki 的 [开发与测试](https://github.com/jiejiecn/linode-controlpanel/wiki/Development)。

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
3. 两步验证默认关闭；需要时把 `server/config.json` 中的 `security.require2fa` 改为 `true` 并重启服务。

登录账号、密码、TOTP 与账号管理详情见 [登录、账号与安全](https://github.com/jiejiecn/linode-controlpanel/wiki/Login-Accounts)。

### 部署配置

| 变量 | 作用 |
|---|---|
| `PORT` / `HOST` | 面板监听端口和地址，默认 `127.0.0.1:8080` |
| `DATA_FILE` | Token 数据文件，默认 `server/data/tokens.json`；模板、任务、凭据等运行数据默认在该文件同目录 |
| `AUTH_FILE` | 管理员哈希 / 会话密钥文件，默认 `DATA_FILE` 同目录的 `auth.json` |
| `PANEL_USER` / `PANEL_PASSWORD` | 预设管理员账号，优先于 `auth.json`；此时网页端不能修改密码 |
| `PANEL_CONFIG_FILE` | 可选，覆盖配置文件路径，默认 `server/config.json` |
| `LINODE_API_URL` | 仅用于切换 Mock / 其他 API 基址；不设置时请求 Linode 官方 API |

完整的开机、凭据与 Mock 环境变量，以及备份、数据文件说明，见 [部署与运行](https://github.com/jiejiecn/linode-controlpanel/wiki/Getting-Started)。

### 公网访问与数据安全

- 默认只监听本机。需要从其他机器访问时，建议设置 `HOST=0.0.0.0` 并放在 **HTTPS 反向代理**之后，将 `X-Forwarded-Proto: https` 传给面板（登录 Cookie 会自动加 `Secure`）。
- 反向代理需要保留原始 `Host` 和同源 `Origin`，否则写操作的 Origin 校验可能失败。
- `server/data/` 下保存 Token（明文）、登录配置、加密密钥和任务数据，已在 `.gitignore` 中；**不要提交到 Git**，迁移前请备份整个目录。
- 即使面板自带登录，也请只部署在可信网络或主机上；公网使用时建议开启 TOTP 两步验证。

## 本地演示与测试

```bash
npm test
```

测试使用内置的假 Linode API，不会访问真实账号。需要不接触真实账号体验完整界面时，可按 [用自带 Mock API 本地演示](https://github.com/jiejiecn/linode-controlpanel/wiki/Getting-Started#用自带-mock-api-本地演示) 启动 Mock 与面板。

更多测试命令、代码结构、Mock 规则和设计文档索引见 [开发与测试](https://github.com/jiejiecn/linode-controlpanel/wiki/Development)。
