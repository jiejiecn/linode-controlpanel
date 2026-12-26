# Linode Console · LUMEN 真实环境全链路测试报告

| 项目 | 内容 |
|---|---|
| 报告版本 | v1.0（终稿） |
| 测试日期 | 2026-12-26（UTC）；本地执行时间为 2026-12-25 深夜 |
| 被测项目 | `C:\Project\Linode\linode-lumen` — Linode Console · LUMEN v2.1.0 |
| 代码基线 | `main` @ `0f35a1ded70c862971db3cce0d0a0a44b850c66d`（含测试前已存在的防火墙未提交改动） |
| 测试区域 | Linode `sg-sin-2`（Singapore 2） |
| 测试账号 | 使用用户提供的真实 Token，账号内初始无实例/卷/VPC/防火墙/LKE/NB；报告中对邮箱、用户名、出口 IP 等作脱敏 |
| 测试环境地址 | 本地面板 `http://127.0.0.1:18090`（运行期数据全部位于系统 TEMP，不入仓库） |
| 测试计划 | [2026-12-26-linode-lumen-real-e2e-test-plan.md](../test-plans/2026-12-26-linode-lumen-real-e2e-test-plan.md) |
| 修改建议 | [2026-12-26-linode-lumen-modification-guide.md](2026-12-26-linode-lumen-modification-guide.md) |

> **修复轮更新（2026-12-26 晚间）**：本报告是修复前的初测基线，下列 D-01～D-09 已在后续修复轮全部完成代码修复并经过真实回归；初测“源码改动：无”只描述初测阶段。修复状态、真实回归结果、新增资源与边界见 [修复与全量回归报告](2026-12-26-linode-lumen-fix-regression-report.md)（自动化 108/108 pass、真实回归 32/32 项通过）。本报告保留原始问题与证据，供对照。

## 1. 结论摘要

### 1.1 总体结论

**以“整个项目完整验收”为标准：未通过。**  
**以“真实 Linode 底层能力”为标准：核心链路均已实际验证成功，其中两项依赖官方 API / kubectl 补位。**

这次真实测试得到的最重要结论不是“接口能返回 200”，而是：**当前代码所依赖的实例 IP 数据结构与 NodeBalancer 创建契约已经落后于 2026-12 的 Linode API**。这使最关键的项目路径——在带 VPC 私网 IP 的主机上创建带平台证书的 NodeBalancer——在 preflight 阶段就被阻断；此外，用户需求明确要求的 VPC 创建在当前项目中根本没有入口/API。底层真实能力已通过补位实验确认可用，因此问题可定位、可修复。

### 1.2 核心结果一览

| 能力 | 项目路径结果 | 真实环境实测结论 |
|---|---|---|
| 凭据中心：平台 SSH 公钥上传/校验 | 通过 | 公钥算法/指纹/账号绑定正确；不上传私钥 |
| 快速创建主机 + 平台 SSH 公钥自动注入 | **通过（有一项数据缺陷）** | 主机真实运行；**仅用本地私钥 SSH 登录成功**；`authorized_keys` 为平台公钥；cloud-init/nginx 正常 |
| VPC 创建 | **失败：项目无此功能** | 无 UI、无路由；只能用官方 API 创建夹具（记录为 D-03） |
| VPC 列表/详情/拓扑/主机 VPC IP 回读 | 通过 | VPC IP `10.42.0.2`、子网、NB 预留网段与拓扑正确 |
| 防火墙创建/编辑/规则/自动绑定 | 通过 | 规则 v2 回读一致；8099 临时端口从公网被 DROP，80 可达；主机删除后设备自动移除 |
| 云主机 关机/开机/重启 | 通过 | 状态真实切换；NB 节点随之下线/恢复；重启后 SSH 与业务恢复 |
| 云主机 删除 | 通过（仅一次性主机） | UI 输入名称确认；官方 404、列表移除、防火墙设备释放；保留主环境未受影响 |
| NodeBalancer 平台证书创建（项目路径） | **失败：被 preflight 阻断** | 主机的 VPC IP 未被识别，UI 标“无私网 IP”；POST 返回 400；未创建 NB（D-01；另有 D-02 后续契约风险） |
| NodeBalancer 官方 API 补位 + 真实反向代理 | **通过（夹具补位，非项目通过）** | 创建 NB #2808518；HTTPS 证书自动注入并验证；HTTP/HTTPS 经真实 Nginx 反代到 echo 后端均 200；XFF/XFP/自定义头完整 |
| LKE 集群创建/列表/详情/kubeconfig | 通过 | 集群 #791334、v1.37、sg-sin-2、标准非 HA；kubectl 与 Explorer BFF 均可连真实集群 |
| LKE 节点池扩容 | 通过 | 1→2 台 ready；实例真实新增；面板/官方/Explorer 均回读 2 节点 |
| Kubernetes Deployment 管理 | 通过 | 创建、扩缩容、重启、暂停/恢复、日志读取均实测成功 |
| Service 自动创建 NodeBalancer | 通过 | UI 创建 LoadBalancer Service 后，CCM 自动创建独立 NB #2808530 并回填 External IP；HTTP 200 |
| NodeBalancer SSL 证书自动注入（CCM） | 通过（TLS Secret 由 kubectl 准备） | Service 更新 annotations 后，CCM 在同一 NB 创建 HTTPS 443 并注入证书；指纹与证书一致；HTTPS 200 |
| PVC 自动创建 Block Storage | 通过（BFF API，UI 无创建入口） | PVC Bound；自动创建 10 GiB Volume #20032700；挂载后真实 attached/io_ready |
| 查询、状态、事件、概览、账单/流量回读 | 大部分通过 | 已归档证据中各项对账一致；**例外**：destroy impact 漏报 NB 节点（D-01）、凭据引用数删除后仍计 2 台（D-07） |
| 工单 | 未执行流程 | 无创建/回复/修改；官方事件无 ticket/support 动作 |
| 源码改动 | 无 | `git diff` 与测试前一致（SHA-256 相同） |

### 1.3 结论数字

- **计划用例 52 条**：`PASS` 34、`PASS*` 12、`FAIL` 5、`BLOCKED` 1。
  - `PASS*` 表示“已执行且通过，但使用了官方 API 夹具补位、仅走了后端 API 而非 UI、或存在已知独立缺陷”；**不能当作完整项目路径通过**。
  - P0（36 条）：22 PASS、10 PASS*、**4 FAIL**；P1（16 条）：12 PASS、2 PASS*、1 FAIL、1 BLOCKED。
- **保留资源**：1 主云主机、1 VPC/子网、1 防火墙、1 LKE 集群/2 节点、2 个 NodeBalancer、1 个 10 GiB Volume；另有平台 SSH 公钥、平台证书、1 个自定义模板（v2）、K8s Deployment/Service/PVC/PV/Secret。**只删除了 1 台专门用于删除测试的一次性主机**（`lumen-e2e-1226-del` / 114855077）。
- **保留资源月费估算：约 $74/月**（明细见 §6）。测试期间当前未出账费用 `balance_uninvoiced = $0.15`（截至 07:28Z）。
- **未写工单**；`GET /account/events` 共 55 条事件，无 `ticket`/`support` 动作。
- **未改源代码**；`git diff --binary` SHA-256 与基线同为 `de143494e75bace61f9c0af5bc2e189150596bb65697b0426cf9b514d11ea26c`。

