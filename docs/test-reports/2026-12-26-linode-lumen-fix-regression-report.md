# LUMEN 真实环境修复与全量回归报告

| 项目 | 内容 |
|---|---|
| 文档版本 | v1.0（修复轮终稿） |
| 日期 | 2026-12-26（UTC；本地为 2026-12-25 深夜至 12-26 凌晨） |
| 对应初测 | [2026-12-26-linode-lumen-real-e2e-test-report.md](2026-12-26-linode-lumen-real-e2e-test-report.md) |
| 对应初测计划 | [2026-12-26-linode-lumen-real-e2e-test-plan.md](../test-plans/2026-12-26-linode-lumen-real-e2e-test-plan.md) |
| 对应修改指南 | [2026-12-26-linode-lumen-modification-guide.md](2026-12-26-linode-lumen-modification-guide.md) |
| 代码基线 | `main` @ `0f35a1ded70c862971db3cce0d0a0a44b850c66d`（未提交测试改动之上继续修复，未创建 commit） |
| 测试区域 | Linode `sg-sin-2`（Singapore 2） |
| 修复范围 | D-01 ～ D-09 全部 9 项；自动化回归；真实环境回归 |
| 回归证据 | [evidence/regression-20261226/README.md](evidence/regression-20261226/README.md) |

> **结论：初测发现的 9 项问题（P0 3 项、P1 3 项、P2 3 项）均已完成代码修复，并在真实 Linode 环境中完成回归验证；本轮未发现原问题残留。**  
> 主链路中原本被 D-01 阻断的“项目自身创建 NodeBalancer（VPC 后端 + 平台证书）”已通过真实 UI 完成；VPC 创建、NodeBalancer 证书轮换、Service TLS UI、PVC UI 创建/删除、LKE 版本误报、凭据使用量统计等均有真实环境证据。自动化测试 **108 / 108 pass**；真实环境回归 **32 项检查（R-01～R-32）全部通过**。

## 1. 修复与回归摘要

### 1.1 核心变化

| 领域 | 初测结果 | 修复后真实回归 |
|---|---|---|
| VPC 私网 IP 解析（D-01） | `privateIPv4=null`；NodeBalancer 预检阻断；impact 漏 NB | 主主机解析为 `10.42.0.2`；新主机 BootJob 写入 `privateIPv4=10.42.0.3`；impact 返回 2 条 NB 节点；实例详情显示 VPC IP |
| NodeBalancer 创建（D-01 + D-02） | 预检 400，无法创建；补位使用官方 API | **UI 创建成功**：NB `#2808745`，`lumen-e2e-1226-nb-project`，443/80 监听、后端 `10.42.0.2:80`、VPC 预留 `10.42.0.248/30`；真实 HTTPS/HTTP 转发 200 |
| VPC 创建（D-03） | 无 UI、无 API，404 | VPC 列表页「新建 VPC」成功创建 `#961403` / 子网 `#1313444`（`10.43.0.0/24`）；列表/详情/拓扑一致 |
| LKE 版本误报（D-04） | `1.37.1` vs `1.37` 被标“待回收” | 真实集群显示“节点版本 v1.37.1 · 与控制平面一致”“全部节点池版本一致”；无回收提示 |
| Explorer PVC 创建（D-05） | 无创建 UI | UI 创建 `lumen-e2e-regression-pvc` → Bound；自动生成 PV `pvc-3f61b692f7544df5` 与 Volume `#20033850` |
| Service TLS / Secret（D-05） | 无 UI 写入口；Secret 只读 | UI 完成 `tls-secrets` POST（201）→ 当前 Service GET → PUT；生成 `lumen-e2e-tls-v2`，保留 80/443/nodePort/clusterIP/status；CCM 更新同一个 NB，TLS 443 实际切换为 v2 |
| PVC 删除（D-06） | 405 | UI 删除 200；BFF GET 404；PV 与自动生成的 Volume 均被清理；原有 PVC/Volume 不受影响 |
| 凭据使用量/引用（D-07） | 删除主机后仍显示 2 台；证书引用 0 vs 实际 2 个监听 | SSH 使用量随真实实例刷新为 2→1；证书引用识别 3 个 HTTPS 监听（平台记录 1 + CCM/外部 2），旧版本有明确标记；引用删除保护生效 |
| 防火墙编辑文案（D-08） | 真实账号显示“本地 Mock 演示账号” | 已移除；footer 改为真实 API 说明；真实设备列表显示 2 台（回归主机删除前） |
| Dashboard 空 URL（D-09） | 空 URL 仍可点击，打开空白页 | 详情/访问页/Explorer 均校验绝对 http(s) URL；空 URL 时按钮禁用并显示原因；不会预开 `about:blank` |

### 1.2 数据与合规

