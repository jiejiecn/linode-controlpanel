# LUMEN · Kubernetes / LKE 创建与管理 UI 效果图

> **实现状态（2026-12-25）**：以下为审批时的静态设计稿；对应 LKE 集群创建、升级、节点池、ACL / HA 与访问管理已在主程序实现，实机截图见 `docs/screenshots/25`–`31`，功能与接口说明见根目录 [README · LKE 章节](../../README.md#8-lke-集群生命周期--kubernetes-explorer真实功能)。下面“没有修改生产页面或接口”的描述是设计稿交付时的历史状态。

这是一套 **Kubernetes 集群创建、管理、升级与访问控制** 的静态 UI / 交互效果图。设计沿用 [LUMEN 顶栏与设计语言](../navigation-refresh/README.md)，并依据 **Linode API v4 的 LKE 能力**（官方 OpenAPI `4.215.0`，2026-12）设计字段、校验和状态流转。

> 本轮只新增设计稿与静态 HTML / CSS，**没有修改生产页面或接口**。效果图中的版本号、价格、IP、节点名均为演示数据；运行时必须从账号可见的 API 返回读取。

## 交付图片

所有单屏图片为 **1600 × 1000**；总览板为 **3000 × 1840**。

| 图片 | 内容 | 关键交互 |
|---|---|---|
| `00-overview-board.png` | 9 屏总览与 API 映射 | 一眼看完创建 → 管理 → 升级 → 访问控制 |
| `01-clusters.png` | 集群列表与入口 | 创建集群入口、版本可升级提示、HA 角标、Kubeconfig / Dashboard 快捷入口 |
| `02-create-basics.png` | 创建步骤 1：基础与版本 | 集群名、归属账号、地域、Kubernetes 版本、标签；右侧确认栏实时回显 |
| `03-create-access.png` | 创建步骤 2：控制平面与访问 | HA 开关、ACL 开关、IPv4 / IPv6 允许列表、不可逆提示、费用变化 |
| `04-create-nodepools.png` | 创建步骤 3：节点池与最终确认 | 多节点池、规格 / 数量 / 自动伸缩、标签 / 污点摘要、费用与 preflight 全部通过 |
| `05-pool-editor.png` | 添加 / 编辑节点池弹窗（创建与管理共用） | 规格卡、数量、自动伸缩 min / max、标签键值编辑、污点 key / value / effect |
| `06-cluster-overview.png` | 集群详情 · 概览 | 拓扑（控制平面 → 节点池 → 节点）、集群概况、资源分布、容量与连接入口 |
| `07-node-pools.png` | 集群详情 · 节点池（升级后待回收态） | 节点池列表、版本差异、逐池回收 / 编辑 / 删除、回收全部旧版本节点池 |
| `08-upgrade-dialog.png` | 升级控制平面确认弹窗 | 当前 → 目标版本、受影响的节点池、两步升级与回收说明、不可降级与本地存储警告 |
| `09-access-security.png` | 集群详情 · 访问与安全 | ACL 允许列表编辑、HA 只读已启用态、kubeconfig 下载 / 重新生成、Dashboard、scope 说明 |

直接打开对应 `.html` 可编辑原稿；评审 / 分发使用 PNG。`05-pool-editor.html`、`08-upgrade-dialog.html` 使用前一张已渲染 PNG 作为被虚化的背景，因此重渲染时请保留 `render.py` 的顺序（或先渲染 `01`～`09` 再渲染总览板）。

## API 依据与字段映射

依据：[Linode API v4 OpenAPI 4.215.0](https://github.com/linode/linode-api-docs/blob/development/openapi.json)；主要端点：[Create a Kubernetes cluster](https://techdocs.akamai.com/linode-api/reference/post-lke-cluster)、[Create a node pool](https://techdocs.akamai.com/linode-api/reference/post-lke-cluster-pools)、[Update a Kubernetes cluster](https://techdocs.akamai.com/linode-api/reference/put-lke-cluster)、[Update a node pool](https://techdocs.akamai.com/linode-api/reference/put-lke-node-pool)。

| UI 位置 | 请求 / 数据字段 | Linode API 能力与约束 |
|---|---|---|
| 列表、筛选、搜索 | `GET /lke/clusters`、`GET /lke/clusters/{id}`、`GET …/pools` | 集群标签 `label`、`region`、`k8s_version`、`control_plane.high_availability`、`tags`、节点池和节点状态从查询结果聚合 |
| 基础与版本 | `GET /lke/versions`；`POST /lke/clusters` 的 `label / region / k8s_version / tags` | `label` 1–32 字符；`k8s_version` 为 `major.minor`，部署该版本最新补丁；`versions` 只列出当前可用版本 |
| 归属账号、区域 | 账号 Token、`GET /regions`、`lke` scope | 仅列出账号 Token 可用且支持 Kubernetes 的地域；创建后地域不可改 |
| 节点规格与价格 | `GET /linode/types`（`vcpus / memory / disk / price.region_prices`）；控制平面 HA 价格来自 `GET /lke/types` | 节点池的 `type` 是 Linode 实例规格，不是 LKE cluster type；规格卡和价格按当前区域读取。图内 $58 / $60 / $148 为示意 |
| 高可用控制平面 | `control_plane.high_availability` | 默认 `false`；开启后**不可关闭**（不可逆）；控制平面 HA 是付费附加项，文档起价约 $60/月且随区域不同；已有集群从非 HA 升级会替换全部节点并清空本地存储 |
| 控制平面 ACL | `control_plane.acl` 或 `PUT/DELETE /lke/clusters/{id}/control_plane_acl`；`enabled`、`addresses.ipv4[]`、`addresses.ipv6[]` | `enabled: true` 即默认 **DENY**，只允许显式列出的地址 / CIDR；启用 ACL 是不可逆操作（之后只能切换开关与更新规则）；首次生效可能因 DNS 传播等待数小时 |
| 节点池 | `node_pools[]`：`type`（必需）、`count`（必需）、`autoscaler {enabled,min,max}`、`labels {}`、`taints [{key,value,effect}]`、`tags[]` | `POST /lke/clusters/{id}/pools` 添加；`PUT …/pools/{poolId}` 更新数量、标签、污点、自动伸缩；**labels / taints 整组覆盖**并原地应用到现有节点；数量减少或删除节点池会删除 Linode 并清除本地盘数据 |
| 污点效果 | `taints[].effect` | 仅 `NoSchedule` / `PreferNoSchedule` / `NoExecute`；key、value、effect 均必填 |
| 节点池编辑弹窗 | 上述 `POST` / `PUT` 字段 | 数量、自动伸缩、标签、污点都复用同一个编辑器；在创建流程中是草稿，在详情页中是即时保存 |
| 节点池回收 | `POST /lke/clusters/{id}/pools/{poolId}/recycle`、`POST …/nodes/{nodeId}/recycle` | 逐台删除并用新版本重建节点；Pod 重新调度，本地存储可能丢失；升级后需回收才会让现有节点运行新版本 |
| 版本升级 | `PUT /lke/clusters/{id}` 的 `k8s_version` | **只能升级到下一个最新次版本**；不能降级；升级控制平面不会自动重建现有工作节点，节点需回收后才会运行新版本 |
| kubeconfig / Dashboard | `GET /lke/clusters/{id}/kubeconfig`（base64、敏感）；`GET …/dashboard`；`DELETE …/kubeconfig` / `POST …/regenerate {kubeconfig:true}` | kubeconfig 下载与 Dashboard 获取需要 `lke:read_write`；重新生成 kubeconfig 使旧文件失效；首次创建后 API Endpoints 和 kubeconfig 可能需要 2–5 分钟才就绪 |
| 删除集群 / 节点池 / 节点 | `DELETE /lke/clusters/{id}`、`DELETE …/pools/{poolId}`、`DELETE …/nodes/{nodeId}` | 删除前说明工作负载、节点、本地存储与关联资源（NodeBalancer、PVC）的影响 |
| 权限 | `lke:read_only` 与 `lke:read_write` | 只读 Token 可以看列表与详情；创建、修改、回收、删除、下载 kubeconfig 与修改 ACL / HA 需要 `lke:read_write`；不足时按钮禁用并显示原因 |

### 未纳入本轮效果图的 API 字段

为避免把 LKE Enterprise / beta 能力混入 Standard 创建流程，以下字段没有出现在 UI 中：`tier`（standard / enterprise）、`stack_type`（IPv4 / IPv6 双栈）、`vpc_id` / `subnet_id`（Enterprise 双栈网络）、`audit_logs_enabled`、`apl_enabled`、节点池 `k8s_version`、`update_strategy`（LKE-E 滚动策略）、节点池 `label`（beta）、`disks` / `disk_encryption`（自定义磁盘布局与本地加密）。这些应在确认账号已开通 Enterprise / beta 后，作为单独流程设计；不能按普通 LKE 的字段直接渲染。

## 交互与状态约定

### 创建流程（01 → 05 → 07）

1. **步骤门控**：步骤 1 必须先有合法名称（1–32 字符）、可用版本、归属账号与地域；步骤 2 校验 ACL 地址 / CIDR（IPv4 与 IPv6 分别提交）及 HA 选项；步骤 3 至少一个有效节点池，`count ≥ 1`，`autoscaler.min ≤ max`（API 要求 min / max 同时出现，默认取 count）。未满足时“下一步 / 创建集群”禁用，并在对应字段下方给出原因。
2. **右侧确认栏始终可见**：随步骤实时回显名称、账号、区域、版本、HA、ACL 条数、节点池数、节点 / vCPU / 内存与估算费用；费用只做估算并写明不含流量、块存储、NodeBalancer 与自动伸缩可能增加的费用。
3. **提交**：点击创建后按钮进入 loading 并防重复提交；`POST /lke/clusters` 成功后返回列表 / 详情，集群进入异步创建态（通常 2–5 分钟）。创建中禁用 kubeconfig 下载，显示进度；服务端以 `GET` 轮询 / events 判断控制平面和所有节点就绪，页面每 10 秒刷新未就绪节点（沿用当前实现）。
4. **失败**：API 返回 400 / 401 / 403 / 429 / 5xx 时在确认栏或顶部 toast 展示 `errors[].reason`，保留草稿不清空；重试需重新提交，不伪造成功。`GET` 返回的节点池或节点少于期望时保持“创建中”，不显示“运行中”。
5. **草稿与返回**：点击「上一步」保留各步输入；离开创建页（返回列表 / 取消）需二次确认丢失草稿。效果图为静态状态，代码实现时建议在 `store` 中保留一次创建会话。

### 节点池编辑（05）

- 同一弹窗复用于“添加节点池”和“编辑节点池”。编辑已存在池时显示 `PUT …/pools/{poolId}` 的现有值；创建流程中只把结果加入 `node_pools[]` 草稿。
- 规格卡来自 `GET /linode/types`（按地域价格覆盖）；修改规格不属于 `PUT` 可更新字段（`type` 不可更新），编辑已有节点池时规格只读，需删除后重建。HA 控制平面的价格则来自 `GET /lke/types` 的区域价格。
- 开启自动伸缩后显示 min / max；默认 min / max 可取当前 count；保存前校验范围与正整数。
- 标签 / 污点编辑：支持多行键值；标签 key / value、污点 key / value 按 Kubernetes 命名规则校验，污点 effect 三选一。保存时整组替换而不是追加（明确写在弹窗说明和保存提示中）。
- 变更数量 / 自动伸缩后的反馈：按钮 loading，成功 toast，关闭弹窗并重新加载集群；失败保留已填内容。减少数量或删除节点前提示 Pod 重新调度与本地存储丢失。

### 管理与治理（06 → 09）

- **概览**：读取 `GET /lke/clusters/{id}`、`…/pools`、`…/api-endpoints` 聚合拓扑与资源分布；节点状态来自节点池 `nodes[].status`。页面唯一的状态口径：`运行中` 只代表控制平面可用，节点池未全部 Ready 时仍需显示 `N 个节点启动中`。
- **节点池升级后状态**：完成 `PUT /lke/clusters/{id}` 的版本升级后，控制平面版本立即显示目标版本，**旧节点池不自动换版本**。页面显示“控制平面 v1.37 / 节点池 v1.36 · 待回收”，提供「编辑节点池」「回收」「添加节点池」「回收全部旧版本节点池」；回收为逐池/逐节点异步操作，期间显示进度并在完成后刷新。
- **升级确认（08）**：只在存在下一个次版本时出现；当前和目标版本以 `k8s_version` 显示 `major.minor`。没有降级入口；有多个可升级集群时一次只升级一个。确认后立即禁用按钮；升级失败（配额 / API 错误）保留当前状态并提示。不要展示“升级即自动更新工作节点”的承诺。
- **访问与安全（09）**：HA 已启用显示为锁定只读不可关闭；没有 HA 的集群提供「启用高可用」按钮，确认框必须说明会逐台替换节点且清空本地存储。ACL 启用是不可逆的：启用前确认、启用后开关可以切换但不得提供“删除 ACL 恢复未启用状态”的误导入口；允许列表更新后显示保存状态。ACL 为空时明确警告“所有公网访问将被拒绝”。IPv4 / IPv6 按各自数组提交并可混合存在。
- **凭证安全**：下载 kubeconfig 需要 `lke:read_write`；重新生成 kubeconfig / service token 归入危险操作并要求确认。kubeconfig 内容不落日志、不在页面内预览明文；下载文件名如 `prod-k8s-kubeconfig.yaml`。

### 错误态与权限

- `lke:read_only`：所有新建、编辑、删除、回收、升级、下载 kubeconfig、修改 ACL / HA 的按钮禁用，title / 行内提示“当前 Token 只有 Kubernetes 只读权限”；仍可查看集群、节点池、资源与访问策略。
- `401`：Token 失效，提示到账号页更新 Token；`403`：显示缺少 scope；`404`：集群可能已被删除，返回列表；`429` / 5xx：显示可重试提示，不清空编辑中的表单。
- 破坏性操作（回收池 / 节点、删除池 / 集群、升级、启用 HA / ACL、重新生成 kubeconfig）都必须二次确认并说明影响；操作中显示进度，完成后刷新详情与列表计数。
- 交互状态不能只靠颜色：状态 pill 同时有文字，禁用按钮有 `title` / 行内原因；键盘可操作标签页、弹窗与确认按钮，Esc 关闭非破坏性弹层。

## 当前实现与设计稿的关系

现有生产页面 [web/views/lke.js](../../web/views/lke.js) 已经提供集群列表、详情拓扑、调整节点池数量 / 自动伸缩、回收节点 / 节点池、删除集群、Dashboard 与 kubeconfig 下载。本套效果图在其上新增：

- **集群创建三步流程**与费用 / 检查确认栏；
- **添加 / 编辑节点池**（规格、数量、自动伸缩、标签、污点）;
- **版本升级确认**及升级后“节点池待回收”状态；
- **访问与安全**（HA、ACL 允许列表、kubeconfig 重新生成、权限说明）。

实现真实页面时建议保留现有 LUMEN 样式变量与工作流（例如 BootJob / LB 创建页的右侧确认栏），不要把效果图里的示例版本号与价格写死。

## 原稿与渲染

```text
00-overview-board.html / .png   总览板
01-clusters.html              集群列表
02-create-basics.html         创建步骤 1
03-create-access.html         创建步骤 2
04-create-nodepools.html      创建步骤 3
05-pool-editor.html           节点池编辑弹窗
06-cluster-overview.html      集群详情 · 概览
07-node-pools.html            集群详情 · 节点池（待回收）
08-upgrade-dialog.html        升级控制面确认
09-access-security.html       集群详情 · 访问与安全
menu.css / menu.js            共享顶栏（复用 [navigation-refresh](../navigation-refresh/)）
icons.js                      内联 SVG 图标（从 web/icons.js 去模块化）
lke.css / board.css           页面系统与总览板样式
fonts/ / fonts.css            LUMEN 本地字体与许可
render.py                     Chrome headless 渲染与尺寸校验
```

重新生成：

```powershell
python render.py
```

`render.py` 对普通页面使用 `--virtual-time-budget` 等字体 / 图片稳定；对 3000px 总览板改用 `--run-all-compositor-stages-before-draw`（该尺寸下 virtual-time 可能挂起）。如果只重渲染一屏，可以 `python render.py 06-cluster-overview`；弹窗页面依赖对应的前序 PNG。

> 本目录全部为静态设计稿，不含真实 API 调用与生产代码变更；实际开发前需按上表与 `docs/verification` 约定补测试。 

集群创建完成后的 **Kubernetes 资源管理（Cluster Explorer）** 效果图见 [LKE Explorer](../lke-explorer/README.md)。