## 2. 环境、基线与执行过程

### 2.1 环境事实

- Token 有效，`X-OAuth-Scopes: *`；面板解析为 `linodes/nodebalancers/volumes/events/lke/images/firewall/account` 全部 `read_write`。
- 账号能力包含 Linodes、NodeBalancers、Block Storage、Kubernetes、Cloud Firewall、VPCs、Linode Interfaces、Block Storage Encryption 等。
- 测试前资源：云主机 0、NodeBalancer 0、LKE 0、VPC 0、防火墙 0、Volume 0、账号 SSH key 0；仅有历史账单 6 张与历史事件。
- 可用 Kubernetes 版本 `1.37`、`1.36`；`lke-sa` 控制平面 $0/月；NB common $10/月；`g6-nanode-1` $5/月；`g6-standard-2` $24/月；块存储 $0.10/GiB/月。
- 选择 `sg-sin-2` 的原因：同时具备 Kubernetes、NodeBalancers、VPCs、Block Storage、Cloud Firewall 能力；避免跨区变量。
- 基线测试：默认套件 **59/59 pass**；`test/lke.integration.test.js` **1/1 pass**（均使用 mock；实际运行记录见 `evidence/baseline-tests-default.txt`、`evidence/baseline-tests-lke.txt`）。

### 2.2 实际执行时间线（UTC）

| 时间（约） | 事件 |
|---|---|
| 06:54–07:03 | Token、账号、区域、配额只读探测；基线测试；API 版本对照；计划落盘 |
| 07:04 | 运行期实例启动、管理员登录、添加账号；VPC #961245 通过官方 API 补位创建；上传平台 SSH 公钥与证书 v1 |
| 07:05 | UI 创建防火墙（v1）、改名称/标签（保持 v1）、添加入站→出站规则（v2）；UI 创建自定义开机模板（v1） |
| 07:05:59–07:06:07 | UI 提交 LKE 集群创建；集群 #791334 创建成功 |
| 07:06:00–07:09:07 | UI 快速创建主机 `lumen-e2e-1226-rp`：任务 #1287，5 阶段完成，耗时 113 秒；SSH 成功 |
| 07:10:54–07:12:xx | LKE 节点池 1→2；第 2 台节点加入并 ready |
| 07:11:26–07:12:20 | D-01 阻断项目 NB 创建；官方 API 补位创建 NB #2808518（VPC 后端 + HTTPS/HTTP + 证书）；两端口节点 UP |
| 07:12:58–07:13:xx | NB HTTPS/HTTP 经真实 Nginx 反代到 echo，TLS 验证 OK；NB 改 label/限速并回读 |
| 07:13:18–07:16:30 | Deployment 创建/扩缩容/重启/暂停恢复/日志；UI 创建 LoadBalancer Service；LKE NB #2808530 自动创建；HTTP 200；TLS Secret + Service annotations；CCM 自动加 443 + 证书；HTTPS 200 |
| 07:14:18–07:15:02 | BFF 创建 PVC → PV Bound；自动创建 10Gi Volume #20032700；挂载到 Deployment 后 attached、io_ready |
| 07:17:11–07:21:21 | 主机关机 → offline → NB down → 开机 → running → NB up → 重启 → running → NB up；SSH/HTTPS 恢复 |
| 07:22–07:25 | 一次性主机任务 #1288（101 秒）；SSH 验证；UI 销毁确认；官方 404；防火墙设备移除 |
| 07:25–07:31 | 查询/事件/概览/账单/流量巡检；15 个页面无错误巡检；负向校验；资源清点；证据归档 |
| 07:37 | 最终只读健康检查：3 台实例 running；NB 443/80 节点 UP；LKE 2/2 ready；Volume attached/io_ready；资源数量未变 |

## 3. 已实际验证通过的关键能力

> 本节所有结论均来自真实环境：面板 HTTP API、真实 Chrome 操作、官方 Linode API、SSH、curl、OpenSSL/Kubernetes API 互为交叉证据；不是 mock 测试结论。

### 3.1 平台 SSH 公钥自动注入（核心要求）

- 本机生成 Ed25519 密钥对，**只上传公钥**到凭据中心：`lumen-e2e-1226-ed25519`，指纹 `SHA256:Ud4x1NujWZUUdDhBcysrzg/1igcDHwiLZK+HM1rmCd4`。
- 自定义模板（v2）绑定该平台公钥、`passwordPolicy=disabled`、VPC `961245`/子网 `1313274`、防火墙 `234414771`、Debian 12、`nginx-ready`。
- 快速创建任务 #1287（`boot_0e629f69-9c9b-4d83-ba59-7124bd6bc7d3`）只创建 1 台 `lumen-e2e-1226-rp`（实例 `114853875`），113 秒完成，五阶段 `create/access/network/boot/ready` 全为 `done`。
- **独立 SSH 验证**：`ssh -i <本机私钥> root@172.236.143.26` 成功；`/root/.ssh/authorized_keys` 恰 1 行，内容为平台上传的 `ssh-ed25519` 公钥；`cloud-init status --wait` 成功；`nginx` 与自建后端均为 active；公网 `/healthz` 返回 `lumen-e2e-ok`。
- 这证明“平台公钥 → 主机 `authorized_keys` → 真实登录”闭环成立；不是只检查任务状态。

**同时发现**：任务的 `hosts[0].privateIPv4` 为 `null`，而真实 VPC IP 为 `10.42.0.2`。这是 D-01，不影响 SSH 注入，但阻断后续 NodeBalancer 路径。

证据：`evidence/host-create-result.json`、`evidence/final-external-verification.json`、`evidence/screenshots/01-boot-template-platform-key-vpc-firewall.png`、`evidence/screenshots/02-host-provisioning.png`。

### 3.2 防火墙创建、编辑、自动绑定与真实阻断

- 通过 Chrome 真实 UI 新建 `lumen-e2e-1226-fw`：入站 22（仅测试者 `/32`）、80（所有 IPv4）、443（所有 IPv4）；入站默认 DROP、出站默认 ACCEPT；标签 `e2e:lumen-1226`。
- UI 仅修改名称/标签后，`rules.version` 保持 v1；再次通过 UI 增加出站 `TCP 443 → 10.42.0.0/24` 后，版本 v1→v2、指纹 `7c55c5f1`、4 条规则；面板与官方一致。
- 主机创建任务自动绑定防火墙；官方设备列表含 `114853875`；面板详情显示关联主机关联；一次性主机删除后设备列表只剩主主机。
- 真实阻断验证：在主主机临时起 `python3 -m http.server 8099 --bind 0.0.0.0`；主机内部访问 200；从测试机访问 8099 **超时（curl exit 28 / 000）**；同时允许的 80 仍 200。随机停止临时监听，不留进程。

证据：`evidence/firewall-create-edit.json`、`evidence/firewall-edit-rules.json`、`evidence/firewall-block-verification.json`、`evidence/screenshots/15-firewall-create-editor.png`、`evidence/screenshots/16-firewall-rule-editor.png`。

### 3.3 真实反向代理与 NodeBalancer + TLS（补位路径）