- **自动化测试**：`node --test`（package.json `test` 脚本）**108 tests / 108 pass / 0 fail**；基线为 59/59（另 LKE 集成 1/1）。
- **真实环境回归**：32 项检查全部通过；无 console error、page error、HTTP 失败。
- **保留资源变化**：新增 VPC/子网 1 套（免费）、项目 NodeBalancer 1 个（+$10/月）；月费估算由约 **$74/月 → 约 $84/月**；回归中创建的一次性主机、一次性 PVC/PV/Volume 已清理（详见 §5）。
- **初测保留资源**：本轮未删除任何初测保留的云资源；初测的一次性主机 `lumen-e2e-1226-del` 仍是此前唯一删除项。本轮临时主机 `lumen-e2e-1226-fix` 与一次性 PVC/PV/Volume 为回归专用并在验证后清理。
- **工单**：未创建、回复、修改工单。回归期间官方事件从 55 增至 76，无 `ticket`/`support` 动作；工单仍为 8 张 closed。
- **源代码**：本轮按用户要求修改源码并更新测试；未创建 Git commit。最终 `git diff --stat`：25 files changed, 1833 insertions(+), 123 deletions(-)（包含测试前已有的 9 个防火墙相关改动）；当前 `git diff --binary` 文件 SHA-256 见 `33-git-integrity-regression.txt`。

## 2. D-01 ～ D-09 修复状态

| 编号 | 初测问题 | 修复要点 | 自动化覆盖 | 真实回归证据 | 状态 |
|---|---|---|---|---|---|
| **D-01** P0 | API IP 形状变化导致 VPC 私网 IP 丢失、NB 阻断、impact 漏报 | 新增 `normalizeInstanceIps`（对象/旧数组兼容，取 active VPC IP）；boot、options、preflight、impact、实例详情统一使用；自动选节点优先同子网 VPC 主机 | `instance-network.test.js`、`boot.integration.test.js`、`credentials.integration.test.js`（options/detail/impact/BootJob） | `01`、`02`、`05`、`06`、`09`、`fix-04` | **已修复并实测通过** |
| **D-02** P0 | NB 创建请求不符合 v4.215.0（缺 `vpcs`/内联 configs+nodes/`subnet_id`） | 创建前获取 VPC 子网与已用范围，按 `/30` 分配 `ipv4_range`；单请求提交 `vpcs` + `configs[].nodes`；VPC 节点带 `subnet_id`；同 VPC 子网/旧私网混用明确拒绝；证书更新仍支持 | `credentials.integration.test.js` 断言 `resolved.vpc`、`vpcs`、节点地址、配置、证书指纹；`instance-network.test.js` | `09`～`16`、`26`、`28`、`fix-06` | **已修复并真实 UI/API 通过** |
| **D-03** P0 | 无 VPC 创建 UI/API，OAuth scope 未覆盖 | 新增 `server/vpcs.js`（严格校验+官方 `POST /vpcs`）；新增 `POST /api/vpcs`、`/api/vpc-options`；VPC 页新建 Modal；`SCOPE_KEYS` 加 `vpc`，`SCOPE_OF` 同步；生产 Token 不发布 `vpc` 时按 `linodes` 回退（显式 vpc 优先） | `vpcs-helpers.test.js`（18 项）、`vpcs.integration.test.js`（含只读 403/重名/重叠/默认范围、生产形 scope header） | `04`、`fix-01`、`fix-02` | **已修复并真实 UI 创建成功** |
| **D-04** P1 | LKE 节点池 patch 版本被当旧版本，误标“待回收” | 新增 `web/lke-version.js`：只按 major.minor 比较；仅节点池 minor 低于控制平面才提示；mixed/空值不误报；节点池版本展示/混合标记统一 | `lke-version.test.js`（8 项，含旧 minor 仍告警、mixed、非法值） | `fix-04`、R-19 | **已修复并实测通过** |
| **D-05** P1 | 无 PVC 创建 UI；无 Service TLS/Secret 写 UI；集群无 default SC 需显式选 | 新增 PVC 创建表单（动态 StorageClass、显式必选、命名空间/容量/访问模式、YAML 预览）；新增 Service「配置 TLS」弹窗（选择平台证书、TLS Secret 名称、保留现有端口/注解，两步 POST Secret→PUT Service）；新增窄口 `POST /api/kube/:a/:c/tls-secrets` 与安全 `upsertTlsSecret` | `kube-secret.test.js`（9 项）、`kube-ui.test.js`（9 项）、`lke.integration.test.js`（PVC 创建/删除、错误证书 400） | `17`、`19`、`20`、`21`、`22`、`fix-07` | **已修复并真实 UI/K8s/CCM 通过** |
| **D-06** P1 | PVC 删除 405（allow-list 用了复数） | `server/kube.js` 删除允许列表改为 canonical `pvc`，并兼容 `persistentvolumeclaims` / `pv` 别名 | `kube-secret.test.js`（pvc 删除、别名、404）；`lke.integration.test.js` | `18`、R-23 | **已修复并真实 UI 删除成功** |
| **D-07** P2 | 凭据使用量/引用与真实资源不一致 | SSH：`boot.refreshCredentialUsage` 以真实实例过滤历史 BootJob；证书：`certificateSslFingerprints` + `externalCertificateRefs` 按 SHA-1 核对平台记录之外的 CCM/外部 HTTPS 监听（含旧版本识别与只读提示）；删除保护一并考虑外部引用 | `credentials.integration.test.js`（删除主机后 usage、外部监听、删除保护）；`lke-version.test.js` 不涉及 | `23`、`24`、`29`、`fix-08`、`fix-09`、`fix-09b`、`fix-08` | **已修复并实测通过** |
| **D-08** P2 | 防火墙编辑页仍显示 Mock 文案 | footer 改为真实 API 说明；无“Mock 演示”字样 | `lke-version.test.js` 静态回归 | `fix-05`、R-26 | **已修复并实测通过** |
| **D-09** P2 | 空 Dashboard URL 仍可点击 | `normalizeDashboardUrl` 白名单 http(s)；LKE 列表/详情/访问页/Explorer 均校验；空 URL 禁用、说明并可重新检查；不再预开空白页 | `lke-version.test.js`（URL 白名单、门控）；`kube-ui.test.js`（Explorer） | `fix-03`、R-20 | **已修复并实测通过**；上游仍返回空 URL（非平台缺陷） |

