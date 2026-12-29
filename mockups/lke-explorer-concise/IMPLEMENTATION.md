# LKE Explorer 精简与布局改进 · 实施记录

> 完成日期：2026-12-28  
> 对应审计：[README.md](README.md)  
> 范围：LKE Explorer 的列表与概览、Pod 详情、创建流程、操作菜单与确认弹窗。  
> 本记录描述**已落地到工作区的生产前端改动**；本轮未提交、未推送、未部署到线上服务器。

## 1. 完成情况

| 阶段 | 内容 | 状态 |
|---|---|---|
| **P0** | PVC 统计卡重叠、Nodes 单位重复、Pods 末行菜单溢出视口、名称列 labels/长值被裁切、更新策略说明被截断 | 完成 |
| **P1** | 17 个视图的说明与重复刷新、11 个通用列表的无作用分段控件、四页重复 KPI、筛选与结果计数、搜索 placeholder、上下文帮助、完整标签入口、统一更多操作与换行 | 完成 |
| **P2** | Service TLS 双栏结果式弹窗；创建 Deployment / Service / PVC 的重复状态、重复摘要、技术页脚、虚假预览值与 YAML 模式空态清理 | 完成 |
| **P3** | Pod 详情与日志、Namespace 弹窗、扩缩容 / YAML / 删除确认、行菜单的细化清理 | 完成 |
| **P4** | 补充单测与契约测试、156 项全量测试、17 视图与 1366×768 浏览器回归、创建流程与 YAML / TLS 实际提交验证、截图与文档归档 | 完成 |

## 2. 实际改动

### 2.1 列表与概览

- 删除 `VIEW_META` 中 17 个视图的固定说明；标题前不再显示眉题。
- 页头只保留一个刷新入口（顶部集群栏）；页头保留同步时间与主操作。
- 删除 Deployments / Services / PVC / Nodes 的 `mini-stats` KPI 卡区域，即 PVC 重叠与 Nodes 单位重复的根因一并消除；改为标题下的单行摘要：
  - Deployments：`13 / 15 副本就绪 · 2 个更新中 · 0 个已暂停`，最近 rollout 仅在真实注解数据存在时附加；
  - Services：Endpoints、Headless、NodePort 分配；
  - PVC：绑定容量 / 请求容量；
  - Nodes：节点池数量、CPU 请求 / 可分配、内存请求 / 可分配。
- 新增纯格式化模块 [lke-explorer-format.js](../../web/views/lke-explorer-format.js)：CPU 输出 `1.3 / 32 核`，内存输出 `1.6 GiB / 104.0 GiB`；调用方不再追加单位。
- 通用列表不再显示只有一个选项的分段控件；搜索 placeholder 按当前视图真实字段生成（Secrets / ConfigMaps 不再承诺搜索"值"）。
- 默认不显示重复的对象计数；只有应用了筛选或搜索时才显示「共 N 个结果」。
- 侧栏分组只显示中文标签；保留全部标准 Kubernetes 资源名与计数。
- 概览：删除连接成功横幅、KPI 英文微标签、告警重复状态与装饰性小标签；API 状态在 hover/辅助技术中保留"通过服务端连接、凭据不下发"的说明；Workload health 去掉重复进度条；总览空态、最近事件与错误重试不变。
- 把会改变数据解读的说明放到按需帮助：
  - Nodes：CPU / 内存 requests 与实时使用率的区别、节点池管理边界；
  - PVC：Pending 的常见含义；
  - Secrets：键名/类型展示且值不发送到浏览器的安全事实；
  - 命名空间选择器和顶栏 API 状态均有对应 title。
- Overview / Deployments / Services / PVC / Pods 的完整对象总数原本来自页面多份重复；现在侧栏计数按当前命名空间范围继续保留，筛选器承担分类计数。

### 2.2 行菜单、标签与长值

- Deployments、Services、PVC、Nodes、Pods 的操作入口统一为 `⋯`，带资源名的 `aria-label`、`aria-haspopup` 和 `aria-expanded`。
- 菜单移除 `DEPLOYMENT · 名称` 等英文头与 `replicas / rollout / paused / YAML / logs` 等右侧装饰词；操作项与分组不变。
- 菜单打开后按主内容区/视口下边界测量位置，空间不足时通过 `menu-up` 向上展开；同时对菜单限高并可滚动。
  - 实测 Pods 最后一行在 1600×1000：菜单 y=825–929，完全在视口内；旧实现底部到 1087.5px。
  - 菜单与标签弹窗支持 Escape 关闭；标签弹窗打开时焦点落在关闭按钮。把焦点置于「标签 2」后打开并触发 Escape，关闭后焦点返回该触发按钮。