因 D-01，面板无法创建该 NB；为验证用户要求的真实网络/TLS 能力，使用官方 API 按当前 v4.215.0 契约补位创建 **NB #2808518**（`lumen-e2e-1226-nb`，随后面板改名 `lumen-e2e-1226-nb-edge`）：

- 创建参数（脱敏）：`region=sg-sin-2`、`type=common`、`vpcs=[{subnet_id:1313274, ipv4_range:"10.42.0.240/30"}]`、HTTPS 443 + HTTP 80 内联 configs、节点 `10.42.0.2:80`（带 `subnet_id`）、`ssl_cert=leaf+intermediate`、`ssl_key=leaf1`、健康检查 HTTP `/healthz`。
- 两个配置节点最终均 `UP`（443/80 各 1/1）；面板详情/列表、官方配置与节点、VPC 保留区（`nodebalancers/{id}/vpcs`）均可回读。
- **TLS 验证**：`ssl_commonname=*.sslip.io`；`ssl_fingerprint` 与实际 TLS 1.3 握手读到的叶证书一致：SHA-1 `6D:DE:61:17:B9:01:06:04:A8:12:F2:9D:03:11:88:34:85:0C:CD:25`、serial `313708FF0D89848B6E713328EE789293130DF277`；`openssl s_client -CAfile <test root> -verify_return_error` 输出 `Verification: OK`。
- **真实反代验证**：主机上 Nginx `/api/` 反代到 `127.0.0.1:8080` 的 Python echo 服务，`/healthz` 返回 `lumen-e2e-ok`。
  - `GET http://172.236.138.206/api/echo?phase=final` → 200 JSON，`backend=host-echo`、`host`、`path`、`marker`、`X-E2E-Marker`、`X-Request-ID` 均正确；
  - `GET https://172-236-138-206.sslip.io/api/echo?phase=final` → 200 JSON，Host 为 `172-236-138-206.sslip.io`、`xfp=https`、`xff="<tester-ip>, 10.42.0.240"`、`xfh`、自定义头均正确；
  - HTTP 80 同样 200，`xfp=http`；`/healthz` 200。
- 通过面板更新 NB 名称和 `client_conn_throttle=7`，立即列表与官方回读均反映新值。
- **证书指纹校验通过，但该 NB 不是由项目创建**，因此平台 `lb-records.json` 无记录，证书引用仍显示 0（见 D-07）；`NB-01` 的项目路径仍判 FAIL。

证据：`evidence/nodebalancer-fallback-create.json`、`evidence/nodebalancer-fallback-detail.json`、`evidence/nodebalancer-manage.json`、`evidence/nodebalancer-served-certs.json`、`evidence/final-external-verification.json`、`evidence/screenshots/07-nodebalancer-fallback-detail.png`。

### 3.4 LKE 集群生命周期与 Kubernetes 管理

- 通过 Chrome UI 完成 3 步创建：`lumen-e2e-1226-lke`、`sg-sin-2`、`v1.37`、LKE Standard、非 HA、无 ACL、节点池 `g6-standard-2` × 1。集群 `#791334` 创建成功，API endpoint 与 kubeconfig 可用。
- `kubectl` 连接真实集群成功；Explorer BFF 读取 nodes/namespaces/pods/deployments/services/pvc/storageclasses/events 均成功；页面无 runtime/console error。
- 节点池扩容：`PUT .../pools/1124289 {count:2}` → 新实例 `114854109`（节点 `1124289-7mffj`）；2/2 nodes `ready`；面板 detail `ready=2, vcpu=4, memory=8192`；旧节点未被重建。
- Deployment `lumen-e2e-web`（`nginx:1.27-alpine`）：Ready=1；scale 1→2（2 Pod 分居两节点）→1；restart 产生新 Pod/RS 并写入 `kubectl.kubernetes.io/restartedAt`；pause/resume 的 `spec.paused` 正确；Pod 日志可真实读取并含 nginx 启动日志。
- 再次 `PUT /api/accounts/:id/lke/:id` 增加 tag `stage:tested`，列表/详情/官方三者一致；ACL 只读为空；未启用 HA/ACL。
- 真实发现：UI 将正常的节点 patch 版本 `1.37.1` 与集群 `1.37` 严格比较，显示“节点池待回收”——D-04，已制止误点“回收”。

证据：`evidence/lke-create.json`、`evidence/lke-detail-ready.json`、`evidence/lke-manage-readback.json`、`evidence/k8s-deployment-create.json`、`evidence/k8s-deployment-scale2.json`、`evidence/k8s-deployment-restart.json`、`evidence/k8s-deployment-pause-logs.json`、`evidence/screenshots/03-lke-false-recycle-warning.png`、`evidence/screenshots/04-lke-explorer-overview.png`。

### 3.5 Service 自动创建 NodeBalancer，以及 CCM 自动注入 SSL 证书

- 通过 Chrome Explorer 表单创建 `Service`：名称 `lumen-e2e-web-svc`、类型 LoadBalancer、selector `app=lumen-e2e-web`、端口 80→80。创建后 3–4 秒内，Linode CCM 自动创建了**独立 NodeBalancer #2808530**（label `lke791334-bc58b9b5cf28`，IPv4 `172.237.88.186`），配置为 80/tcp、后端为两台 LKE 节点的私有 IP:30238；Service `status.loadBalancer.ingress` 回填同一 IP。经 External IP 连续请求 HTTP 200（`nginx/1.27.5`），两个节点最终 UP。
- 通过 kubectl 创建 `kubernetes.io/tls` Secret `lumen-e2e-tls`（`tls.crt` 为叶+中间证书，`tls.key` 为叶私钥）；**该 Secret 写入以及 Service 的 TLS annotations 当前没有 UI 入口**（D-05）。随后通过 Explorer BFF 更新同一 Service：增加 443→80 及：
  - `service.beta.kubernetes.io/linode-loadbalancer-default-protocol: "http"`
  - `service.beta.kubernetes.io/linode-loadbalancer-port-443: {"protocol":"https","tls-secret-name":"lumen-e2e-tls"}`
- CCM 在**同一 NB** 上新增 HTTPS 443 配置；`ssl_commonname=*.sslip.io`、`ssl_fingerprint` 与叶证书一致；443 两节点最终 UP 2/2；HTTPS `curl --cacert <test root>` 返回 200；HTTP 80 保持 200；TLS 握手验证 `Verification: OK`。External IP 不变。
- 该结果验证了“添加 LoadBalancer Service 自动创建 NodeBalancer，以及 CCM 从 TLS Secret 自动注入证书”的真实平台行为；但 UI 只能完成 HTTP 初始创建，高级 TLS 部分需要 BFF/kubectl（D-05）。

证据：`evidence/lke-service-auto-nodebalancer.json`、`evidence/lke-service-tls-update-request.json`、`evidence/lke-service-tls-result.json`、`evidence/final-external-verification.json`、`evidence/screenshots/05-lke-service-create-form.png`、`evidence/screenshots/10-lke-service-external-ip.png`。

### 3.6 PVC 自动创建 Block Storage