## 3. 关键修复实现说明

### 3.1 D-01：实例网络信息统一解析

- `server/linode.js` 新增 `normalizeInstanceIps(payload)`：当前对象响应从 `ipv4.public` / `ipv4.private` / `ipv4.vpc[]` 取值，VPC 列表优先 active 项；兼容旧数组。
- `server/boot.js` 的 `fetchInstanceIps` 改用对象响应；VPC 接口晚于实例 running 生效时短重试；`network` 步骤写入真实 `privateIPv4`。
- `server/loadbalancers.js` 对 options、preflight 批量读取 `/linode/instances/{id}/ips`，返回 `privateIPv4`、`vpcId`、`subnetId`；`resolveVpcPlan` 校验后端节点属于同一 VPC 子网，并从 `/vpcs/{id}` + `/vpcs/{id}/ips` 计算已用网段。
- `server/index.js` 的实例详情和 destroy impact 也读取并合并 VPC IP；impact 用公网/VPC/旧私网地址全集匹配 NB 节点。
- `web/views/loadbalancer-create.js` 的自动选节点优先 `vpcId`+`subnetId` 主机，避免把旧私网 LKE 节点与 VPC 主机混选造成预检失败；UI 仍允许手工增减节点。

### 3.2 D-02：NodeBalancer v4.215.0 创建编排

- `findFreeSlash30(subnetCidr, usedRanges, usedAddresses)`：避免子网网络/广播、已用主机地址、已有 NB range；返回当前可用 `/30`。
- 创建请求改为一次提交：
  - 顶层 `vpcs: [{ subnet_id, ipv4_range }]`（VPC 后端）；
  - `configs: [{ protocol:'https', ssl_cert, ssl_key, nodes:[...] }, { protocol:'http', nodes:[...] }]`；
  - 每个节点 `label/address/weight/mode`，VPC 节点追加 `subnet_id`。
- 保留原有幂等键、证书解密、失败回滚 NB、记录平台 LB 台账、证书版本确认切换（`applyCertificate`）与 HTTPS 证书更新流程。
- 真实回归使用的分配值为 `10.42.0.248/30`（旧 NB 占 `10.42.0.240/30`，主机 `10.42.0.2`）。

### 3.3 D-03：VPC 创建

- 新增 `server/vpcs.js`：label/description/region、1–4 个子网、RFC1918、默认 VPC 范围、保留 `192.168.128.0/17`、子网不重叠、子网名唯一、严格 CIDR（网络地址、/1–/29）等校验；错误保留官方 reason。
- VPC label 与子网 label 均按当前官方限制收紧为 ASCII 字母/数字/连字符、首尾字母数字、禁止 `--`。
- 账号 scope 校验支持显式 `vpc:read_write` / `vpc:read_only`；只读 `vpc:read_only` 会得到 403。
- **生产兼容性**：上线探测发现当前 4 个生产账号的 `X-OAuth-Scopes` header 都不包含 `vpc` 条目（但 `GET /vpcs` 实测均为 200）；因此 `parseScopes`/`scopeAllows` 在缺少 vpc 条目或 vpc 为 `none` 时回退到 `linodes` 权限，显式 `vpc:*` 仍优先；`canWrite` 与 `accountHealth` 同步处理。mock 的普通 Token header 也改为不发布 vpc，以覆盖此生产形态。
- `web/views/vpcs.js` 增加页头「新建 VPC」按钮与 Modal（账号单选卡、名称、支持 VPCs 的区域、描述、1–4 个子网、客户端校验、服务端错误保留表单）；成功后刷新列表并 toast，可点击「查看 VPC」进详情。

### 3.4 D-04 / D-09：LKE 版本与 Dashboard

- `web/lke-version.js`：`parseK8sVersion`、`compareK8sMinor`、`isPoolVersionOutdated`（只比较 minor）、`normalizeDashboardUrl`。
- `web/views/lke.js`：节点池“待回收”与列表 badge 均改走 minor 比较；显示“节点版本 v1.37.1 · 与控制平面一致”；mixed 给“版本混合”提示而非回收；Dashboard 列表/详情/访问页先取 URL 并校验，空/非法时禁用并显示原因、可重新检查。
- `web/views/lke-explorer.js` 的 `openDashboard` 同样只接受绝对 http(s) URL；空 URL 仅 toast，不预开 `about:blank`。
- `server/index.js` 仍按官方返回转发 Dashboard（上游当前返回 `{url:""}`，不由前端伪造），这是边界处理而非上游修复。

### 3.5 D-05 / D-06：Explorer PVC 与 Service TLS