- 名称第二行改为命名空间 +「标签 N」按钮（有标签时显示）；点击打开标签弹窗，展示所有键值对。标签值仍参与 Deployments / Services / PVC / Nodes / Pods 的搜索。
- 长名称、镜像、StorageClass 增加完整值出口：`title`、可换行单元格；PVC 的 StorageClass 不再显示省略后的半截字符串。
- 辅助技术：标签按钮的 `aria-label` 带资源类型、名称与标签数；命名空间说明通过 `.lk-sr-only` + `aria-describedby` 关联到选择器；API 连接状态可聚焦并带 `role=status` / `aria-live` 与完整凭据保证说明；标题帮助按钮的 `aria-controls` 目标始终在 DOM 中，收起只用 `v-show` 隐藏，避免悬挂 IDREF。

### 2.3 Service TLS

- 从 760px 单列改为 `min(880px, 100vw - 44px)` 双栏：左侧输入，右侧「应用结果」。
- 删除 `SERVICE TLS / CERTIFICATE INJECTION` 眉题、重复副标题、`usableFor=lb`、base64、`resourceVersion`、PUT/status 说明、完整注解的常驻展示与流程页脚。
- 保留并重新分组：
  - 左侧：目标、外部地址、现有端口、平台证书（有效性/到期/域名/签发机构/SAN）、TLS Secret 名称与 DNS-1123 约束、现有注解指向其他 Secret 的条件警告、443 端口映射与 targetPort、条件错误。
  - 右侧：保留或新增 443、当前 NodeBalancer 地址、不新建/删除 NodeBalancer 与 CCM 延迟、同名非 TLS Secret 拒绝、旧 Secret 不自动删除。
- CCM annotations 与字段更新范围移入可键盘展开的 `<details>`「高级：CCM 注解与更新范围」。
- 无证书时的引导仍保留；证书加载中/错误/重试、当前 Service 刷新失败的回退与重读、冲突重试、部分失败提示均未改变。
- 类型显示与结果面板改为跟随当前 `serviceType`：若打开期间 Service 被改为非 LoadBalancer，错误摘要仍会给出「仅 LoadBalancer…」，右侧 NodeBalancer 结果面板不再显示矛盾内容，布局自动变为单列。
- 实现后测量（本地带测试证书）：
  - 1600×1000：宽 880px、高 **594.5px**（概念稿为 503px；实施版保留了真实按钮、证书元数据和错误区），正文无内滚（439/439px）；
  - 1366×768：高 594.5px，完整在视口内；正文无需滚动（439/439px），主按钮可用；
  - 展开「高级」后：高度到达视口上限 648px，正文 493px 可视 / 612px 内容，可正常滚动。

### 2.4 创建流程

- 三个创建页头部移除眉题和版本/校验徽标；预览标题统一为「YAML 预览」，只保留 YAML 与底部操作。
- 删除预览内重复的摘要徽标、来源/同步标签、`POST apps/v1` / `POST v1` 与教程式页脚。
- 预览不再用回退值伪造可提交对象：
  - Deployment 名称与镜像为空时展示空字符串；`effectiveLabels` 的 `app` 也随名称为空而留空；
  - Service 名称、端口名不再回退为 `service` / `http`；
  - PVC 名称、容量、访问模式不再回退为 `pvc-name` / `10Gi` / `ReadWriteOnce`。
- Deployment 的「表单创建 / 上传 YAML」移入页头；删除旧 mode bar、空态重复说明与 yamlTargetLine 中间态。
- 表单去重：移除 `METADATA` / `POD TEMPLATE` / `STRATEGY` 等装饰英文、selector 固定说明与常态副本提示；0 副本的停机后果只在副本数为 0 时显示。
- 更新策略卡允许说明换行；实测 `maxSurge 25% · maxUnavailable 25%` 的 clientWidth 由 160px 提升到完整 238px，Recreate 说明 180px 完整显示。
- YAML 模式：隐藏空态下空的校验区与重复引导，只保留一个拖放区和一条导入范围（单文档、拒绝 List/多文档/其他 kind、不映射回表单、高级字段保留）；拖放区下方不再出现大片等高卡片；右侧保留可编辑完整 YAML。
- 创建 Service：类型说明缩短；LoadBalancer 费用的关键句保留在选中 LoadBalancer 时就近显示；NodePort 自动分配范围说明保留。
- 创建 PVC：访问模式说明缩短；StorageClass 安全性、Retain 计费提醒、WaitForFirstConsumer、Pending 兼容性提示保留。
- 切换创建方式的 `LkeConfirm` 使用更短的副文案并去掉装饰眉题；通过可选 `showEyebrow` prop 仅影响 Explorer 内确认，其他 LKE 集群确认保持原样。

### 2.5 Pod 详情、日志与确认弹窗