- 真实集群中两个 StorageClass（`linode-block-storage` / `linode-block-storage-retain`）**都没有 default 注解**；因此通过 BFF 创建 PVC 时显式指定 `linode-block-storage-retain`。
- `POST /api/kube/:a/:cluster/pvc?namespace=default` 创建 `lumen-e2e-data`（10Gi、ReadWriteOnce）→ 最终 `Bound`，PV 为 `pvc-c77e1754651f42b2`（Retain）、CSI volumeHandle `20032700-pvc-c77e1754651f42b2`。
- 官方 `/volumes` 随即出现 **Volume #20032700**（10 GiB，`active`，sg-sin-2，nvme）；最初未挂载，随后创建挂载该 PVC 的 Deployment `lumen-e2e-data-user`，Volume `linode_id=114854109`、`linode_label=lke791334-1124289-7mffj`、`io_ready=true`，Pod Running，PVC/PV 仍 Bound。
- 面板 `/api/volumes` 列表/详情立即回读正确（含 `linode_id`、`io_ready`）。
- **UI 的 PVC 页面没有“创建 PVC”入口**，仅有列表/筛选/查看，D-05；后端 BFF 创建与 CSI 供给正常。PVC 删除未执行（保留资源）。

证据：`evidence/pvc-block-storage.json`、`evidence/pvc-volume-attached.json`、`evidence/resource-inventory-final.json`、`evidence/screenshots/09-lke-pvc-bound.png`。

### 3.7 云主机电源生命周期与删除

- **关机**：`POST .../instances/114853875/shutdown` 返回 200；状态 `shutting_down → offline`（07:17:44Z）；官方更新 `updated=07:17:38`；面板状态接口/详情一致。此后直连主机超时；NB 两端口 `nodes_status up=0/down=1`；经 NB 的 HTTPS 返回 503。LKE 服务不受影响（HTTPS 200）。
- **开机**：`boot` 后 `booting → running`（07:18:58Z）；NB 443/80 恢复 UP 1/1；SSH 与 `/api/echo` 恢复 200；进程 PID 变化显示真实重启。
- **重启**：`reboot` 后 `rebooting → running`（07:21:21Z）；事件 `linode_reboot`；SSH 恢复、系统 uptime 重置（71s）；NB 443/80 恢复 up；HTTPS 200 并正确转发。
- **删除**：一次性主机 `lumen-e2e-1226-del`（实例 `114855077`）通过 UI 创建（任务 #1288，101 秒），SSH 可登录；UI 输入全名后“永久销毁”；官方实例列表剩 3 台（主主机 + 2 LKE 节点），GET 一次性主机的官方 API 404、面板列表无该行、防火墙设备仅剩 `114853875`、事件 `linode_delete` 出现。主主机及全部保留资源保持运行。

证据：`evidence/host-shutdown.json`、`evidence/host-boot.json`、`evidence/host-reboot.json`、`evidence/host-delete.json`、`evidence/screenshots/06-delete-disposable-host-confirm.png`、`evidence/screenshots/14-delete-host-done.png`。

### 3.8 查询、事件与跨模块回读

- 核心集合与官方 API 对账：instances 3、volumes 1、vpcs 1、firewalls 1、lke 1、nodebalancers 2、placementgroups 0、private images 0、public images 37。
- 事件：官方 55 条（包含历史）；面板 7 天事件 40 条、30 天页面 44 条；本次创建/删除/关机/开机/重启/防火墙/卷/LKE/NB/Service CCM 等均有对应记录。**无 ticket/support 类事件**。
- `/api/overview`：账号 `balance=0`、`accrued=0.15`，流量 used=1 GB/quota=1717 GB；`/api/billing` 6 张历史账单；`/api/transfer` 200；`/api/maintenance` 0；`/api/images/public` 37。
- UI 15 个真实数据页面（概览、云主机、负载均衡、块存储、Kubernetes、凭据、VPC、防火墙、操作日志、历史账单、流量使用、镜像、置放群组、维护日志、开机模板）巡检：无 console error、pageerror 或失败 API；截图留存。
- **未完全正确项**：
  - 主机 destroy `impact.nbNodes=[]`，而真实 NB 正使用该主机 VPC IP（D-01）；
  - 凭据中心 SSH 显示“2 台主机 / 3 处引用”，删除后实际只剩 1 台（D-07）；
  - 证书“LB 引用 0”，实际有 2 个 HTTPS 监听（一个补位 NB、一个 CCM；均不经过平台 `lb-records`，D-07）。

证据：`evidence/cross-module-readbacks.json`、`evidence/instance-readbacks-and-impact.json`、`evidence/credential-usage-after-delete.json`、`evidence/ui-page-sweep.json`、`evidence/resource-inventory-final.json`。

## 4. 缺陷与缺口（后续修改依据）

> 严重级别：P0 阻断真实使用/核心需求；P1 重要功能错误或危险误导；P2 一致性与体验问题。具体修复步骤见 [修改建议文档](2026-12-26-linode-lumen-modification-guide.md)。

### D-01 · P0 · VPC 私网 IP 识别错误，阻断 NodeBalancer 创建并漏报销毁影响

**现象（实测）**

- 实例 `114853875` 的 VPC IP 为 `10.42.0.2`（`/linode/instances/114853875/ips` 的 `ipv4.vpc[0].address`，`active=true`），但：
  - `/linode/instances` 与 `/linode/instances/114853875` 的 `ipv4` 只有 `["172.236.143.26"]`；
  - 开机任务 `#1287` 完成时 `hosts[0].privateIPv4 = null`；
  - 面板 `GET /api/nodebalancer-options` 将该主机 `privateIPv4` 返回为 `null`；
  - UI 创建负载均衡时主机卡片显示“无私网 IP”，无法选择；合法 `POST /api/nodebalancers` 返回 **400**：`后端主机「lumen-e2e-1226-rp」没有私网 IPv4 地址，不能作为节点`；
  - `GET /api/accounts/:a/instances/114853875/impact` 的 `nbNodes=[]`，漏掉实际使用 `10.42.0.2:80` 的两条 NB 节点；
  - 实例详情不显示 VPC IP（仅 VPC 详情页可见）。

**根因（已定位）**

- `server/boot.js:552-560` `fetchInstanceIps()` 用 `fetchAll()` 假定 `/linode/instances/{id}/ips` 仍返回数组；当前 API 返回对象 `{ipv4:{public:[],private:[],vpc:[...]}, ipv6:{...}}`，`fetchAll` 得到空数组；`inst.ipv4` 又只含公网 IP，故 `privateIPv4=null`。
- `server/loadbalancers.js:52-54` `privateIpv4(inst)` 仅从 `inst.ipv4` 的 `10./192.168./172.16-31.` 中找，完全看不到 `ipv4.vpc`；`options`/preflight 因此把有 VPC 私网的主机判为无。
- `server/index.js:913` impact 也只匹配 `inst.ipv4`，漏报 VPC 后端 NB。

**影响**：项目主流程“创建带 VPC 私网 IP 的主机 → 用它创建平台 NodeBalancer → 自动注入证书”无法完成；管理员在销毁主机时会看不到受影响 NB；任务 UI 私网 IP 为 `—`。这是本次**首要阻断**。

**证据**：`evidence/host-create-result.json`、`evidence/nodebalancer-preflight-blocked.json`、`evidence/nodebalancer-create-blocked.json`、`evidence/instance-readbacks-and-impact.json`、`evidence/screenshots/12-nodebalancer-preflight-blocked-no-private-ip.png`。