- `server/kube.js`：
  - `deleteResource` 允许列表使用 canonical `pvc`，并增加 `persistentvolumeclaims`/`pv` 别名；
  - 新增 `upsertTlsSecret(accountId, clusterId, namespace, name, certPem, keyPem)`：校验 namespace/name/PEM；先 GET；存在且为 TLS 时带 resourceVersion PUT，否则 POST；同名非 TLS、immutable 拒绝（409）；返回仅含元数据与 `dataKeys` 的安全对象，不返回 data/PEM；
  - `server/index.js` 新增 `POST /api/kube/:a/:c/tls-secrets?namespace=...`，从凭据服务解密证书后调用上述方法，路由放在通用 kube 分发之前。
- `web/views/lke-pvc-create.js`：PVC 创建页/表单，StorageClass 从 API 动态读取且不自动选，支持命名空间、名称、访问模式、容量、YAML 预览；提交 `POST .../pvc?namespace=...`。
- `web/views/lke-service-tls.js`：现有 LoadBalancer Service 的 TLS 配置弹窗；选择平台证书、Secret 名称、保留现有 443/端口/注解；先 POST Secret 再 GET 最新 Service 并 PUT，不删除/重建 Service 或 NodeBalancer；不向浏览器传私钥。
- `web/views/lke-explorer.js` 增加「创建 PVC」按钮、「配置 TLS」行内入口与菜单入口；同步更新 Secret 提示文案（仅 Service TLS 流程可写 TLS Secret，不提供任意 Secret 编辑）。

### 3.6 D-07：凭据使用量与证书引用

- SSH：`boot.refreshCredentialUsage()` 用 `/linode/instances`（`cache:false`）的现存 ID 过滤历史 BootJob；`GET /api/credentials` 与删除 SSH 公钥前刷新；主机销毁后不再计入。
- 证书：`server/credentials.js` 提供每个证书当前与历史版本的叶证书 SHA-1；`server/loadbalancers.js` 的 `externalCertificateRefs` 实时读取所有账号 NB/config（`cache:false`），与配置的 `ssl_fingerprint` 匹配；`server/index.js` 在凭据视图中合并平台 LB 记录与外部/CCM 引用，并重算 `stats.tls.lbRefs` / `resourceRefs`；删除证书前也考虑外部引用。
- `web/views/credentials.js` 对外部/CCM 引用显示只读标记；旧版本显示 `外部/CCM vN`；不会错误提供“更新监听”按钮。

## 4. 真实环境回归结果（R-01 ～ R-32）

所有证据在 [evidence/regression-20261226/](evidence/regression-20261226/README.md)，文件名如下表。账号邮箱、用户名、真实测试出口 IP 已脱敏。