- Pod 详情：删除页头眉题、日志头 `读取容器 stdout / stderr，只读`、右侧卡片 `kubelet 上报` / `labels` / `METADATA` / `STATUS` / `CONTAINERS`；Pod YAML 卡片去掉 `POD MANIFEST / YAML` 眉题。
- 标签栏右侧重复的自动刷新/同步文字移除；自动刷新状态由工具条按钮表示，更新时间在日志底栏显示。
- 「上一个容器」改名为「上一次终止实例」。
- 日志 API 查询串不再默认展示：新增可展开的「诊断」区（`aria-expanded` / `aria-controls`），包含基于当前容器、tail、时间戳、previous 参数生成的完整 GET path；默认只显示更新时间。
- 扩缩容弹窗：去掉 `spec.replicas` 与控制器旁白；删除眉题；只有 0 副本或减少副本时显示对应风险。
- YAML 弹窗：去掉眉题、PUT 说明、API 路径 pill 与页脚说明；保留只读/可编辑、复制、下载、名称/命名空间不可修改、保存按钮与错误原文。
- 删除确认：删除「删除请求将直接提交给 Kubernetes API」与装饰眉题；三条实际后果完整保留。
- 重启 / 暂停 / 恢复确认：去掉 `spec.paused=true` 等实现旁白与重复项，保留重启不会推进已暂停发布、旧 ReplicaSet 保留、Pod 流量不受影响等后果。
- Namespace 弹窗：去掉眉题、「本版本只开放创建…」范围说明、标签说明小字和空标签占位；名称格式、不可修改与标签表单保留。

## 3. 文件清单

| 文件 | 变更 |
|---|---|
| [lke-explorer.js](../../web/views/lke-explorer.js) | 视图层级、摘要、搜索、帮助、标签弹窗、菜单避让、日志诊断、确认文案 |
| [lke-explorer-format.js](../../web/views/lke-explorer-format.js) | 新增 CPU/内存格式化纯函数 |
| [lke-console.css](../../web/lke-console.css) | 追加精简布局、标签弹窗、菜单翻转、TLS 双栏、创建页与策略换行样式 |
| [lke-service-tls.js](../../web/views/lke-service-tls.js) | TLS 结果式双栏模板与高级折叠 |
| [lke-deployment-create.js](../../web/views/lke-deployment-create.js) | 页头模式切换、真实预览、YAML 空态与文案精简 |
| [lke-service-create.js](../../web/views/lke-service-create.js) | 真实预览、费用语义保留、去重摘要与页脚 |
| [lke-pvc-create.js](../../web/views/lke-pvc-create.js) | 真实预览、访问模式/StorageClass 文案与页脚精简 |
| [lke-namespace-create.js](../../web/views/lke-namespace-create.js) | 范围说明与眉题移除 |
| [lke-confirm.js](../../web/views/lke-confirm.js) | 可选 `showEyebrow` |
| [kube-ui.test.js](../../test/kube-ui.test.js) | 更新旧断言，新增 5 组 UI 契约测试 |
| [lke-explorer-format.test.js](../../test/lke-explorer-format.test.js) | 新增格式化与重复单位回归测试 |
| [package.json](../../package.json) | `npm test` / `test:kube` 纳入新测试文件 |

## 4. 验证结果

### 4.1 自动化测试

- `node --test test/*.test.js`：**156 / 156 通过**。
- 新增覆盖：
  - CPU / 内存单位只出现一次，且 KPI 与表格 pair 不含 `核 核` / `GB GiB`；
  - 一个刷新入口、无页面 desc、无无效单选项、按需搜索 placeholder 与条件计数；
  - 标签弹窗可达、焦点管理、菜单上翻、菜单/标签键盘关闭；
  - 创建页不使用回退名称、没有重复状态/摘要/页脚、策略说明可换行、YAML 模式只有一个范围说明；
  - TLS 模板不再包含被移除的实现说明，保留安全与后果文本，存在高级折叠与响应式单列规则。
- 原有 TLS 合并算法、PVC 创建校验、YAML 解析、Namespace DNS 校验、后端 LKE / Kubernetes 测试均未修改且通过。

### 4.2 浏览器验证（Chrome headless + 本地 mock）

- 17 个视图逐个打开：无 `.lk-error`，主内容区无水平溢出（`scrollWidth === clientWidth`）；标题下无 `p` 说明；每页刷新按钮为 1。
- 1600×1000 布局：
  - Deployments 表体顶部 **371 → 259.6px**，表头高 31px、表体完整可见；页头高度 **75 → 57.6px**；
  - 标题下摘要为 `13 / 15 副本就绪 · 2 个更新中 · 0 个已暂停`，默认无重复结果计数；搜索 `gateway` 后显示「共 1 个结果」。
  - Nodes 显示 `CPU 请求 1.3 / 32 核（4%）`、`内存请求 1.6 GiB / 104.0 GiB（2%）`；节点行的 CPU/内存列不再出现双单位。
  - PVC 页面重新打开后没有 `mini-stats`；StorageClass 列完整显示 `linode-block-storage-retain`，不再截断。
  - Secrets 的帮助按钮打开后显示「只读取并展示键名、类型与键数量；Secret 的值不会发送到浏览器。」，Escape 关闭；Ingresses 无单选项，搜索 placeholder 为「搜索名称、命名空间、Host…」。