### D-02 · P0（高置信度后续阻断）· NodeBalancer 创建请求不符合 v4.215.0 契约

**事实/依据**

- 对照 Linode API 文档 v4.215.0 OpenAPI：
  - `POST /nodebalancers` 支持 `vpcs[]`（`subnet_id`、`ipv4_range` 等），用于 VPC 后端路由；
  - 每个 config 的 schema 将 `nodes` 列为必需（已实测“内联 configs + 内联 nodes”的补位请求成功）；
  - VPC 后端 node 需要 `subnet_id`。
- 当前实现：`server/loadbalancers.js:224` 只发送 `{label,region,type}`，没有 `vpcs`；`229` 先 `POST /configs`（destructure 掉 `_nodes`，body 无 `nodes`）；`233` 再逐个 `POST .../nodes`，node body 无 `subnet_id`。
- 由于 D-01 在 preflight 即阻断，真实面板请求**未到达**上述两步；但按当前 schema，这不是可忽略风险，修复 D-01 后需一并修正并用真实环境复核。官方 API 补位请求的字段组合正是成功实证（`vpcs` + 内联 `configs[].nodes` + `subnet_id`）。

**影响**：即使仅修复 D-01，平台 NodeBalancer 创建/证书自动部署仍大概率失败或输出不可达后端。

**证据**：`evidence/api-contract-fallback-notes.json`、`evidence/nodebalancer-fallback-create.json`、`evidence/nodebalancer-fallback-detail.json`。

### D-03 · P0 · VPC 创建能力缺失（明确需求的缺口）

- 计划要求“从创建 VPC”开始；但项目只有 VPC 列表/详情/拓扑，没有：
  - VPC 列表页“新建 VPC”入口；
  - `POST /api/vpcs`、`POST /api/accounts/:id/vpcs`、`/api/vpc-options`（均 404）。
- 为继续依赖项测试，只能用官方 `POST /v4/vpcs` 创建 VPC/子网（#961245/#1313274），它不能算作项目功能通过。
- **影响**：用户无法在面板内完成 VPC 和子网创建；后续所有依赖 VPC 的主机/防火墙/NB 测试只能靠外部夹具。属于明确范围缺口，应优先补齐（或与用户重新确认范围，但当前需求已明确包含 VPC 创建）。

**证据**：`evidence/vpc-probe.json`、`evidence/screenshots/08-vpc-topology-host-nodebalancer.png`。

### D-04 · P1 · LKE 节点池被错误标记“待回收”（patch 版本被当成旧版本）

**现象（实测）**

- 集群控制平面 `k8s_version=1.37`；两个节点实际镜像是 `linode/debian13-kube-v1.37.1`；池的派生 `k8sVersion` 为 `1.37.1`。
- 集群详情页同时显示“运行中”“节点 2/2 Ready”，但顶部橙色“节点池待回收”、节点池状态“节点版本 v1.37.1 · 待回收”“1 个节点池待回收”；节点池操作区提供“回收/回收全部旧版本节点池”。回收会逐台重建节点、清空本地存储，风险很高。

**根因**

- `web/views/lke.js:204-205` 用严格字符串不等：`p.k8sVersion !== d.value.k8s_version` 判定待回收；`server/index.js:1056-1062` 从节点镜像 `-kube-v...` 提取完整 patch 版本。控制平面只返回 `major.minor`，于是 `1.37.1 !== 1.37` 恒为真。

**影响**：健康的默认集群被误报为需要回收；在真实集群上易引发不必要节点重建和本地数据丢失。**不要按提示点击回收**。

**证据**：`evidence/lke-version-discrepancy.json`、`evidence/lke-detail-ready.json`、`evidence/screenshots/03-lke-false-recycle-warning.png`。

### D-05 · P1 · Explorer 的 PVC 创建、TLS Secret 与 Service TLS annotations 没有 UI 入口

- 需求要求“添加 PVC 时自动创建 block storage”；BFF API 与 CSI 均工作，但 LKE Explorer 的 PVC 页只有过滤/刷新/查看，无“创建 PVC”按钮；实现中 `createMode` 只有 deployment/service。真实只能通过 BFF `POST /api/kube/.../pvc`（本次使用）或 kubectl。
- 需求要求 NodeBalancer SSL 证书自动注入；CCM 支持通过 TLS Secret + Service annotations 完成，但 Service 创建表单只能配置 type/selector/ports/sessionAffinity，没有 annotations/TLS 表单；BFF 也将 `secrets` 设为只读，没有写 Secret 入口。本次只能用 kubectl 创建 Secret、用 BFF PUT 更新 Service。
- 真实集群没有 default StorageClass；即使后续添加 PVC 表单，也需要让用户显式选择 StorageClass（或先修正集群默认 SC）。

**影响**：核心后端能力存在但普通 UI 用户无法完成“创建 PVC”和“给 LoadBalancer Service 配 TLS”；需求只完成一半。

**证据**：`evidence/pvc-block-storage.json`、`evidence/lke-service-tls-update-request.json`、`evidence/screenshots/09-lke-pvc-bound.png`、`evidence/screenshots/05-lke-service-create-form.png`。

### D-06 · P1 · Explorer 删除 PVC 返回 405（允许列表键名不匹配）

- 安全探针：`DELETE /api/kube/:a/:cluster/pvc/default/lumen-e2e-does-not-exist` 返回 **405** `此资源类型不支持在面板中删除`。
- `server/kube.js:169` 资源键为 `pvc`；`server/kube.js:288` 删除 allow-list 写的是 `'persistentvolumeclaims'`，永远不会匹配；README 却承诺 PVC 支持删除。未对真实 PVC 发起删除，以免违反保留资源要求。

**影响**：已创建的 PVC 无法从 Explorer 删除，只能 kubectl；属明确管理功能损坏。

**证据**：`evidence/k8s-pvc-delete-probe.json`。

### D-07 · P2 · 凭据引用/使用量统计与真实资源不一致

- **SSH 使用量过期**：删除一次性主机后，`/api/credentials` 的 SSH `usage.hosts=2`、`templates=1`、`total=3`，UI 显示“2 台主机”；实际只剩 1 台主机使用该公钥。根因 `server/boot.js:703-724` `credentialUsage()` 统计所有历史 `ready` 或带 `instanceId` 的 BootJob host，从未核对实例是否仍存在；删除守卫也会因此错误阻止删除密钥。
- **证书 LB 引用为 0**：`/api/credentials` 证书 `usage.total=0`，但实际有 2 个 HTTPS 监听正在使用该叶证书（补位 NB #2808518 与 CCM NB #2808530）。两者都未通过平台 `lb-records.json` 创建/登记（补位为官方 API；CCM 用 K8s Secret），所以平台不感知是“可解释”的，但 UI 的“当前引用/资源引用”作为事实展示会误导；至少应明确提示“仅统计通过本平台创建的 LB”。

**证据**：`evidence/credential-usage-after-delete.json`、`evidence/screenshots/11-credentials-usage-stale-after-delete.png`。

### D-08 · P2 · 防火墙编辑页在真实账号仍显示 Mock 文案

- 真实账号创建/编辑防火墙页面底部出现：“静态数据来自本地 Mock 演示账号；实际写入结果以 Linode API 为准。”这与真实环境不符且削弱信任；位置 `web/views/firewall-editor.js:346`。应移除或按数据源动态显示“数据来自 Linode API”。