| 编号 | 回归检查 | 实测结果 | 证据 |
|---|---|---|---|
| R-01 | D-01 options 识别 VPC 私网 IP | 主主机 `114853875` → `10.42.0.2`、`vpcId=961245`、`subnetId=1313274`；另 2 台 LKE 节点返回旧私网 IP 且 `vpcId=null`；`errors=[]` | `01-nodebalancer-options-fixed.json` |
| R-02 | D-01 实例详情显示 VPC IP | 详情 `ipv4=[172.236.143.26, 10.42.0.2]`，`network.vpcIPv4=10.42.0.2` | `02-instance-detail-fixed.json` |
| R-03 | D-01 impact 不再漏 NB | 返回主主机 2 条 NB 节点（`lumen-e2e-1226-nb-edge` :443/:80，`10.42.0.2:80`）；`ipv4` 含 VPC IP | `02-instance-impact-fixed.json` |
| R-04 | D-01 新建 BootJob 的 VPC 私网 IP | 一次性主机 `lumen-e2e-1226-fix`（`#114859136`）由 BootJob `boot_dbdd…` 创建；112s 完成；`privateIPv4=10.42.0.3`，`publicIPv4=172.237.95.230`，`firewallAttached=true` | `05-boot-job-completed.json` |
| R-05 | 平台 SSH 公钥自动注入 | 仅使用本地私钥真实 SSH root 成功；`authorized_keys` 1 行，注释 `lumen-e2e-1226`；`cloud-init status: done`；`nginx=active`；VPC 接口 `eth1 10.42.0.3/24` | `06-ssh-verification.txt`、`08-ssh-after-reboot.txt` |
| R-06 | 云主机关机 / 开机 / 重启 | `running → shutting_down → offline`；`offline → booting → running`；`running → rebooting → running`；重启后再次 SSH 成功、nginx active、公钥 1 行 | `07-host-lifecycle.json`、`08-ssh-after-reboot.txt` |
| R-07 | 一次性主机 UI 删除与防火墙释放 | 输入全名确认；列表 4→3，官方实例 404；防火墙设备从 2→1；原有主主机与 LKE 节点未受影响 | `24-after-host-delete-readback.json`、R-25/`fix-10` |
| R-08 | D-01/D-02 NodeBalancer preflight | UI「READY TO CREATE」；`ok=true`、`errors=[]`；1 个 VPC 节点；`vpc.ipv4Range=10.42.0.248/30`；证书有效 | `09-nodebalancer-preflight-fixed.json`、`fix-06-nb-preflight-ready.png` |
| R-09 | 项目自身创建 NodeBalancer | UI 提交成功（HTTP 201），列表 2→3；`#2808745` `lumen-e2e-1226-nb-project`，IP `104.64.223.107`；生成 `lb-records` 记录 | `10-project-nb-created-official.json`、`10-project-nb-list-readback.json` |
| R-10 | NB 创建结果字段 | 443 HTTPS + 80 HTTP 两配置；两节点均 `10.42.0.2:80`；VPC 保留 `10.42.0.248/30`；`nodes_status` 最终 1/1 UP | `10-project-nb-created-official.json`、`11-project-nb-configs-up.json` |
| R-11 | NB 管理（标签 / 连接限速） | 面板 PUT `client_conn_throttle=7`；官方回读 label 与 throttle 一致 | `13-project-nb-manage.json` |
| R-12 | 真实 HTTPS 反向代理（v1） | `https://104-64-223-107.sslip.io/api/...` 经新 NB → nginx → echo 返回 200；TLS 1.3；证书 SHA-1 `6D:DE:…:CD:25`、serial `…:F2:77` 与上传叶证书一致；`xff` 含测试出口 IP 占位值 + `10.42.0.248`，`xfp=https`，Host/自定义头正确 | `12-project-nb-https-v1.json` |
| R-13 | 真实 HTTP 反向代理（v1） | `http://104-64-223-107.sslip.io/api/...` 200；`xfp=http`，`xff` 含 `10.42.0.248`，自定义头透传 | `12-project-nb-http-v1.json` |
| R-14 | 证书库替换 v2 并应用 | 替换生成 v2（serial `…:F2:78`，SHA-1 `AE:8A:…:FC:E8`）；替换后 3 个监听 `versionMatch=false`；对项目 NB 执行“更新监听”后 record v2、配置 `ssl_fingerprint=AE:8A:…` | `14-cert-replaced-v2.json`、`14-cert-usage-after-replace.json`、`15-cert-applied-to-project-nb.json` |
| R-15 | 项目 NB 实际服务 v2 | 配置立即变化；数据面约 38s 后切换；TLS 1.3、证书 SHA-1/serial 与 leaf2 一致；反向代理仍 200 | `16-project-nb-https-v2.json`、`15-cert-applied-to-project-nb.json` |
| R-16 | D-05 Service TLS UI → CCM 更新 | UI 先 POST `tls-secrets`（201），再 GET Service、PUT Service（200）；`lumen-e2e-tls-v2` 创建；Service 保留原端口/nodePort/clusterIP/外部 IP，仅更新 TLS 注解；CCM NB `#2808530` 配置 v2，随后数据面实际提供 v2 证书（HTTPS 200） | `19-service-tls-ui-applied.json`、`20-service-tls-secret-verified.json`、`21-ccm-nb-updated-v2.json`、`22-ccm-https-serves-v2.json` |
| R-17 | 三个 HTTPS 监听均到 v2 | 项目 NB / CCM NB / 外部 fallback NB 均验证服务 v2（fallback 通过官方 API 手动更新，见 §7）；最终证书引用 3/3 为 `versionMatch=true` | `26-fallback-nb-cert-refreshed.json`、`28-fallback-nb-https-v2.json`、`29-credentials-final.json`、`35-final-health-after-regression.json` |
| R-18 | D-03 VPC 创建 UI 与回读 | 列表 1→2；`#961403` `lumen-e2e-1226-vpc-ui`，`sg-sin-2`，子网 `#1313444` `lumen-e2e-1226-net-ui` `10.43.0.0/24`；详情/拓扑/空主机正常；默认允许网段 3 条 | `04-vpc-created-readback.json`、`fix-01`、`fix-02` |
| R-19 | D-04 版本误报修复 | 集群 `#791334` v1.37，节点 v1.37.1：页面显示“与控制平面一致”“全部节点池版本一致”，无“待回收”/回收 CTA | `fix-04-lke-version-synced.png` |
| R-20 | D-09 空 Dashboard URL | 详情页/访问页 Dashboard 按钮 `disabled=true`，title 为“当前集群未返回 Dashboard 地址，可稍后重试”；访问页显示“Dashboard 暂不可用：当前集群未返回 Dashboard 地址。重新检查”；未打开空白页 | `fix-03-lke-access-dashboard-disabled.png`、`fix-04-lke-version-synced.png` |
| R-21 | D-05 PVC 创建 UI → 自动 Volume | `default/lumen-e2e-regression-pvc`（10Gi RWO，`linode-block-storage` Delete）→ Bound；PV `pvc-3f61b692f7544df5`；自动创建 Volume `#20033850`（10Gi, active, unattached） | `17-pvc-created-bound.json` |
| R-22 | D-05 Service TLS UI / Secret 内容 | 弹窗默认选中 v2 证书；新 Secret `lumen-e2e-tls-v2` 为 `kubernetes.io/tls`，data 键 `tls.crt`/`tls.key`；私钥与 v2 证书匹配；API/Explorer 响应不含 data/PEM | `19-service-tls-ui-applied.json`、`20-service-tls-secret-verified.json`、`fix-07-service-tls-modal.png` |
| R-23 | D-06 PVC UI 删除 → PV/Volume 清理 | 行菜单 → 确认框 → 删除 200；BFF GET 404；PV 消失、Volume `#20033850` 消失；原有 `lumen-e2e-data` 与 Volume `#20032700` 保持 Bound/active | `18-pvc-deleted-volume-cleaned.json`、`31-final-k8s-state.json` |
| R-24 | D-07 SSH 使用量随实例刷新 | 删除一次性主机前：`hosts=2`、模板 `1`、total `3`；删除后刷新：`hosts=1`、模板 `1`、total `2`；`resourceRefs 6→5`；主机列表 4→3 | `23-credentials-usage-before-host-delete.json`、`24-after-host-delete-readback.json`、`29-credentials-final.json`、`fix-08-credentials-ssh-usage.png`（删除前） |
| R-25 | D-07 证书引用与外部监听 | 初测后基线 2 个外部 HTTPS 监听已被识别；项目 NB 创建后 3 个引用；替换 v2 后均正确标记不匹配；旧版本外部 fallback 显示 `外部/CCM v1`；更新完成/fallback 更新后 3/3 `versionMatch=true`；删除保护有效 | `14-cert-usage-after-replace.json`、`23`、`29`、`fix-09-certificate-usage-detail.png`（旧版本过渡）、`fix-09b-certificate-usage-final.png` |
| R-26 | D-08 防火墙文案与设备 | 编辑页无 Mock 文案；footer 显示真实 API 说明；删除主机前设备 2 台；删除后仅主主机；无 console error | `fix-05-firewall-editor-no-mock.png`、`24-after-host-delete-readback.json` |
| R-27 | K8s Deployment 重启与日志 | 对 `default/lumen-e2e-web` 调用 restart：200；`restartedAt` 写入；新 Pod 替换旧 Pod 并 Running/Ready；日志可读；重启后 HTTPS 仍 200 且为 v2 | `25-k8s-deployment-restart.json`、`25b-k8s-after-restart-https.json` |
| R-28 | K8s Deployment 扩缩容 | `lumen-e2e-web` 1→2（2/2 available）→1（1/1 available），BFF 回读一致；HTTPS 仍 200 | `34-k8s-deployment-scale-roundtrip.json` |
| R-29 | LKE 节点池扩容回归 | 现有池 `1124289` 2→3：官方 count=3、3 节点 ready、实例 4 台；3→2：回到 2 ready、实例 3 台；BFF nodes 2 ready、CCM NB 80/443 `up=2/down=0` | `36-lke-pool-scale-up-3.json`、`37-lke-pool-scale-down-2.json`、`38-after-lke-pool-roundtrip-settled.json` |
| R-30 | UI 页面巡检 | 12 个主页面（概览、云主机、Kubernetes、LB、VPC、防火墙、块存储、凭据、历史账单、流量使用、操作日志、维护日志）全部加载；console/pageerror/http 失败均为 0 | `27-ui-page-sweep.json` |
| R-31 | 工单只读审计 | 未创建/回复/修改；官方事件 76 条中 ticket/support 动作 0；工单 8 张均为 closed（与初测一致） | `30-final-resource-inventory.json`、`35-final-health-after-regression.json` |
| R-32 | 最终资源健康与台账 | 3 实例 running；3 NB 所有监听 up；3 个 HTTPS 监听 v2；LKE ready；2/2 nodes Ready；1 Volume active/attached；现有 PVC/PV Bound；账号未出账 `$0.30` | `30-final-resource-inventory.json`、`31-final-k8s-state.json`、`35-final-health-after-regression.json` |

