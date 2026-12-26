# LUMEN 真实环境测试 · 后续修改建议与设计修正指南

| 项目 | 内容 |
|---|---|
| 文档版本 | v1.1（补充修复实施状态；原修复方案内容保留） |
| 日期 | 2026-12-26（UTC） |
| 适用代码基线 | `C:\Project\Linode\linode-lumen` @ `0f35a1ded70c862971db3cce0d0a0a44b850c66d`（含测试前未提交的防火墙改动） |
| 关联报告 | [2026-12-26-linode-lumen-real-e2e-test-report.md](2026-12-26-linode-lumen-real-e2e-test-report.md) |
| 约束 | 初版仅给定位、方案、测试与验收建议，未改源代码。**2026-12-26 修复轮已按本指南完成 D-01～D-09 的代码修复与真实回归，详见 [修复与全量回归报告](2026-12-26-linode-lumen-fix-regression-report.md)。** 本指南保留为设计依据与回归验收清单。 |

> **修复顺序铁律：先 D-01，再 D-02；VPC 创建（D-03）与版本误报（D-04）可并行；最后处理 UI 缺口与一致性项。** D-01 是当前主路径的第一道门；只修 D-02 而不修 D-01，真实用户仍会在 UI/preflight 被拒。

> **实施状态（2026-12-26 修复轮）**：D-01、D-02、D-03（均为 P0）与 D-04～D-09 已全部修复并在真实 Linode 环境复测通过；未留下已知原问题。自动化测试 108/108 pass，真实回归 32/32 项通过。详细状态、资源变化与边界见 [修复与全量回归报告](2026-12-26-linode-lumen-fix-regression-report.md)。下文 §3～§7 的修复设计已基本照此落地，实际代码位置以当前工作区为准。

## 1. 结论回顾

真实测试中，底层 Linode 能力可以完成以下链路：

```
VPC(10.42.0.0/24) → 主机(10.42.0.2, 公网 172.236.143.26, 平台 SSH 公钥)
                  → Nginx 反代 → NodeBalancer(HTTPS 443 + HTTP 80, 平台证书)
                  → HTTPS 证书指纹验证 + 真实转发
LKE → Service(LoadBalancer) → CCM 自动创建 NodeBalancer → TLS Secret 自动注入 HTTPS
    → PVC → CSI 自动创建/挂载 10Gi Volume
```

**但当前项目自身路径没有完整走通**，核心原因是 **D-01**（VPC 私网 IP 数据结构适配）、**D-02**（NodeBalancer 请求契约）与 **D-03**（VPC 创建缺失）。此外 D-04 有危险误导，D-05/D-06 影响 LKE 存储与 TLS 的可用性。请按以下优先级处理。

### 1.1 修复优先级总表

| 编号 | 级别 | 问题 | 首个应改位置 | 验收重点 |
|---|---|---|---|---|
| D-01 | P0 | VPC IP 识别错误，阻断 NB 且漏报 impact | `server/boot.js:552-560`；`server/loadbalancers.js:52-54`；`server/index.js:913` | 主机任务 `privateIPv4=10.42.0.2`；NB preflight 通过；impact 列出 NB 节点 |
| D-02 | P0* | NodeBalancer 请求不符合 v4.215.0 | `server/loadbalancers.js:186-202,224-234` | 平台 UI 创建 NB 成功；HTTPS/证书/后端健康/转发；证书轮换 |
| D-03 | P0 | 无 VPC 创建 UI/API | 新增服务/路由/页面；`server/linode.js:202` 补 scope | UI 创建 VPC+子网；只读 Token 禁用；列表/详情回读 |
| D-04 | P1 | LKE patch 版本误判“待回收” | `web/views/lke.js:204-205`；`server/index.js:1056-1062` | 1.37 集群 + 1.37.1 节点不出现待回收；旧 minor 仍正确提示 |
| D-05 | P1 | 缺 PVC 创建 UI、TLS annotations/Secret UI | `web/views/lke-explorer.js`；`web/views/lke-service-create.js` | UI 创建 PVC→Bound→Volume；UI 配置 TLS→CCM 443 |
| D-06 | P1 | PVC 删除 405（键名不匹配） | `server/kube.js:288` | PUT/GET 正常；DELETE 到 K8s，能成功/423 等真实返回 |
| D-07 | P2 | 凭据引用/使用量与真实资源不一致 | `server/boot.js:703-724`；证书 usage 说明 | 删除主机后 hosts=1；证书引用口径清楚 |
| D-08 | P2 | 防火墙编辑页残留 Mock 文案 | `web/views/firewall-editor.js:346` | 真实数据源不出现 Mock 字样 |
| D-09 | P2 | Dashboard 空 URL 无提示 | `web/views/lke.js` Dashboard 按钮处理 | url 空时禁用/说明，不呈现死按钮 |

\* D-02 是按 v4.215.0 schema 与补位成功实验得出的高置信度结论；D-01 修复后应**立刻**做真实平台创建验证，而不是只跑 mock。

## 2. 必须先对齐的 API 事实（2026-12-26 实测 / OpenAPI v4.215.0）

### 2.1 实例 IP 的结构已经变化