**证据**：`evidence/screenshots/15-firewall-create-editor.png`、`evidence/screenshots/16-firewall-rule-editor.png`。

### D-09 · P2 · LKE Dashboard 返回空 URL 时 UI 没有解释/禁用

- 官方 `GET /lke/clusters/791334/dashboard` 返回 `200 {"url":""}`；面板原样转发；集群详情页仍展示可点击的 Dashboard 按钮。属于上游/环境行为，但 UI 应处理空 URL（禁用或提示 Dashboard 暂不可用）；仅记录为低优先级一致性问题。

**证据**：`evidence/lke-manage-readback.json`。

## 5. 测试用例结果矩阵

> 完整机器可读结果见 `evidence/live-test-results.json`。`PASS*` 表示通过但带注记（夹具补位、仅 API/仅 UI 路径或独立缺陷）；不能计作完整项目路径通过。

| ID | 级别 | 结果 | 简要结论 | 主要证据 |
|---|---|---|---|---|
| BASE-01 | P0 | PASS | 默认 59/59、LKE integration 1/1 | `baseline-tests-*.txt` |
| ENV-01 | P0 | PASS | 登录、添加真实账号、scope/区域/类型读取 | `initial-state.json` |
| ENV-02 | P1 | PASS | 未登录 401；初始资源 0 与官方一致 | `initial-state.json` |
| ENV-03 | P1 | PASS | 15 个真实数据页面无错误巡检 | `ui-page-sweep.json` |
| CRED-SSH-01 | P0 | PASS | Ed25519 公钥上传、指纹、仅公钥 | `credentials-v1.json` |
| CRED-SSH-02 | P1 | PASS | 描述更新；私钥输入被拒绝 | `credential-negative-and-update.json` |
| CRED-CERT-01 | P0 | PASS | 私有 CA 链上传；链/配对/信任/有效期通过 | `credentials-v1.json` |
| CRED-CERT-02 | P0 | PASS* | API 上传 + UI 展示；无 UI 文件选择分支 | `credentials-v1.json` |
| CRED-CERT-03 | P1 | PASS* | 私钥不匹配/顺序错误被拒；未穷举负向 | `credentials-v1.json` |
| VPC-01 | P0 | **FAIL** | 项目无 VPC 创建 UI/API（D-03） | `vpc-probe.json` |
| VPC-02 | P0 | PASS* | 官方 API 夹具 VPC #961245 | `vpc-probe.json` |
| VPC-03 | P0 | PASS | VPC 列表/详情/IP/拓扑回读 | `vpc-probe.json` |
| FW-01 | P0 | PASS | UI 创建 3 条入站规则，v1 | `firewall-create-edit.json` |
| FW-02 | P0 | PASS | 元数据不升版；规则 v1→v2 | `firewall-edit-rules.json` |
| FW-03 | P1 | PASS | 重名/非法端口被拒 | `negative-validation.json` |
| FW-04 | P0 | PASS | 自动绑定；8099 公网被 DROP、80 可达 | `firewall-block-verification.json` |
| TPL-01 | P0 | PASS | UI 创建平台公钥+VPC+防火墙模板 | `template-preflight-main.json` |
| TPL-02 | P1 | PASS | 模板 v2；合法 preflight；非法命名拒绝 | `template-edit-v2.json` |
| HOST-01 | P0 | PASS | UI 1 台快速创建；幂等键复放同任务 | `host-create-result.json`、`delete-host-job-create.json` |
| HOST-02 | P0 | **FAIL** | 任务完成但 `privateIPv4=null`（实际 10.42.0.2，D-01） | `host-create-result.json` |
| HOST-03 | P0 | PASS | SSH 平台公钥登录、cloud-init、nginx | `final-external-verification.json` |
| HOST-04 | P0 | **FAIL** | 实例/事件回读正常；impact 漏 NB 节点（D-01） | `instance-readbacks-and-impact.json` |
| HOST-05 | P0 | PASS | 关机/开机/重启；NB/SSH/HTTPS 恢复 | `host-{shutdown,boot,reboot}.json` |
| HOST-06 | P0 | PASS | 一次性主机 SSH 验证；UI 确认删除；404 | `host-delete.json` |
| HOST-07 | P1 | PASS | 重名/多台命名缺 `{n}` 被拒绝 | `template-preflight-main.json` |
| RP-01 | P0 | PASS | echo 后端 systemd 服务；直连 200 | `final-external-verification.json` |
| RP-02 | P0 | PASS | Nginx 反代与 XFF/XFP/自定义头 | `final-external-verification.json` |
| RP-03 | P0 | PASS | 主机停机 NB down/503；开机/重启恢复 UP | `host-*.json` |
| NB-00 | P1 | **FAIL** | options 正确，但合法 preflight 因私网 IP 被拒 | `nodebalancer-preflight-blocked.json` |
| NB-01 | P0 | **FAIL** | 面板创建 400；未创建 NB（D-01/D-02） | `nodebalancer-create-blocked.json` |
| NB-FALLBACK | P0 | PASS* | 官方 API 补位 NB #2808518 成功 | `nodebalancer-fallback-*.json` |
| NB-02 | P0 | PASS* | 补位 NB TLS 证书指纹/链验证 OK | `nodebalancer-served-certs.json` |
| NB-03 | P0 | PASS* | 补位 NB 配置/节点 UP、列表/详情回读 | `nodebalancer-manage.json` |
| NB-04 | P0 | PASS* | 经补位 NB 的 HTTP/HTTPS 转发与头 | `final-external-verification.json` |
| NB-05 | P0 | PASS* | 补位 NB label/限速修改回读；节点增删未做 | `nodebalancer-manage.json` |
| NB-06 | P1 | **BLOCKED** | 平台 NB 未创建，证书轮换无记录可测 | `nodebalancer-fallback-create.json` |
| LKE-01 | P0 | PASS | UI 创建集群 #791334（v1.37） | `lke-create.json` |
| LKE-02 | P0 | PASS | kubeconfig/kubectl/BFF 均成功 | `lke-detail-ready.json` |
| LKE-03 | P0 | PASS | 节点池 1→2；2/2 ready | `lke-detail-ready.json` |
| LKE-04 | P0 | PASS | Deployment 创建/扩缩容/重启/暂停/日志 | `k8s-*.json` |
| LKE-05 | P0 | PASS* | PVC→PV→Volume→attach；UI 无创建入口 | `pvc-*.json` |
| LKE-06 | P0 | PASS* | Service→CCM NB #2808530；HTTP 200 | `lke-service-auto-nodebalancer.json` |
| LKE-07 | P0 | PASS* | CCM 自动 HTTPS+证书；HTTPS 200 | `lke-service-tls-*.json` |
| LKE-08 | P1 | PASS* | tag 更新回读；ACL 只读；Dashboard 空 URL | `lke-manage-readback.json` |
| LKE-09 | P1 | PASS | 重名/非法集群参数被拒 | `negative-validation.json` |
| QUERY-01 | P0 | PASS | 核心集合与官方对账 | `cross-module-readbacks.json` |
| QUERY-02 | P0 | PASS | 详情/配置/节点/日志/卷回读 | `cross-module-readbacks.json` |
| QUERY-03 | P1 | PASS | 事件/概览/账单/流量/维护正常；无 ticket 动作 | `instance-readbacks-and-impact.json` |
| QUERY-04 | P1 | PASS | 面板写后回读；外部夹具 refresh 预期 | `nodebalancer-manage.json`、`lke-manage-readback.json` |
| QUERY-05 | P1 | PASS | 15 个 UI 页面无错误巡检 | `ui-page-sweep.json` |
| QUERY-06 | P1 | PASS | 无工单流程/无 ticket 事件 | `instance-readbacks-and-impact.json` |
| QUERY-07 | P1 | PASS | 401/400/409 负向与无副作用 | `negative-validation.json` |