## 5. 自动化测试

### 5.1 结果

执行 `package.json` 的 `test` 脚本（Node v24.22.3）：

```text
tests 108
pass  108
fail  0
cancelled 0
skipped 0
```

完整输出：[`32-automated-tests-final.txt`](evidence/regression-20261226/32-automated-tests-final.txt)；生产 Token 无 `vpc` scope 的兼容性修复后复跑输出：[`39-automated-tests-after-scope-fix.txt`](evidence/regression-20261226/39-automated-tests-after-scope-fix.txt)（同为 108/108 pass）。初测基线为默认 59/59 + LKE 集成 1/1；本轮将 LKE 集成及新增测试纳入默认脚本。

### 5.2 新增/强化的测试

| 文件 | 覆盖 |
|---|---|
| `test/instance-network.test.js` | D-01 新对象/旧数组解析、active VPC 优先、`findFreeSlash30` 避开已用 range/地址/广播，异常 CIDR |
| `test/credentials.integration.test.js` | D-01 options/detail/impact；D-02 preflight 分配、`vpcs`/节点 `subnet_id`、证书指纹；D-07 SSH 删除后使用量、外部 HTTPS 监听引用/删除保护 |
| `test/vpcs-helpers.test.js` | D-03 标签/描述/区域/子网 CIDR/保留网段/重叠、服务错误映射、UI 静态契约，共 18 项 |
| `test/vpcs.integration.test.js` | 真实形状 mock 下 VPC 创建 201、list/detail、重复 label 官方 reason、非法 CIDR、只读 403、缺账号 404 |
| `test/lke-version.test.js` | D-04 版本比较（1.37.1 与 1.37、旧 minor、mixed、非法值）；D-09 URL 白名单/门控；D-08 文案回归；共 8 项 |
| `test/kube-secret.test.js` | D-05 `upsertTlsSecret` 创建/更新/resourceVersion/拒绝 Opaque 与 immutable/校验/scope；D-06 PVC + 别名删除；PVC 创建显式 StorageClass；共 9 项 |
| `test/kube-ui.test.js` | D-05 Service TLS 合并规则（端口/nodePort/状态保留）、UI 调用顺序、Secret 脱敏、PVC 创建 UI 静态与动态 SC；D-09 Explorer；9 项 |
| `test/lke.integration.test.js` | 追加 PVC 创建/删除 200→404、非法证书 400 且不产生 Secret、Secret 列表脱敏 |
| `test/core.test.js` | OAuth scopes 增加 `vpc` 解析/读写判断，以及 `vpc` 缺失/`none` 时回退 `linodes`、显式 vpc 优先 |
| `test/mock-api.js` / `test/mock-kube.js` | mock 升级为当前 API 形状：实例 `ipv4` 只含公网、`/ips` 对象含 VPC；NB inline configs/vpcs；VPC 创建；TLS Secret 写入/PVC 删除；SSL SHA-1 计算 |