- 行菜单与标签：
  - Deployments 菜单触发按钮为 `⋯`，aria-label 为「操作 image-puller」；
  - Pods 最后一行菜单打开后向上翻转，完整在 1000px 视口内；
  - 标签弹窗展示 `app=api-gateway`、`tier=api` 等完整值；焦点在关闭按钮；在显式聚焦触发按钮后打开并关闭，焦点会回到该按钮；
  - 菜单与标签打开时按 Escape 可关闭。
- 创建流程：
  - 创建 Deployment（`audit-ui-deployment`）、Service（`audit-ui-service`）、PVC（`audit-ui-pvc`）、Namespace（`audit-ui-ns`）均通过当前 UI 提交成功，表单关闭、列表出现新对象、无错误；
  - Deployment YAML 模式通过 `File` 注入 `yaml-ui-check.yaml`：413 B、可创建、2 副本、1 容器，`readinessProbe` 保留；切换回表单弹出带后果的确认（无眉题）。
- TLS：
  - 准备受信任本地测试根证书后，对话框列出 `api-gateway-2026`；选中后显示有效期/域名/签发机构/SAN，主按钮可用；
  - 1366×768：高 594.5px，正文 439/439px 无需滚动；在浏览器内完成 TLS 应用，弹窗关闭，无错误。
- 创建页布局：Deployment 表单顶部从 **254px → 193px**，标题区 53→35px；预览不再出现 `name: deployment`、`image: image:tag` 等回退值；表单内策略说明换行后滚动余量 787/772px（局部可滚动，无裁切）。

### 4.3 默认视图文字量

同一 17 视图口径（`document.body.innerText` 去空白，含全局顶栏与导航，mock 基线数据）：

- 审计基线：**16,693** 字符；
- 实施后：**13,505** 字符；
- 减少：**3,188** 字符（**−19.1%**）。

该数字只统计默认视图；被移到完整标签弹窗、上下文帮助、诊断信息和高级设置中的数据与说明没有删除，用户仍可展开/查看。

## 5. 实现截图

以下均为实施后真实运行截图（Chrome，本地 mock），不是概念稿：

| 画面 | 截图 |
|---|---|
| 集群资源概览 | [evidence/implemented/overview.png](evidence/implemented/overview.png) |
| Deployments 列表 | [evidence/implemented/deployments.png](evidence/implemented/deployments.png) |
| Nodes 摘要与单位 | [evidence/implemented/nodes.png](evidence/implemented/nodes.png) |
| PVC 摘要与完整 StorageClass | [evidence/implemented/persistent-volume-claims.png](evidence/implemented/persistent-volume-claims.png) |
| 行菜单（`⋯`，无英文装饰头） | [evidence/implemented/deployments-menu.png](evidence/implemented/deployments-menu.png) |
| 标签弹窗（完整键值） | [evidence/implemented/labels.png](evidence/implemented/labels.png) |
| Service TLS（1600） | [evidence/implemented/service-tls.png](evidence/implemented/service-tls.png) |
| Service TLS（1366×768） | [evidence/implemented/service-tls-1366x768.png](evidence/implemented/service-tls-1366x768.png) |
| 创建 Deployment（表单） | [evidence/implemented/create-deployment.png](evidence/implemented/create-deployment.png) |
| 创建 Deployment（上传 YAML） | [evidence/implemented/create-deployment-yaml-mode.png](evidence/implemented/create-deployment-yaml-mode.png) |
| 创建 Service | [evidence/implemented/create-service.png](evidence/implemented/create-service.png) |
| 创建 PVC | [evidence/implemented/create-pvc.png](evidence/implemented/create-pvc.png) |
| 创建 Namespace | [evidence/implemented/create-namespace.png](evidence/implemented/create-namespace.png) |
| Pod 日志（默认只读日志，诊断收起） | [evidence/implemented/pod-logs.png](evidence/implemented/pod-logs.png) |
| 删除确认（后果保留） | [evidence/implemented/delete-confirmation.png](evidence/implemented/delete-confirmation.png) |

## 6. 边界与后续

- 本轮改动集中在 LKE Explorer 相关模块与其共享确认组件的可选行为；没有改变 Kubernetes BFF 接口、kubeconfig 服务端隔离、写操作白名单或服务端校验。
- 本轮没有新增真实生产账号的资源操作验证；浏览器实际提交均使用本地 mock 数据与本地测试证书。
- 未提交到 Git、未推送远端、未部署到生产服务器。