## 6. 资源保留清单与费用

### 6.1 最终保留资源（截至 2026-12-26 07:28Z）

| 类别 | ID / 名称 | 规格 / 状态 | 归属 / 关系 |
|---|---|---|---|
| VPC | `961245` · `lumen-e2e-1226-vpc` | `sg-sin-2` · `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/17` | **由官方 API 夹具补位创建** |
| 子网 | `1313274` · `lumen-e2e-1226-net` | `10.42.0.0/24` | 主机 `10.42.0.2`；NB 预留 `10.42.0.240/30` |
| 防火墙 | `234414771` · `lumen-e2e-1226-fw-edge` | enabled · rule v2 `7c55c5f1` · 3 入站 + 1 出站 | 设备仅 `114853875` |
| 主云主机 | `114853875` · `lumen-e2e-1226-rp` | `g6-nanode-1` · running · `172.236.143.26` / VPC `10.42.0.2` | 平台 SSH 公钥；模板；防火墙；NB 后端 |
| LKE 集群 | `791334` · `lumen-e2e-1226-lke` | `sg-sin-2` · `1.37` · standard · 非 HA | 节点池 `1124289`（`g6-standard-2` × 2） |
| LKE 节点 | `114853786` · `lke791334-1124289-gvnfs`；`114854109` · `lke791334-1124289-7mffj` | running · ready × 2 | 由 LKE 创建 |
| NodeBalancer（补位） | `2808518` · `lumen-e2e-1226-nb-edge` | IPv4 `172.236.138.206` · 443 HTTPS + 80 HTTP · 2/2 UP | 后端 `10.42.0.2:80`；VPC 保留区 `10.42.0.240/30` |
| NodeBalancer（CCM） | `2808530` · `lke791334-bc58b9b5cf28` | IPv4 `172.237.88.186` · 80 HTTP + 443 HTTPS · 4/4 UP | 自动创建，后端为两个 LKE 节点:30238/30264 |
| Block Storage Volume | `20032700` · `pvc-c77e1754651f42b2` | 10 GiB · active · io_ready=true | attached 到 `114854109`；由 PVC 自动创建 |
| K8s PVC / PV | `default/lumen-e2e-data` / `pvc-c77e1754651f42b2` | Bound · 10Gi · RWO · Retain | StorageClass `linode-block-storage-retain` |
| K8s Deployment | `default/lumen-e2e-web`（1/1）；`default/lumen-e2e-data-user`（1/1） | `nginx:1.27-alpine` | 后者挂载 PVC |
| K8s Service | `default/lumen-e2e-web-svc` | LoadBalancer · 80/443 · external IP `172.237.88.186` | 自动创建 NB #2808530；TLS annotations |
| K8s TLS Secret | `default/lumen-e2e-tls` | `kubernetes.io/tls` · key 齐备 | CCM 443 监听使用 |
| 平台凭据 | 公钥 `lumen-e2e-1226-ed25519`；证书 `Lumen E2E Wildcard 2026-12` | 公钥 active；证书 valid v1 | 1 主机 / 1 模板；证书 SHA-1 `6D:DE:...CD:25` |
| 开机模板 | `Lumen E2E Reverse Proxy 1226` | 自定义 v2；平台公钥+VPC+防火墙+nginx-ready | 4 个预制模板另由面板自动生成 |
| 其他 | Kubeconfig、测试 CA、SSH 私钥、运行期数据 | 仅系统 TEMP，不入仓库 | 见 §8 |

### 6.2 唯一主动删除的资源

| 资源 | ID / 名称 | 过程 | 结果 |
|---|---|---|---|
| 一次性云主机 | `114855077` · `lumen-e2e-1226-del` | 模板 v2 任务 #1288（101 秒）；SSH 验证；UI 输入全名确认“永久销毁” | 官方 404；列表移除；防火墙设备释放；其余资源未受影响。这是按用户“含删除操作”要求进行的专门删除验证，不属于清理保留环境。 |

### 6.3 费用

按测试时官方价目（`g6-nanode-1` $5/月、`g6-standard-2` $24/月、Common NodeBalancer $10/月、Volume $0.10/GiB/月、LKE Standard 控制平面 $0）：

| 保留项 | 数量 | 估算月费 |
|---|---|---|
| 主云主机 | 1 × Nanode 1GB | $5 |
| LKE 节点 | 2 × Linode 4GB | $48 |
| NodeBalancer | 2 × Common | $20 |
| 块存储 | 10 GiB | $1 |
| VPC / 子网 / 防火墙 / 标准控制平面 | — | $0 |
| **合计** | | **约 $74/月** |

未启用 HA（$60/月）、LKE Enterprise（$300/月）、Premium NB、备份、自动伸缩。一次性主机已删除，仅按小时产生极小费用；当前未出账 `balance_uninvoiced` 为 `$0.15`（测试期间累计，非最终账单）。实际账单以 Linode 为准。

## 7. 合规、限制与未覆盖项

- **工单**：未执行任何工单流程；无创建、回复、修改、关闭请求；官方 55 条事件无 ticket/support 动作。概览加载可能发起工单只读 GET，未产生写操作。
- **源码**：未修改任何 `server/`、`web/`、`test/` 源码或运行配置；新增仅为 `docs/test-plans/`、`docs/test-reports/` 文档与证据。最终 `git diff --binary` 哈希与基线一致，见 `evidence/git-integrity.txt`。
- **资源保留**：除 §6.2 的一次性主机外全部保留；未清理 VPC/FW/NB/LKE/Volume/PVC/Service/Deployment/Secret/证书/公钥/模板。**本地测试面板与 headless Chrome 已在取证结束后停止，云端资源不受影响。**
- **TLS 限制**：无测试方可完成 ACME 的域名，使用自建 Root CA → Intermediate → Leaf（SAN `*.sslip.io`）验证；根证书仅通过运行期 `CREDENTIAL_TRUSTED_ROOTS_FILE` 信任。真实公开 CA 链、真实域名、浏览器公开信任链行为未覆盖；TLS 1.3 连接验证成功，但不能据此推断公开 CA 兼容性。
- **UI 路径限制**：在真实环境走了关键 UI 流程（凭据查看、防火墙创建/编辑、模板创建、快速创建、LKE 创建、Explorer Service 创建、删除确认、页面巡检）；SSH 上传、模板编辑、删除一次性主机任务、LKE 扩容、Deployment、PVC、TLS annotations 走面板 API/BFF；证书上传与 Secret 写入通过 API/kubectl。具体见各用例注记。
- **未覆盖**：LKE HA 开启、ACL 写入、版本升级、节点池/PVC/Service/集群删除（为保留资源）；平台 LB 证书替换/轮换（因 NB 未创建）；只读/缺 scope Token 的权限拒绝真实测试（仅有一个 `*` Token；对应逻辑由既有 mock 测试覆盖）；NodeBalancer 节点增删（可选）；公开 CA；多账号隔离；工单；置放群组创建/编辑；镜像复制/私有镜像；2FA。
- **已知数据不一致**：D-01、D-04、D-07 所列为实测，不是估算。
- **环境依赖**：`/lke/clusters/{id}/dashboard` 当前返回空 URL；NodeBalancer `/stats` 在创建初期短暂报 `Stats are unavailable`，稍后恢复 200；这些为环境/时序观察，不单独计为项目缺陷（Dashboard UI 空态见 D-09）。