测试账号实例 `114853875`：

```json
GET /v4/linode/instances/114853875
{
  "ipv4": ["172.236.143.26"],
  "ipv6": "2600:3c15::2000:9fff:fe4c:df3f/128"
}
```

`GET /v4/linode/instances/114853875/ips` 当前返回的是**对象**，不再是数组：

```json
{
  "ipv4": {
    "public": [{"address": "172.236.143.26", "public": true}],
    "private": [],
    "shared": [],
    "reserved": [],
    "vpc": [
      {"address": "10.42.0.2", "vpc_id": 961245, "subnet_id": 1313274,
       "active": true, "interface_id": 17227434}
    ]
  },
  "ipv6": {"slaac": {}, "link_local": {}, "global": [], "vpc": []}
}
```

`/linode/instances` 列表和实例详情里的 `ipv4` 当前只含公网地址；VPC 地址只在 `/ips` 的 `ipv4.vpc[]` 中。旧代码把 `/ips` 当数组、把 `inst.ipv4` 当全部地址来源，必然拿不到 VPC 私网 IP。

VPC IP 的接口 `/vpcs/{vpcId}/ips` 仍返回分页数组，且包含 `nodebalancer_id` 保留记录；不要混淆两者。

### 2.2 NodeBalancer 当前创建契约