### 5.3 测试缺口（如实记录）

- 浏览器层 UI 自动化是测试期间的 CDP 脚本与手工作物，未提交为仓库内长期 E2E 脚本；仓库内自动化以单元/集成与静态契约为准。
- 只读账号的真实 VPC 权限拒绝仅用 mock 集成测试验证；真实账号为 `*` scope，无法在不新建 Token 的情况下实测只读。
- 真实环境未新建第二套 LKE 集群或新的 LoadBalancer Service（会新增独立费用）；本轮使用既有资源重测节点池 2→3→2、Deployment 伸缩/重启、Service TLS 原地更新与 CCM 生效。

## 6. 保留资源、变更与费用

### 6.1 回归结束的保留资源（2026-12-26 08:41Z）

| 资源 | 状态 / 数量 |
|---|---|
| 云主机 | 3 台 running：主主机 `114853875`（`lumen-e2e-1226-rp`）+ LKE 节点 `114853786`、`114854109` |
| VPC / 子网 | 2 套：原 `961245`（子网 `1313274`，`10.42.0.0/24`）+ 新 `961403`（子网 `1313444`，`10.43.0.0/24`） |
| NodeBalancer | 3 个：`2808518`（fallback edge）、`2808530`（LKE CCM）、**新增 `2808745`**（项目创建，`104.64.223.107`，`10.42.0.248/30`） |
| LKE | 1 集群 `791334`（v1.37，非 HA）；节点池 `1124289` count=2，2/2 ready；kubelet `v1.37.1` |
| 块存储 | 1 Volume `20032700`，10 GiB，active，attached 到 `114854109`；PVC `lumen-e2e-data` Bound（`linode-block-storage-retain`） |
| 防火墙 | 1 个 `234414771`（规则 v2；临时主机删除后设备仅主主机 `114853875`） |
| K8s | 9 Deployments（其中 `lumen-e2e-web` 1/1、`lumen-e2e-data-user` 1/1）、4 Services（`lumen-e2e-web-svc` LoadBalancer 80/443，外部 IP `172.237.88.186`）、PVC 1、PV 1、TLS Secrets 2（`lumen-e2e-tls` v1 旧 Secret 保留未用；`lumen-e2e-tls-v2` 当前使用） |
| 凭据库 | 1 SSH 公钥（`lumen-e2e-1226-ed25519`）；1 证书（`Lumen E2E Wildcard 2026-12`，当前 v2，历史 v1 保留）；1 模板（v2） |
| 网络 | 3 个 NB 的 HTTPS 均已验证为当前 v2；VPC range：`2808518=10.42.0.240/30`，`2808745=10.42.0.248/30` |

### 6.2 本轮临时资源

| 资源 | 处理 | 结果 |
|---|---|---|
| 主机 `lumen-e2e-1226-fix`（`#114859136`，2026-12-26 创建） | 用于 D-01 BootJob/SSH/防火墙生命周期/删除/凭据使用量回归；测试完成后通过 UI 输入名称销毁 | 官方 404；防火墙设备移除；SSH usage 2→1；未保留计费 |
| PVC `lumen-e2e-regression-pvc`、PV `pvc-3f61b692f7544df5`、Volume `#20033850` | 用于 D-05/D-06 UI 创建→绑定→删除与自动回收回归 | PVC 404、PV 消失、Volume 消失；无残留 |
| 证书版本 v1 | 作为 v2 的历史版本保留在证书库；旧 Secret `lumen-e2e-tls` 保留 | 可回滚；不再有监听使用 v1（3 个 NB 已全部 v2） |

### 6.3 费用估算

- 初测保留资源约 **$74/月**；本轮新增项目 NodeBalancer `#2808745`（common，$10/月），VPC/子网免费，临时主机与 Volume 均删除，因此估算 **约 $84/月**（主主机 $5 + LKE 2×$24 + 3×NB $10 + 10Gi Volume $1；不含带宽超额/未预见的 HA 或 Premium）。最终以 Linode 账单为准。
- 账号 `balance_uninvoiced` 在 2026-12-26 08:38Z/08:41Z 查询为 **$0.30**（初测 07:28Z 为 $0.15）；`balance=$0.00`。