## 8. 证据索引

所有脱敏证据位于 `docs/test-reports/evidence/`（运行期原始数据、Token、私钥、管理员密码仅在系统 TEMP，不随仓库交付）。

| 证据 | 内容 |
|---|---|
| `live-test-results.json` | 52 条用例的机器可读状态、摘要、证据关联、P0/P1 统计 |
| `resource-inventory-final.json` | 最终资源、关系、官方原始字段与价格输入 |
| `initial-state.json` / `vpc-probe.json` | 起始状态、VPC 能力缺口与夹具 |
| `credentials-v1.json` / `credential-negative-and-update.json` | SSH/证书上传、校验、脱敏、更新与负向 |
| `firewall-create-edit.json` / `firewall-edit-rules.json` / `firewall-block-verification.json` | 防火墙创建、v2 更新、真实阻断与设备 |
| `template-preflight-main.json` / `template-edit-v2.json` | 模板创建、preflight、v2 编辑 |
| `host-create-result.json` / `host-{shutdown,boot,reboot,delete}.json` | 主机任务、SSH/云初始化依据、生命周期、删除 |
| `nodebalancer-{preflight-blocked,create-blocked,fallback-create,fallback-detail,manage,served-certs}.json` | D-01/D-02 证据、官方补位请求与 TLS/反代结果 |
| `pvc-block-storage.json` / `pvc-volume-attached.json` | PVC→PV→Volume→attach 证据 |
| `lke-{create,detail-ready,version-discrepancy,manage-readback}.json` | LKE 生命周期、版本误判、标签/ACL/Dashboard |
| `lke-service-{auto-nodebalancer,tls-update-request,tls-result}.json` | Service→CCM NB→TLS 自动注入 |
| `k8s-deployment-*.json` / `k8s-pvc-delete-probe.json` | Deployment 管理、日志、PVC 删除 405 探针 |
| `instance-readbacks-and-impact.json` / `cross-module-readbacks.json` | 实例事件/影响面、跨模块集合/概览/账单/流量 |
| `credential-usage-after-delete.json` | D-07 SSH 使用量过期 |
| `final-external-verification.json` / `firewall-block-verification.json` | SSH、TLS、HTTP/HTTPS 转发、防火墙阻断 |
| `ui-page-sweep.json` / `negative-validation.json` | UI 15 页巡检、负向校验 |
| `baseline-tests-default.txt` / `baseline-tests-lke.txt` | 59/59 + 1/1 基线 |
| `git-integrity.txt` | 源码差异哈希、git 状态 |
| `git status` 基线/最终 | 仅新增 docs 测试交付物；源码 diff 不变 |
| `screenshots/` | 16 张精选真实 UI 截图（见下） |

**精选截图**：

- [01 模板：平台 SSH 公钥 + VPC + 防火墙](evidence/screenshots/01-boot-template-platform-key-vpc-firewall.png)
- [02 主机快速创建任务进行中](evidence/screenshots/02-host-provisioning.png)
- [03 LKE 节点池被误标“待回收”](evidence/screenshots/03-lke-false-recycle-warning.png)
- [04 LKE Explorer 真实集群](evidence/screenshots/04-lke-explorer-overview.png)
- [05 创建 LoadBalancer Service（UI）](evidence/screenshots/05-lke-service-create-form.png)
- [06 一次性主机删除确认（UI）](evidence/screenshots/06-delete-disposable-host-confirm.png)
- [07 补位 NodeBalancer 详情与真实节点 UP](evidence/screenshots/07-nodebalancer-fallback-detail.png)
- [08 VPC 拓扑：主机 + NodeBalancer 预留](evidence/screenshots/08-vpc-topology-host-nodebalancer.png)
- [09 LKE PVC Bound（无创建按钮）](evidence/screenshots/09-lke-pvc-bound.png)
- [10 LKE Service External IP 与 80/443](evidence/screenshots/10-lke-service-external-ip.png)
- [11 删除后凭据仍显示 2 台主机](evidence/screenshots/11-credentials-usage-stale-after-delete.png)
- [12 NodeBalancer 创建被阻断：主机显示无私网 IP，UI 自动选中 K8s 节点](evidence/screenshots/12-nodebalancer-preflight-blocked-no-private-ip.png)
- [13 LKE 创建确认](evidence/screenshots/13-lke-create-confirm.png)
- [14 删除一次性主机完成](evidence/screenshots/14-delete-host-done.png)
- [15 防火墙新建编辑器](evidence/screenshots/15-firewall-create-editor.png)
- [16 防火墙规则编辑器（空地址草稿）](evidence/screenshots/16-firewall-rule-editor.png)

## 9. 后续动作（按优先级）

1. **先修 D-01 的 IP 数据适配**（`/linode/instances/{id}/ips` 新对象结构、`inst.ipv4` 不再含 VPC IP），并同步修 `boot.fetchInstanceIps`、`loadbalancers.privateIpv4/options/preflight`、`instance impact nbNodes`；加真实结构契约测试。
2. **同时修 D-02 的 NodeBalancer 创建契约**：按 v4.215.0 传 `vpcs`/`subnet_id`/内联 configs+nodes（或核实等价两步），并用真实账号重新执行平台创建 + 平台证书自动注入 + 轮换。
3. **补 D-03 VPC 创建**（UI + 路由 + 校验 + 真实写入），再复跑“创建 VPC → 创建带私网主机 → NB 后端”整链。
4. 修复 D-04 版本比较（只比较 major.minor，patch 不得触发待回收），增加真实版本回归，阻止误点回收。
5. 修复 D-05 的 PVC 创建 UI 与 Service TLS/Secret 通路，D-06 的 PVC 删除 allow-list 键名；补 D-07 usage 统计与删除守卫准确性；清理 D-08 文案、处理 D-09 空 Dashboard。
6. 修复后按 [修改建议文档](2026-12-26-linode-lumen-modification-guide.md) §6 的回归清单重新执行；验收标准是**平台自身路径**完成，而不是官方 API 补位。

**测试结论**：真实云能力已验证，保留资源完整；当前项目版本**不应宣称真实环境全链路可用**，应视为“核心 LKE/K8s 与主机/防火墙主流程可用，VPC 创建与平台 NodeBalancer 主路径待修复”。本次未修改代码，修复工作留待后续。

---

*报告生成：2026-12-26T07:38Z 左右（UTC）；证据以 `docs/test-reports/evidence/` 为准。敏感信息已脱敏；原始运行期目录仅在测试机 TEMP，不随仓库提交。*