以 [Linode API v4.215.0 OpenAPI](https://github.com/linode/linode-api-docs/tree/v4.215.0) 与本次真实补位请求为准：

- `POST /v4/nodebalancers` 顶层 `vpcs` 用来声明 VPC 后端路由：
  ```json
  "vpcs": [{"subnet_id": 1313274, "ipv4_range": "10.42.0.240/30"}]
  ```
- 创建请求可带顶层 `configs[]`，每个 config 都要有 `nodes[]`；HTTPS config 同时带 `ssl_cert`、`ssl_key`。补位成功的最小形状：
  ```json
  {
    "label": "lumen-e2e-1226-nb",
    "region": "sg-sin-2",
    "type": "common",
    "vpcs": [{"subnet_id": 1313274, "ipv4_range": "10.42.0.240/30"}],
    "configs": [
      {"protocol": "https", "port": 443, "check": "http", "check_path": "/healthz",
       "ssl_cert": "<leaf+intermediate PEM>", "ssl_key": "<leaf key PEM>",
       "nodes": [{"label": "rp-https", "address": "10.42.0.2:80",
                  "weight": 100, "mode": "accept", "subnet_id": 1313274}]},
      {"protocol": "http", "port": 80, "check": "http", "check_path": "/healthz",
       "nodes": [{"label": "rp-http", "address": "10.42.0.2:80",
                  "weight": 100, "mode": "accept", "subnet_id": 1313274}]}
    ]
  }
  ```
- 单独 `POST /nodebalancers/{id}/configs` 的 schema 也把 `nodes` 列为必填；VPC 后端的 node 需要 `subnet_id`。旧的两步式“无 nodes 建 config，再逐个建 node”不再可靠；应改为内联配置/节点，或至少按新 schema 在创建 config 时同时传 nodes。
- 补位 NB #2808518 用上述形状创建成功：443/80 两配置均 UP，证书指纹和实际 TLS 握手一致，VPC 后端通过 `10.42.0.240/30` 可达。详见 `evidence/api-contract-fallback-notes.json`、`evidence/nodebalancer-fallback-create.json`。

### 2.3 VPC 创建与 OAuth scope

- 当前 API 的创建端点是 `POST /v4/vpcs`；项目 BFF 没有此路由。
- 当前 OAuth scopes 中存在 **`vpc:read_only` / `vpc:read_write`**；现有 `server/linode.js` 的 `SCOPE_KEYS` 没有 `vpc`。这意味着：
  - 只按旧 README 配了 `VPCs 只读` 的 Token，在新增 VPC 创建后必须升级为 `vpc:read_write` 才能创建；
  - 在新增功能前，`parseScopes` 对 `vpc` 的忽略会使 VPC 的只读/读写能力和按钮状态不可靠；
  - Token 若为 `*`（本次测试 Token）则全部可用。
- 另：当前 API 文档把 `/vpcs` 等操作列在新的权限模型下；建议用最小真实 Token 验证 `vpc:read_only` 可读、`vpc:read_write` 可写。不能只依赖通配 Token 测试。

### 2.4 LKE 节点版本

- 集群：`k8s_version: "1.37"`；节点池实际节点的 Linode image：`linode/debian13-kube-v1.37.1`。
- LKE 升级单位是 minor；节点镜像带 patch 是正常的。`1.37.1` 不应与 `1.37` 做严格字符串不等比较。

### 2.5 StorageClass 与 TLS Secret

- 当前真实 LKE 集群的两个 StorageClass：`linode-block-storage`（Delete/Immediate）与 `linode-block-storage-retain`（Retain/Immediate），**均没有 default 注解**。
- CCM 的 TLS 注入以同一 namespace 的 `kubernetes.io/tls` Secret 为准；Service 的 `linode-loadbalancer-port-443` annotation 指明 `tls-secret-name`。当前项目 BFF 将 `secrets` 设为只读，没有 Secret 写入入口。

## 3. D-01 修复方案：统一“实例网络信息”解析

### 3.1 目标

让所有读取实例网络信息的地方使用同一份“当前 API 兼容”的结果：

```
{ publicIPv4, vpcIPv4, legacyPrivateIPv4, vpcId, subnetId, ipv6 }
```

兼容范围：当前对象形状（`ipv4.public/private/vpc`）+ 旧数组形状（若回滚/旧账户返回）。不要简单保留 `inst.ipv4` 作为唯一来源。

### 3.2 建议修改点

1. **`server/linode.js` 新增纯函数**（名字可自定，例如 `normalizeInstanceIps`）：
   - 输入为 `/linode/instances/{id}/ips` 的原始响应；
   - 若 `Array.isArray(input)` 按旧结构解析（`type==='ipv4'`、`public` 等）；
   - 若为对象：`publicIPv4` 取 `ipv4.public[0]?.address`；`legacyPrivateIPv4` 取 `ipv4.private[0]?.address`；`vpcIPv4/vpcId/subnetId` 取 `ipv4.vpc[0]` 的对应字段；`ipv6` 取 `ipv6.slaac/global`；
   - 输出稳定字段，并且对 `public/private/vpc` 缺失提供空值。
   - 纯函数单元测试应覆盖对象形状、旧数组、VPC IP 活跃/非活跃、空值。

2. **`server/boot.js:552-560` `fetchInstanceIps`**：
   - 改用 `linodeFetch(..., {cache:false})` 获取 `/linode/instances/${id}/ips`，**不要用 `fetchAll`**（对象响应没有 `.data` 数组）；
   - 用上面的归一化函数；`privateIPv4` 优先取 `vpcIPv4`（兼容旧 `legacyPrivateIPv4`）；`publicIPv4` 取 `publicIPv4`；`private_only` 时不要返回公网；
   - `network` 步骤在实例 `running/offline` 后等待 VPC 接口 `active`（本次实例创建后 `/ips.ipv4.vpc[0].active` 在 running 后才为 true；不要只抓一次就缓存为空）；
   - 任务 JSON 的 `hosts[0].privateIPv4` 记录该 VPC 地址，`publicIPv4` 记录公网；后续 UI 立即显示。注意 `server/boot.js:614-632` 两处调用不必重写，修函数即可覆盖；如需要可把 `subnetId/vpcId` 一并回填。
   - 兼容既有 `boot.integration.test.js` 的 mock 形状；测试 mock 不能只测旧数组，需加入当前对象形状。

3. **`server/loadbalancers.js:52-54` `privateIpv4` 和 options/preflight**：
   - 不要在 `privateIpv4(inst)` 中仅读 `inst.ipv4`；为每个账号实例解析 `/linode/instances/{id}/ips`（可用小并发，例如 4–8）或提前汇总 VPC IP 映射；
   - `options.instances[]` 返回：`privateIPv4` 使用 VPC 地址（没有 VPC 时回退旧私网）、`vpcId`、`subnetId`、`publicIPv4`；
   - preflight 节点解析时保留 `subnetId`，并检查所选后端是否在同一 VPC/子网；同一 NodeBalancer 只支持一个 VPC，应明确警告跨 VPC 后端不可混选；
   - 确认 `options` 的前端字段兼容；UI 显示“VPC 10.42.0.2 · subnet …”比仅显示“私网”更清晰。

4. **`server/index.js:913` destroy impact**：
   - `nodeMatchesIps` 的 IP 列表应包含 `publicIPv4`、`legacyPrivateIPv4`、`vpcIPv4`（不带端口）；可先用该主机 `/ips` 或已预取的网络映射；
   - 目标：`GET /api/accounts/:a/instances/:id/impact` 返回 `nbNodes` 至少包含补位 NB 的 443/80 两个节点（`lumen-e2e-1226-nb-edge`, port 443/80, node label `rp-https`/`rp-http`, address `10.42.0.2:80`）；删除确认页才能正确警告用户。
   - 同样检查 `web/views/instances.js` 的破坏确认文本是否使用 `nbNodes`；必须显示受影响 NB。

5. **可选但建议：实例详情返回/展示 `ips`**：
   - 在 `GET /api/accounts/:a/instances/:id` 中附加统一解析后的 `ips`（或单独 `/ips` BFF），UI 实例详情显示 VPC IP/网关；当前 API 的 `inst.ipv4` 不再含私网，仅 VPC 详情能看到，用户排障不便。

### 3.3 验收

- 新建带 VPC 的主机完成后：任务 `hosts[0].privateIPv4 == "10.42.0.2"`；UI 任务页显示私网 IP；
- `GET /api/nodebalancer-options` 中该主机 `privateIPv4` 非空，`subnetId` 正确；
- `POST /api/nodebalancers/preflight` 合法请求 `ok:true`，不再出现“无私网 IPv4”；
- `GET /api/accounts/.../instances/114853875/impact` 的 `nbNodes` 包含两条真实 NB 节点；
- 旧 mock/旧数组回归仍通过；新增真实形状 fixture 测试。

## 4. D-02 修复方案：NodeBalancer v4.215.0 创建编排

### 4.1 关键设计决定

- **不要只修 D-01 后直接提交旧的 `POST /nodebalancers` → `POST configs` → `POST nodes` 三步**。当前 schema 与补位实测都要求 config 带 `nodes`，VPC 后端要 `vpcs`/`subnet_id`。
- 最稳妥的最小改动是：**一次 `POST /nodebalancers` 内联 `vpcs` + `configs[].nodes`**（与补位实验完全一致）。若出于代码结构必须分步，则创建 NB 后创建每个 config 时必须带 `nodes`，并在 node 中带上 `subnet_id`；但失败回滚/残留风险更大，应优先内联。

### 4.2 建议修改点

1. **`server/loadbalancers.js` 预检/解析结果**：
   - 节点解析结果加入 `subnetId`（来自 D-01 的统一网络信息）；
   - 校验所有节点属于同一个 VPC/子网；若混选，preflight 直接拒绝并说明 NodeBalancer 只能有一个 VPC 后端；
   - 为每个节点解析 `address = ${vpcIPv4}:${backendPort}`（HTTP 节点用 `httpBackendPort`）；
   - 选定要预留的 `/30`：`vpcs[0].ipv4_range` 需要是 VPC 子网内、未被主机/VPC 网关/其他 NB 占用的空闲范围。可用：
     - 对子网 CIDR 做 `/30` 枚举并排除已占用地址；或
     - 先尝试 `ipv4_range_auto_assign: true` 配合子网范围（需在真实环境验证该字段行为）；
     - 无论哪种，preflight 应能说明“将使用哪个 VPC 子网与 `/30`”；无可用范围时阻止创建；
   - 在没有 VPC 后端（纯 legacy private）时应省略 `vpcs`，保持旧场景。
2. **`configBodies`（186–202）与 `create`（204–257）**：
   - 将 certificate PEM、节点和 `subnet_id` 纳入内联 config；HTTPS 与 HTTP 两个 config 各带 `nodes`；
   - 顶层 body 增加 `vpcs:[{subnet_id, ipv4_range}]`（VPC 后端时）；
   - 不再调用“空的 `/configs` + 单独 `/nodes`”旧序列；
   - 若仍保留分步方案，必须用真实 schema 验证，不要假设旧 API 行为；
   - 保留原有幂等（`idempotencyKey`）与失败回滚；回滚时注意 `nodebalancer` 可能已经包含 configs，`DELETE` 需成功；记录实际响应。
3. **证书自动注入**：
   - `ssl_cert`/`ssl_key` 放入 HTTPS config 创建请求（如补位）；不在日志/响应中输出 key；
   - 创建后验证 `ssl_commonname`/`ssl_fingerprint` 并回读；如不匹配，返回明确错误并记录。
4. **面板/UI 字段**：
   - 预检 summary 展示 VPC/子网、`/30` 范围、节点地址；失败时说明是 IP 数据问题、路由范围问题还是证书问题，不能只显示笼统的“无私网”。
   - 当前 UI 在无合适主机时会自动选中 LKE 节点（见 `evidence/screenshots/12-...png`）。D-01 修复后应优先选择目标主机，但建议在后端 preflight 也明确要求节点来自“用户选定实例”；不要默默选中 K8s worker 作为默认（见 §8.1 可选改进）。

### 4.3 验收（真实环境，不能用补位）

1. 使用 VPC 内主机 + 平台证书，从 UI 完成“创建负载均衡”；结果必须是项目代码调用官方 API 成功，`lb-records.json` 有记录；
2. NB 配置：443 HTTPS + 80 HTTP，`nodes_status` 两端口均 `UP`，节点地址为 `10.42.0.2:80`，`vpcs` 保留区建立；
3. `ssl_commonname=*.sslip.io`，API 指纹与实际 `openssl s_client` 叶证书一致；
4. 经 NB 的 HTTP/HTTPS 反代 200，XFF/XFP/自定义头正确；
5. 平台 `lb-records` 关联该 NB；证书 `usage.total=1`，资源引用显示正确；证书替换→“待更新”→显式“更新监听”后新证书生效（NB-06 之前被 BLOCKED）。

## 5. D-03 修复方案：VPC 创建（需求缺口）

### 5.1 最小可行范围

用户要求“从创建 VPC”；先补齐**创建 VPC（含至少一个子网）**与列表/详情回读，不必须一次性做 VPC 删除/子网全部编辑能力。建议明确哪些写操作本轮纳入范围，避免再次出现“UI 看起来支持、后端没有”的落差。

### 5.2 后端设计

1. `server/linode.js`：
   - 将 `vpc` 加入 `SCOPE_KEYS`（`X-OAuth-Scopes` 如 `vpc:read_only vpc:read_write` 应正确解析）；`SCOPE_KEYS` 补 `vpc` 后，旧的全 scope 测试仍兼容；
   - `COLLECTIONS.vpcs` 使用 `scopeKey: 'vpc'`，建议用范围 `vpc:read_only`；没有 `vpc` scope 时不应静默请求/展示。
2. 新增 `server/vpcs.js`（与 firewalls.js 类似的服务类）：
   - `options(accountId)`：返回可创建账号、区域能力过滤（有 `VPCs` capability，如 `sg-sin-2` 等）；
   - `create(body)`：校验 `label`（1–64 ASCII 字母/数字/连字符、不能 `--`）、`region`、可选 `description`（≤255）、`subnets` 至少 1 个（`label` + RFC1918 `ipv4` CIDR，禁止与 `192.168.128.0/17` 冲突、子网不重叠、prefix 1–29）；生成 `POST /vpcs` body；
   - 权限：`requireScope(account, 'vpc', 'read_write', 'VPC')`；不依赖通配 `*`；
   - 错误映射：保留官方 `errors[].reason`，重名等给出可操作提示；
   - 可选：新的子网添加接口，但先确保单次创建可带子网。
3. 路由（`server/index.js`）：
   - `GET /api/vpc-options?accountId=`
   - `POST /api/vpcs`
   - 视需要 `POST /api/accounts/:a/vpcs/:id/subnets`、`PUT`/`DELETE`（不必须本轮）
   - 写后清缓存/失效，列表/详情立即回读；记录操作日志/事件由官方生成。
4. Token 权限说明更新：README 与凭据页建议权限从“VPCs 只读”改为按需说明“VPCs 读写（如需创建 VPC）”；旧 Token 的 `vpc:read_only` 应在前端禁用新建并显示原因，服务端返回 403。
5. Mock 与测试：
   - `test/mock-api.js` 支持 `POST /vpcs`、`GET /vpc-options`、重复/非法 CIDR、只读 Token 403；
   - 新增 `test/vpcs.integration.test.js` 并加入 `package.json` `npm test` 与 `test:integration`；
   - 真实只读 Token 的回归（需要另建测试 Token 或 mock）验证“只读可看不可建”。

### 5.3 UI 设计

- VPC 列表页头增加“新建 VPC”，仅账号/Toke 有 `vpc:read_write` 且存在支持 VPC 的区域时可用；
- 全页或抽屉：名称、所属账号（只读）、区域（只列 `VPCs` capability 区域）、描述、子网列表（至少一行：名称 + IPv4 CIDR，可添加/删除）；
- 右侧摘要：区域、子网网段、可用主机数、将预留的允许网段（默认 `10.0.0.0/8`、`172.16.0.0/12`、`192.168.0.0/17` 来自 API）；创建 CTA、前后端校验一致的错误；
- 创建成功后跳转新 VPC 详情或高亮列表，重新加载列表/详情；可选 toast。
- 不要求本次就实现 VPC 删除；但 UI 不显示“删除”假按钮。文档/README 明确边界。

### 5.4 验收

- 使用 `vpc:read_write` Token，在 UI 创建至少含一个子网的 VPC；面板列表/详情/官方 API 回读一致；
- 用新 VPC/子网创建主机（或修改模板引用），主机 VPC IP 出现在 VPC 详情与任务网络信息；
- `vpc:read_only` Token：可查看，新建按钮禁用并说明；直接调用 POST 返回 403；
- `POST /api/vpcs` 的非法 CIDR/重复名称等返回可读 4xx，且不产生资源。

## 6. D-04 修复方案：LKE 版本“待回收”误报

### 6.1 位置与原因

- `web/views/lke.js:204`：`isPoolOutdated = p => !!(p.k8sVersion && p.k8sVersion !== 'mixed' && d.value && p.k8sVersion !== d.value.k8s_version);`
- 同文件 `205` 的 `poolVersionBadge` 同样严格比较。
- `server/index.js:1056-1062` 从节点实例 image `...-kube-v1.37.1` 取完整 patch 版本；集群控制平面只返回 `1.37`。

### 6.2 建议修改

1. 定义版本归一化/比较（**只比较 `major.minor`** 或用现有 `versionCmp`）：
   ```js
   // 示意；不要直接复制到源码前先确认现有版本工具位置
   const minor = v => String(v || '').split('.').slice(0, 2).join('.');
   const isPoolOutdated = p => {
     if (!p.k8sVersion || p.k8sVersion === 'mixed' || !d.value) return false;
     return minor(p.k8sVersion) !== minor(d.value.k8s_version)
       && versionCmp(minor(p.k8sVersion), minor(d.value.k8s_version)) < 0;
   };
   ```
   - 若节点版本比控制平面**高**同一 minor（1.37.1 vs 1.37）→ 同步；
   - 若节点 minor 低于控制平面（例如升级后节点仍 1.36.x，控制面 1.37）→ 待回收；
   - `mixed` 保持不标“待回收”，但保留“节点版本 mixed”的提示以免误判。
2. 更稳妥的服务端方案：在 `GET /api/accounts/:a/lke/:id` 返回每个池的 `versionStatus: 'synced'|'outdated'|'mixed'` 与 `compareVersion` 结果，前端只渲染服务端结果；避免 UI 与 API 各自判断。
3. `poolVersionBadge` 同步使用同一函数；节点列表中的版本显示可以保留 `v1.37.1`（真实 patch），但状态写“与控制平面 1.37 一致（patch 1.37.1）”，不显示“待回收”。
4. 测试：
   - `1.37.1` vs `1.37` → 无待回收；
   - `1.36.4` vs `1.37` → 待回收；
   - `1.37` vs `1.37` → 同步；
   - `'mixed'`/空值 → 不误报；
   - 页面真实集群详情快照测试（可用 mock 返回 controller 版本 1.37 + 节点 image 1.37.1）。

### 6.3 验收

- 重新创建一个 1.37 真实集群（或对当前集群刷新）：顶部无“节点池待回收”，节点池状态不显示待回收；不再出现错误“回收旧版本节点池”的 CTA。**修复前不要点回收**（本次未点，资源已保留）。

## 7. D-05/D-06/D-07/D-08/D-09

### 7.1 D-05：补齐 Explorer 的 PVC 与 TLS 通路

**PVC 创建 UI**

- 在 `web/views/lke-explorer.js` 的 `createMode` 增加 `'pvc'`，在 PVC 页头增加“创建 PVC”按钮；组件可新建 `web/views/lke-pvc-create.js`，复用 Deployment/Service 创建页的布局与 YAML 预览。
- 表单：namespace（已有）、name（DNS-1123）、StorageClass（从 `/api/kube/.../storageclasses?namespace=` 读取，**必须显式选择**——当前真实集群没有 default SC；需显示 reclaimPolicy/绑定模式/是否允许扩容）、访问模式（RWO/ROX/RWX/RWOP 根据实际能力提示，不保证都支持）、容量（GiB 正整数；min 1？验证 API 最小/上限；本次 10GiB 成功）；
- 提交调用已存在 `POST /api/kube/:a/:cluster/pvc?namespace=...`；
- 创建后刷新 PVC/PV、概览 PV/PVC 数量；Pending 时提示等待/原因，不伪造成功；
- 删除前提示保留策略；避免 Retain 卷继续计费的意外（提示“删除 PVC 后 PV/底层卷仍可能保留”）。
- Mock：现有 mock Kube 需要支持 PVC 创建、Bound 事件等，补 UI 测试。

**Service TLS / Secret UI（安全地）**

- 最小路径（不改 Secret 权限模型）：
  - Service 创建/编辑表单增加“高级 annotations / TLS”区域；填写 `tls-secret-name`、SNI 等；自动生成 `linode-loadbalancer-port-443` JSON；保留表单 YAML 预览，禁止任意注入危险字段；
  - 在帮助提示中说明需先在 kubectl 创建 `kubernetes.io/tls` Secret，并显示命令模板（不包含私钥）。
- 推荐路径（更符合“自动注入”的产品目标）：
  - 新增受限 BFF `POST /api/kube/:a/:cluster/tls-secrets`：仅接收 `name`、`namespace` 与平台证书 ID；服务端从凭据中心解密私钥、在服务端生成 `kubernetes.io/tls` Secret，**不向浏览器返回私钥/Secret 数据**；命名空间/名称校验、scope 校验、审计；
  - Service 表单选择该平台证书/已存在 Secret；CCM 完成 HTTPS；服务端事件记录、失败回滚仅限本次创建的 Secret；
  - 保持现有 `secrets` 只读列表与值脱敏；不要开放任意 Secret 读取。
- UI 完成后需真实回归：创建 Service（HTTP）→ 上传/选择 TLS Secret → 更新 annotation → 443 证书指纹与实际一致 → HTTPS 200 → HTTP 200 保留。

### 7.2 D-06：PVC 删除 405

- `server/kube.js:288` 的 allow-list 把 `'persistentvolumeclaims'` 改为 `'pvc'`（与 `KUBE_KINDS.pvc` 一致）；如果希望兼容别名，可在 `kindOf` 之前做 alias 映射，但不要两套不一致键名。
- 新增测试：`DELETE /api/kube/:a/:cluster/pvc/default/xxx` 应进入 Kubernetes DELETE（mock 返回 200/404 或 K8s 的真实错误），而不是本地 405；UI 删除按钮仍保留确认和 409/423 反馈。
- **本次未删除任何真实 PVC**；上线前用一次性测试 PVC/独立测试集群验证，避免误删保留数据。

### 7.3 D-07：凭据使用量/引用统计准确化

- `server/boot.js:703-724` 的 `credentialUsage()` 不应把所有历史 BootJob 的 ready host 都视为当前主机：
  - 最小修复：读取 `loadAccounts()`/调用 `GET /linode/instances`（一次列表即可）得到 live instance IDs 集合；只统计 `h.instanceId` 仍在 live 集合中的 host；`activeJobs` 继续统计 queued/running；
  - 若列表读取失败：保守策略（不要把已删除算作可用引用，或返回 `usageUncertain` 并显示警告）；避免误阻止删除。
  - `lastUsedAt` 可保留历史时间，但应标注“最近创建”。
- 删除守卫 `credentials.deleteSshKey` 使用修正后的 `usage`；测试：创建 2 台 → 删 1 台 → usage hosts=1、templates=1、total=2；再删第 2 台 → hosts=0，可以删除（若无模板引用）。
- 证书引用：现有 `lb-records` 只含平台创建的 LB；对补位/CCM/外部 NB 的引用不可见。建议：
  - 文案改为“本平台创建的负载均衡引用”；或在 `certificateUsage()` 中通过 `GET /nodebalancers` + configs 指纹与实际使用情况补充只读“外部引用”；
  - 若做补充扫描，需明确性能/权限边界与来源，不要把 CCM Secret 管理的证书误当成本平台可更新对象。至少不要显示与实际相反的“LB 引用 0”且无解释。

### 7.4 D-08：移除 Mock 文案

- `web/views/firewall-editor.js:346`：把“静态数据来自本地 Mock 演示账号；实际写入结果以 Linode API 为准。”替换为真实数据源提示，或根据是否 mock 环境动态显示。真实环境不应出现“Mock 演示账号”。
- 检查新防火墙页其他 Mock 残留（grep 全仓库 `Mock 演示`、`Mock`）及 README 旧路径描述。

### 7.5 D-09：Dashboard 空 URL 的 UI 处理

- `server/index.js:1072` 与 `web/views/lke.js` 的 Dashboard 按钮：若 `GET /lke/clusters/{id}/dashboard` 的 `url` 为空/非 http(s)，按钮禁用并显示“当前集群未返回 Dashboard 地址（可尝试重新生成或稍后再试）”；不要打开空链接。
- 可提供“尝试重新生成”不要做破坏性操作（现有 API 没有专用 regenerate dashboard 入口，需另查文档）；至少不呈现死按钮。

## 8. 设计与边界建议

### 8.1 关于“K8s worker 节点被自动选中为默认后端”的 UI 风险

- D-01 阻断时，NodeBalancer 创建页自动把两个 LKE worker 节点选为后端，并把“节点与证书已校验”显示为绿色；如果用户没注意并提交，可能创建一个指向 worker NodePort 的付费 NB，而用户以为后端是反代主机。修复 D-01 后目标主机可选，但建议：
  - 默认不勾选任何后端，要求用户明确选择；
  - 或默认选最近创建的普通主机，并显式显示“来自 LKE 节点池”的警示标签；不要静默把 K8s 节点作为默认。
  - 若确有“把 NodeBalancer 挂到 LKE 节点”的合理场景，需要提示 Service/NodePort 与费用关系。

### 8.2 VPC 与 NodeBalancer `/30` 的分配策略

- 本次手工选 `10.42.0.240/30` 成功。一个 VPC 子网内多个 NB 需要各自独立 `/30`；代码应检查已用地址并让用户/预检可见，避免与主机地址冲突。
- 相关文档：[NodeBalancers and flexible backend connectivity（2026-09-30）](https://techdocs.akamai.com/cloud-computing/changelog/sep-30-2026-nodebalancers-and-flexible-backend-connectivity)、[Create a NodeBalancer API](https://techdocs.akamai.com/linode-api/reference/post-node-balancer)。

### 8.3 关于 Token 最小权限

- 当前 README 推荐“VPCs 只读”；新增 VPC 创建后，必须把权限说明改成：“读/查看可 `vpc:read_only`，创建 VPC/子网需 `vpc:read_write`”。`SCOPE_KEYS` 加 `vpc` 后，凭据页的 scope 展示也要同步。
- 视 API 文档，读取某些 IP 端点可能要求 `ips:read_only` 或其它新 scope；请按最新文档补 README 与实际权限矩阵，并用真实受限 Token 验证，不要只依赖 `*`。
- 现有 `parseScopes` 遇到未知 scope 会忽略；不要让未知新 scope 变成“默认允许写”；UI 的权限门控应与服务端实际校验一致。

### 8.4 关于私有 CA 的测试限制

- 本次用私有 CA + `CREDENTIAL_TRUSTED_ROOTS_FILE` 验证功能；这不能替代公共 CA 证书与浏览器默认信任链。上线前至少在测试账号用一张公开受信证书（或明确标注仅支持私有 CA 的部署）重跑 NB-02/NB-07，并检查证书链、OCSP/吊销、自动续期/替换行为。

## 9. 回归测试与最终验收清单

### 9.1 自动化测试新增/修改

- [ ] `test/linode-ips.test.js`（或既有 core 测试）：对象/旧数组 IP 形状归一化；`1.37.1`/`1.37` 版本比较；
- [ ] `test/boot.integration.test.js`：VPC IP 解析→任务 `privateIPv4` 正确；非 ready/接口 inactive 时等待逻辑；失败路径；
- [ ] `test/nodebalancers.integration.test.js`（或既有首轮测试中已覆盖）：`options`/preflight 使用 VPC IP；`vpcs` + 内联 configs/nodes 的请求形状；旧 mock 更新；证书指纹回读；
- [ ] `test/lke.integration.test.js`：版本状态、PVC 删除 allow-list、usage 计数；
- [ ] `test/vpcs.integration.test.js`：options/CREATE/校验/只读权限；
- [ ] `test/lke` 的 UI（如既有 Chrome CDP 脚本）：无“待回收”误报、PVC 创建 UI、Service TLS UI、Dashboard 空 URL 禁用；
- [ ] 将新增测试加入 `package.json` 的 `npm test` 与 `test:integration`；不要只加入 `test:integration` 而漏掉默认套件。
- [ ] 更新 `test/mock-api.js`：`POST /vpcs`、新 `/ips` 对象形状、NB 新契约（`vpcs`/`configs[].nodes`）、LKE 版本/状态、PVC 删除；
- [ ] 现有 59+1 测试必须全绿；不要放宽旧断言来“适配”新错误。

### 9.2 真实验收用例（修复后按顺序）

1. **VPC 创建（新）**：UI 建 VPC+子网 → 官方 GET 确认 → 列表/详情回读；只读 Token 不能建。
2. **主机 + SSH（回归）**：新 VPC 中创建 1 台，平台公钥注入、SSH 登录、cloud-init；任务 `privateIPv4` 为实际 VPC IP；不再出现 D-01。
3. **平台 NodeBalancer（回归核心）**：UI 选该主机+平台证书，preflight 通过；创建后平台 `lb-records` 有记录；默认/修改 label+throttle；官方 443/80 nodes UP；TLS 指纹与上传证书一致；HTTPS/HTTP 真实反代 200；XFF/XFP/自定义头正确。
4. **证书轮换**：替换证书 v2 → 旧监听仍旧（无自动切换）→ 面板“更新监听” → 重新 TLS 握手为新指纹 → 证书 usage/版本正确；NB-06 从 BLOCKED 变为 PASS。
5. **影响面**：主机的 destroy impact 含 NB 节点，且删除确认列出；删除一次性主机后设备/事件正确。
6. **LKE（回归）**：新建集群详情不再误报“待回收”；扩容 1→2 正常；未启用 HA/ACL 等默认行为保持。
7. **Service→NB（回归）**：UI 创建 HTTP LB → CCM 自动创建 NB/External IP/HTTP 200；UI 配 TLS Secret/annotations → 443 自动证书 → HTTPS 200；CCM NB 在凭据引用/前端可见范围中有明确口径。
8. **PVC→Volume（回归）**：UI 创建 PVC（显式 StorageClass）→ Bound → 自动 Volume→挂载后 attached/io_ready；UI 删除一次性 PVC→真实 K8s 返回/回收策略提示正常（不要删本次保留的 `lumen-e2e-data`）。
9. **查询/事件/凭据一致性**：删除主机后 SSH usage 降为 1；证书引用与实际监听一致或明确“仅平台创建”；全部页面无 console error；工单仍无写操作；git diff 仍为修复本身。

### 9.3 真实环境重测建议（成本与保留）

- 当前保留环境可作为回归夹具继续使用；修复后**优先复用现有资源**做只读/增量验证，避免重复新建。
- 需要重新验证“平台 NB 创建”时，若旧补位 NB #2808518 保留，可先用 D-01/D-02 修复后的代码尝试创建**新的**项目 NB，并保留；不要删除旧资源。
- 需要验证 VPC 创建时，本次账号已有 `lumen-e2e-1226-vpc`；UI 创建新 VPC 后保留并记入台账。
- 若成本敏感，重测前确认旧资源月费（约 $74/月）；不要为了测试随意新建第 3 个 NB 或第 3 个 LKE 节点。
- 本次一次性删除主机已删；如需要重测删除，应另建专用一次性主机并明确预期删除，不作为清理动作。

## 10. 附：关键证据索引与 API 参考

- 计划：[测试计划](../test-plans/2026-12-26-linode-lumen-real-e2e-test-plan.md)
- 结果报告：[真实环境测试报告](2026-12-26-linode-lumen-real-e2e-test-report.md)
- 结果机读：[live-test-results.json](evidence/live-test-results.json)、[resource-inventory-final.json](evidence/resource-inventory-final.json)
- D-01 证据：[host-create-result.json](evidence/host-create-result.json)、[nodebalancer-preflight-blocked.json](evidence/nodebalancer-preflight-blocked.json)、[instance-readbacks-and-impact.json](evidence/instance-readbacks-and-impact.json)
- D-02 证据：[api-contract-fallback-notes.json](evidence/api-contract-fallback-notes.json)、[nodebalancer-fallback-create.json](evidence/nodebalancer-fallback-create.json)、[nodebalancer-fallback-detail.json](evidence/nodebalancer-fallback-detail.json)
- D-03 证据：[vpc-probe.json](evidence/vpc-probe.json)
- D-04 证据：[lke-version-discrepancy.json](evidence/lke-version-discrepancy.json)、[screenshots/03-lke-false-recycle-warning.png](evidence/screenshots/03-lke-false-recycle-warning.png)
- D-05/D-06 证据：[pvc-block-storage.json](evidence/pvc-block-storage.json)、[pvc-volume-attached.json](evidence/pvc-volume-attached.json)、[k8s-pvc-delete-probe.json](evidence/k8s-pvc-delete-probe.json)
- D-07 证据：[credential-usage-after-delete.json](evidence/credential-usage-after-delete.json)
- 外部 API 参考：Linode API v4.215.0 文档（`/vpcs`、`/nodebalancers`、`/lke/clusters`、`/linode/instances/{id}/ips`），以及 [VPC 创建权限/scope 文档](https://techdocs.akamai.com/linode-api/reference/post-vpc)。

---

*本指南仅列建议，未对任何源代码执行修改。修复后请把对应真实回归结果补入测试报告的新版本。*