## 7. 设计边界、观察到的环境变化与限制

1. **外部/CCM HTTPS 监听是只读引用**：D-07 用 SHA-1 把平台记录之外的监听纳入引用统计并区分版本；平台不会自动更新外部/CCM 监听的证书，也不会显示更新按钮。回归中 `lumen-e2e-1226-nb-edge` 是初测用官方 API 创建的补位夹具；为验证证书库与实际监听版本一致，本轮最后通过官方 API 把该外部监听也更新到 v2（非平台记录），最终 3/3 监听为 v2。生产环境中由 CCM 或外部管理的监听仍需其所有者负责轮换。
2. **StorageClass 默认注解变化**：初测记录“两个 StorageClass 都无 default 注解”；本轮通过 BFF 与 `kubectl get storageclass` 均观察到 `linode-block-storage-retain` 带 `storageclass.kubernetes.io/is-default-class: "true"`（版本注解 `lke.linode.com/caplke-version: v1.37.4-2026-12b`）。这不是本轮代码修改产生的；新 PVC 表单仍强制显式选择 StorageClass，不依赖默认 SC，避免行为依赖集群默认值。
3. **NodeBalancer 单 VPC 子网限制**：一个 NodeBalancer 只能绑定一个 VPC 子网；预检会明确拒绝跨 VPC/跨子网混合，或 VPC 节点与旧私网节点混用。自动选节点已优先 VPC 节点，但若同子网有多台运行主机仍可能默认选前 2 台，需要用户按需取消（本轮 UI 中取消了临时主机，仅保留主主机）。
4. **Dashboard URL**：上游仍返回 `{"url":""}`；平台现在做禁用/解释/重试，不伪造 URL。这属于上游功能未开通，不是平台可修复的地址问题。
5. **刷新成本**：SSH 凭据刷新和证书外部引用核对都绕过缓存（`cache:false`），每次 `GET /api/credentials` 会读取真实实例与 NB/config；当前账号（3 实例/3 NB）延迟可接受，但账号/负载均衡数量很大时需要关注上游请求量。
6. **未重复的真实操作**：本轮未新建第二套 LKE 集群或新的 NodeBalancer Service；未重复初测的 8099 防火墙端口阻断实测（防火墙服务代码本轮未改，仅改编辑页文案；初测证据仍有效）；未重复新建 LKE 集群/初始扩缩容部署的完整创建流程，但重跑了节点池 2→3→2 与 Deployment 伸缩/重启。
7. **初测计划中非本轮修复范围**：工单、2FA、VPC 外的置放群组等不属于本轮修复目标；未产生工单写入。
8. **生产 Token 的 VPC scope 兼容性**：上线探测发现生产 4 个账号的 `X-OAuth-Scopes` 都不列 `vpc`，但 `GET /vpcs` 对 4 个账号均返回 200；若只按新增的 `vpc` key 硬判，会误伤 VPC 列表与创建入口。已改为缺失/`none` 时继承 `linodes` 级别，显式 `vpc:*` 仍优先；生产模板的普通 Token header 也不含 vpc，自动化与生产回读均已复验。

## 8. 证据索引

回归证据位于 [`evidence/regression-20261226/`](evidence/regression-20261226/README.md)，共：

- **42 个 JSON**（含最终资源清单、凭据、K8s 状态、NB 配置、TLS 实测、VPC/PVC/Service 回读、LKE 伸缩等）；
- **5 个文本**：SSH 注入验证、重启后 SSH 验证、自动化测试输出（初测轮）、scope 兼容修复后测试输出、Git diff 完整性记录；
- **11 张真实页面截图**：VPC 创建/详情、LKE 版本与 Dashboard、防火墙编辑页、NB 预检、Service TLS 弹窗、凭据使用量/证书引用（旧版本过渡与最终状态）、主机销毁确认；
- `_COPY_MANIFEST.txt`：脱敏与纳入/排除说明。

原始运行期数据（Token、私钥、PKI、kubeconfig、管理员密码等）仍只位于测试机系统 TEMP，未复制进仓库。回归证据对账号邮箱、用户名、真实测试出口 IP 做了脱敏；`fix-05` 截图中的测试 IP 已替换为文档保留地址 `203.0.113.82/32`。

## 9. 最终结论

- 初测的 **D-01～D-09 全部关闭**；没有已知原问题残留。
- 自动化测试 **108/108 pass**；真实环境回归 **32/32 项通过**；关键路径不再依赖补位：
  - 平台自身 UI 成功创建 VPC `#961403`；
  - 平台自身 UI 成功创建 NodeBalancer `#2808745`（VPC 后端 + 平台证书）；
  - 真实 HTTPS/HTTP 反向代理、证书轮换、CCM Service TLS 更新、PVC 创建/删除、LKE 版本显示、凭据使用量全部实测通过。
- 仍保留一些非缺陷边界（外部/CCM 监听只读、上游 Dashboard 空 URL、单 VPC 子网限制等），已在 §7 明示。后续若继续生产化，建议优先补长期浏览器 E2E、规模化的凭据刷新限流与外部监听轮换策略。
