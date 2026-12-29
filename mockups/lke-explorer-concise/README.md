# LKE Explorer · 提示文案与布局深度审计

> 审计日期：2026-12-28 · 基线：`main` / `f6240b2`  
> 审计对象：LKE Explorer 的 **17 个视图、Pod 详情 4 个标签页、11 类弹窗 / 创建流程**。  
> 结论先说：这里主要不是"再删几句"的问题，而是**列表模板把同一件事在多个层级重复展示，弹窗把实现细节当成用户说明**。先统一信息层级并修掉 5 个真实布局缺陷，再逐屏删改文案，效果才会稳定。
>
> **实施状态（2026-12-28）：审计提出的 P0–P3 及收尾回归（P4）已全部落地到 `web/`、测试与文档。** 实施内容、实际测量与验证结果见 [IMPLEMENTATION.md](IMPLEMENTATION.md)。本目录保留审计时的 before 基线与静态概念稿用于对照。

**审计阶段未修改生产代码；随后已按本文建议完成实现。**  
本文的 `before` 是审计时真实页面；`after` 是当次通过临时注入 CSS / DOM 得到的**静态概念稿**。实际实现的功能、最终测量和截图见 [IMPLEMENTATION.md](IMPLEMENTATION.md)。

## 先看交付物

| 打开 | 用途 |
|---|---|
| [compare-01-deployments.png](compare-01-deployments.png) | Deployments：3 张重复统计卡 → 标题下一行摘要；被截断的 labels → 标签入口 |
| [compare-02-service-tls.png](compare-02-service-tls.png) | Service TLS：760×821 单列说明稿 → 880×503 双栏结果式布局 |
| [compare-03-create-deployment.png](compare-03-create-deployment.png) | 创建 Deployment：重复状态 / 摘要 / 页脚退场，策略说明不再被省略号截断 |

横向打开对照板时，左侧是当前页面，右侧是概念稿；下方每条注释都标明了删去什么、保留了什么和量化依据。

---

## 1. 一页结论

### 1.1 先修 5 个真实缺陷

它们不是审美问题，而是可由 DOM 几何和渲染文本直接复现的问题。

| 缺陷 | 实测 | 根因 | 建议 |
|---|---|---|---|
| **PVC 统计卡文字相撞** | 只有 3 张卡，却还是 4 列、每列 321px；第 4 列整列空着占约 331px。第 3 张卡的文案容器被压到 21.3px，内容 `scrollWidth=72`，`1 个 Pending` 与右侧排障提示重叠 | `.mini-stats` 固定 4 列，PVC 模板未覆盖列数；`.ms-copy` 只设 `min-width:0`，文本不换行也不裁切 | 3 张卡用 3 列；更推荐合并成一行摘要。任何统计卡都不允许靠挤压文本"塞进"栅格 |
| **Nodes 单位重复** | KPI 实际渲染为 `1.3 核 / 32 核 核`、`1.6 GB / 104.0 GB GiB`；同一卡片里 GB 与 GiB 混用 | `fmtCpu()` / `fmtMem()` 自己带单位，模板又追加 `<em>核</em>` / `<em>GiB</em>` | 单位只由格式化函数或模板之一负责；内存统一为 GiB，表格与 KPI 用同一个 formatter |
| **长列表末行菜单向下溢出视口** | Pods 第 15 行滚到底后打开操作菜单：菜单从 y=955.5 开始、高 132px，底部到 1087.5px，超出 1000px 视口 87.5px；截图只露出菜单头和第一项。菜单固定 `top:37px` 向下展开 | `.rowmenu` 无上下翻转 / 视口避让逻辑 | 打开前按视口剩余空间向上翻转或限高滚动；键盘打开时把焦点留在菜单内 |
| **labels 与长单元格被截断，但没有完整值出口** | Deployments 6 行中 4 行名称副标题越过单元格可读区域，且 4 行均没有 `title`；PVC 的 StorageClass 同样只能看到 `linode-block-storage-retain…` | 名称副标题塞入 `namespace · labels: ...` 的长串；表格 `td` 统一省略但未提供悬浮、弹出或详情入口 | 默认名称下只显示命名空间；标签改为「标签 N」入口，完整键值可查看、可搜索。长 StorageClass / 镜像要么给宽度，要么提供可访问的完整值 |
| **Create Deployment 的更新策略说明被截掉** | `maxSurge 25% · maxUnavailable 25%` 的 `scrollWidth=238px`，可视宽度仅 160px；Recreate 的 180px 说明同样被省略 | `.acct-pick small` 固定 `max-width:160px; white-space:nowrap; text-overflow:ellipsis` | 允许两行换行，或改成两行完整卡片。更新策略是会影响发布行为的关键信息，不应以省略号结束 |

### 1.2 系统性问题比单句更长

- **17 / 17 个视图**都在标题下带 `desc`。17 条合计 675 个字符，数量不算大，但每条独占一行，并且叠加在标题、面包屑和上下文栏之下；问题在层级，不只是字数。
- **17 / 17 个视图**同时存在顶部上下文栏的「刷新」与页头里的「刷新」，两个按钮同屏、功能相同；页头这个还是主操作区中占位最大的控件之一。
- **11 / 17 个视图**属于通用列表，工具栏左侧却有一个**只有一个选项的 segmented 控件**（例如 `ConfigMaps 1`）。它不能筛选、不能切换，只重复当前标题和数量。
- 页面内同一数量反复出现：左侧导航计数、统计卡、筛选器、右侧「共 N 个对象」；Deployments 无筛选时仅对象总数就出现四次（侧栏、KPI、筛选、右侧计数）。
- 无内容的指标也占整卡：「最近 rollout —」配一整句"来自 template 注解 restartedAt（如有）」；没有值时应当直接不出现，而不是解释为什么为空。
- **4 / 17 个视图**（Deployments、Services、PVC、Nodes）的表格顶在 y=371，其余可列表视图在 y=277。差别是这四页多了一整排统计卡。1600×1000 下主内容区为 870px，1366×768 时只有 638px，首屏本来就不应被重复摘要占掉。
- Pods 是唯一在 1600×1000 下主内容区已经产生纵向滚动的列表（`scrollHeight=933` / `clientHeight=870`）；结合菜单向下溢出，说明长列表是当前模板最薄弱的状态。

### 1.3 改版原则

1. **同一事实只保留一个主要位置**：计数交给筛选器或导航，健康度交给标题下一行，校验只靠近提交/字段，后果放在动作旁，技术实现放高级设置或帮助。
2. **删除解释，不删除数据、控件、约束和后果**。表格列、状态、容量、端口、镜像、副本、校验规则、RBAC 限制、删除/扩缩容/替换 Secret 的后果全部保留。
3. **空数据不解释自己**：没有最近 rollout、没有证书、没有事件时，用空状态或直接不显示该指标；不要在正常页面里用整卡讲"它为什么是空的"。
4. **只有触发了才提示**：0 副本的停机后果、LoadBalancer 的费用、YAML 多文档限制、现有注解指向别的 Secret 的警告，都按条件出现。默认状态下不占位。
5. **"折叠/移入帮助"必须可访问**：不能只靠 hover。键盘可聚焦，屏幕阅读器可读到完整标签和后果；高级设置默认收起但可展开核对。

---

## 2. 范围、方法、判断标准

### 2.1 范围

| 类型 | 数量 | 项目 |
|---|---:|---|
| Explorer 视图 | 17 | 概览；Nodes、Namespaces、Events；Deployments、StatefulSets、DaemonSets、Pods、Jobs、CronJobs；Services、Ingresses；PVC、PV、StorageClasses；ConfigMaps、Secrets |
| Pod 详情 | 4 个标签页 | 日志、概览、事件、YAML |
| 菜单与弹窗 | 8 | Deployment 行菜单、扩缩容、YAML 编辑、删除确认、Service TLS、创建 Namespace、切换创建方式确认（源码核对）、RBAC 禁用状态（源码核对） |
| 创建 / 工作台 | 4 | 创建 Deployment（表单 + 上传 YAML）、创建 Service、创建 PVC、创建 Deployment 的切换确认 |
| 其他确认 | 源码核对 | `LkeConfirm` 共享的重启、暂停/恢复、删除 Service / PVC / Pod 等确认 |

### 2.2 方法

- 当前代码：`web/views/lke-explorer.js` 及 6 个 LKE 创建/弹窗组件、`web/lke-console.css`、`web/views/lke-yaml-import.js`。
- 真实运行：本地 mock API + LUMEN 预览，1600×1000 为基准；另外在 1366×768 检查 Explorer 外壳、Services 与 TLS 弹窗。
- 采集：所有 17 个视图与各弹窗的截图；DOM 文本、`getBoundingClientRect()`、`scrollWidth/clientWidth`、`scrollHeight/clientHeight`、`gridTemplateColumns`、`getComputedStyle` 和视口关系。
- 判断标准沿用已确认的"无效信息"定义：**解释页面、重复说明、流程旁白、隐私保证、免责声明、字段复述、说明平台实现细节**。以下内容不按"无效"处理：数据、字段、控件、校验规则、权限状态、不可逆/费用/停机后果。

### 2.3 证据索引

| 证据 | 链接 |
|---|---|
| 17 个视图完整清单与采集文本 | 基准截图与原始测量数据保留在 `evidence/`；关键页面见下表 |
| PVC 重叠 | [evidence/pvc-overlap.png](evidence/pvc-overlap.png) · [evidence/persistent-volume-claims.png](evidence/persistent-volume-claims.png) |
| Nodes 单位 | [evidence/nodes.png](evidence/nodes.png) |
| Pods 末行菜单 | [evidence/pods-last-row-menu.png](evidence/pods-last-row-menu.png) |
| Pod 日志 / 概览 | [evidence/pod-detail-logs.png](evidence/pod-detail-logs.png) · [evidence/pod-detail-overview.png](evidence/pod-detail-overview.png) |
| 创建 Service / PVC | [evidence/create-service.png](evidence/create-service.png) · [evidence/create-pvc.png](evidence/create-pvc.png) |
| YAML 上传模式 / 创建 Namespace | [evidence/create-deployment-yaml-mode.png](evidence/create-deployment-yaml-mode.png) · [evidence/create-namespace-dialog.png](evidence/create-namespace-dialog.png) |
| 操作与确认弹窗 | [evidence/deployment-row-menu.png](evidence/deployment-row-menu.png) · [evidence/deployment-scale-dialog.png](evidence/deployment-scale-dialog.png) · [evidence/deployment-yaml-dialog.png](evidence/deployment-yaml-dialog.png) · [evidence/deployment-delete-confirm.png](evidence/deployment-delete-confirm.png) |
| TLS 当前状态 / 1366×768 状态 | [evidence/service-tls-dialog.png](evidence/service-tls-dialog.png) · [evidence/service-tls-1366x768.png](evidence/service-tls-1366x768.png) |

---

## 3. 根因：六类信息在争夺同一个首屏

### 3.1 四层标题与两条刷新

Explorer 自己已有一条 62px 的集群上下文栏；进入每个视图又有：

1. `KUBERNETES / CLUSTER / 集群资源概览` 的面包屑眉题；
2. 大标题；
3. 标题下的视图功能说明；
4. 左侧导航已经高亮当前资源，侧栏分组还同时显示中英文两级。

这些层各自都在做"定位"，叠起来却变成"重复导航"。两个刷新按钮则根本是同一动作。[lke-explorer.js](../../web/views/lke-explorer.js#L107) 的页头刷新与[顶部刷新](../../web/views/lke-explorer.js#L77) 并存。

**建议**：保留集群栏（名称、状态、版本、地域、命名空间、API 状态、刷新、Dashboard）；页头只留标题、必要的同步时间/主操作。移除页头眉题和副标题；把「通过服务端访问」从集群栏的常驻小字移到连接状态详情。

### 3.2 指标卡与筛选器在讲同一组数字

- Services：4 张卡（总数、ClusterIP、NodePort、LoadBalancer）与下方 4 个筛选按钮完全同构；卡片新增的只有 NodePort 端口值和 LoadBalancer 的「Linode CCM · NodeBalancer」。
- Nodes：4 张卡中总计与 Ready 数量重复筛选器；CPU/内存请求率是真正新增的信息，却被单位 bug 掩盖。
- PVC：3 张卡中总计 / Bound / Pending 重复筛选器；只有「30.0 GiB Bound / 80.0 GiB 请求」是新增信息。
- Deployments：3 张卡中总数重复筛选器，副本健康与更新/暂停数是新增信息，但「最近 rollout」当前是空数据配说明。

**建议**：列表页最多保留**一行摘要**，只放筛选器无法表达的健康/容量信息；分类计数由筛选器承担，对象总数默认只在有搜索或筛选时作为「N 个结果」出现。导航计数在当前命名空间范围内仍有定位价值，可保留。

### 3.3 装饰性双语和全大写微标签

- 侧栏 5 个分组同时显示「集群 CLUSTER」「工作负载 WORKLOADS」等；主界面与语言切换已经是中文。
- Overview 的统计卡带 `ALL NAMESPACES`、`WORKLOADS`、`CAPACITY`、`STORAGE`；告警区、健康区又带各种末尾英文。
- Pod 详情的卡片头带 `kubelet 上报`、`labels`、`METADATA`、`STATUS`、`CONTAINERS`；创建页有 `METADATA`、`POD TEMPLATE · 1 CONTAINER`、`STRATEGY`。
- 创建页与行菜单还把 `replicas`、`rollout`、`paused`、`YAML` 作为每个菜单项的右侧提示。

标准 Kubernetes 术语（Deployment、Pod、targetPort、StorageClass）当然应保留；但**与中文标题逐字对应的装饰性英文**只是噪声，占宽度、抢字体注意力，也没有稳定提供新信息。

### 3.4 把实现细节当用户说明

典型文本：

- TLS：`从凭据中心读取（usableFor=lb，仅有效 / 即将到期）`、`type: kubernetes.io/tls`、`data 为 base64 的 tls.crt / tls.key`、`带 resourceVersion 更新`、`提交只 PUT 更新 … metadata.annotations 与 spec.ports（保留 … status）`、完整 CCM annotation 键。
- 创建 / 编辑：`POST apps/v1`、`直接编辑 YAML 后由服务端用 PUT 替换`、`/api/kube/…/deployments` 路径徽标、`由服务端校验后创建`、`YAML · SYNCED TO FORM`。
- Pod 日志：`来源 GET /api/v1/namespaces/.../log?...`、`读取容器 stdout / stderr，只读`。

这些内容对有经验的操作者偶尔有用，但属于**排障/审计细节**，不是每次打开都需要读的说明。应移入高级设置、帮助或诊断信息中。

### 3.5 流程旁白、保证与免责声明

- TLS footer：`先创建 / 更新 TLS Secret，再重新读取当前 Service 并 PUT 更新；任一步失败都会保留错误信息，可安全重试。`
- YAML 编辑 footer：`编辑后点击「保存并应用」；语法或 Kubernetes 校验失败会保留编辑内容并显示错误。`
- 创建页 footer：`创建前会检查镜像引用、端口范围、标签选择器匹配与权限；创建后由 Kubernetes 控制器实际拉取镜像并调度 Pod。`
- PVC footer：`提交后以 Kubernetes 实际状态为准：新建 PVC 可能先处于 Pending…不会伪造 Bound；创建成功后列表会自动刷新。`
- 概览连接横幅：`已通过服务端 kubeconfig 连接集群 · 凭据不下发到浏览器`。
- Namespace 弹窗：`本版本只开放创建，不提供 Namespace 的编辑或删除。`

这些句子大多不是完全有害：它们解释了系统如何工作、失败了会怎样。问题是**默认占着主操作区旁边的位置，而真正需要它的时刻是错误、冲突或准备提交之前**。其中"部分失败后哪些步骤已完成、为何可重试"属于关键信息，必须在失败当下出现；当页面正常时不必常驻。

**建议**：用条件状态替代常驻旁白。成功时不解释流程；失败时显示准确阶段（如「TLS Secret 已写入，但更新 Service 失败，可重试」），并保留输入。权限不足、格式错误、冲突在有原因时解释。

### 3.6 模板失配与内容不真实

- PVC 少一张卡却沿用 4 列网格，直接导致文字碰撞。
- 通用列表模板不管数据模型是否需要，都插入只有一个选项的 segmented 控件；它的搜索 placeholder 对全部通用视图都写「名称、命名空间、值…」，但 Ingresses、PV、ConfigMaps、Secrets 等列表并不展示"值"，Secrets 更是**有意不展示值**。这会误导用户以为可以搜索 Secret 值。
- Services 把「配置 TLS」塞进类型列，Deployments / PVC / Pods 用铅笔图标表示"更多"；同一表格体系里操作入口位置和语义都不一致。
- 创建表单在**名称为空**时，右侧仍显示一份看起来可用的 manifest：Deployment 用 `name: deployment`，Service 用 `name: service`，PVC 用 `name: pvc-name`；同时表单里显示"待修正"。预览的演示值与表单真实状态不一致，会让人误以为是可提交对象。[Deployment 回退值](../../web/views/lke-deployment-create.js#L62-L72)、[PVC 回退值](../../web/views/lke-pvc-create.js#L42-L50)、[Service 回退值](../../web/views/lke-service-create.js#L38-L44)

---

## 4. 17 个视图逐页审计

字符数为当前页面可见文本的采样口径（去空白，含导航和顶栏，供横向比较，不等同于"可删字数"）；数据来自 mock。

### 4.1 重点数据页

| 视图（可见字符） | 可以退场的提示 / 重复 | 布局与呈现问题 | 建议与保留 |
|---|---:|---|---|
| **概览** · 2,025 | 标题说明；`已通过服务端 kubeconfig 连接集群 · 凭据不下发到浏览器`；各卡的 `ALL NAMESPACES` 等英文微标签；`需要关注 5 项 · 按影响排序` 旁的 `仅显示异常资源`；`按副本就绪度与 conditions`；`Kubernetes Events`；重复刷新 | 连接横幅 + 4 张统计卡 + 两个列表占满首屏；告警行同时放名称、状态、可用副本、就绪、`conditions: Progressing。`、pill、age、箭头；工作负载健康又以进度条 + `13/15` + pill 三重编码；最近事件整段消息直接截断 | 保留 4 组真实资源计数、范围与状态；将 API 状态收成一个状态点，保证说明移入帮助；告警只保留"异常对象 + 关键偏差 + 入口"，conditions 放展开；健康列表用一种主要编码 + 文本兜底；Kubernetes 错误与重试保持原位 |
| **Deployments** · 1,283 | 标题说明；3 张卡中与筛选器重复的总数；空数据的「最近 rollout」整卡及 `来自 template 注解 restartedAt（如有）`；筛选器旁默认的 `共 6 个 Deployment`；`labels:` 前缀；行菜单头的 `DEPLOYMENT · 名称` 与右侧 `replicas / rollout / paused / YAML` | 6 行中 4 行名称副标题被裁切且无 `title`；3 张大卡把表格压到 y=371；操作使用铅笔图标，容易被误读为"编辑"；表体下空白大但顶部层级过重 | 标题下一行 `13/15 副本就绪 · 2 个更新中 · 0 个已暂停`；总数/状态只放筛选器；空 rollout 不显示，有数据时再显示；名称列只留命名空间 +「标签 N」入口；操作统一 ⋯；保留镜像、策略、可用/就绪数、创建时间、全部行菜单动作与后果 |
| **Services** · 1,302 | 标题说明（`服务发现与入口…通过 selector 关联`）；4 张卡与 4 个筛选器重复；`Linode CCM · NodeBalancer` 的平台话术；名称副标题里的泛化后缀 `service` | 4 张卡把表压到 y=371；9 列表格很挤；`配置 TLS` 被塞在类型列内，状态、类型、入口在同一列形成视觉混杂 | 计数交给筛选器；保留 NodePort 实际值、ClusterIP/Headless 和 LoadBalancer 地址；`配置 TLS` 移到统一操作列（或命名明确的行操作）；保留 selector、端口、Endpoints，不能因为删说明就删这些列 |
| **PersistentVolumeClaims** · 1,090 | 标题说明（含 `Pending 通常是供给或绑定尚未完成`）；待处理卡右侧 `检查 Events、StorageClass 与 CSI 供给器`；默认的结果计数 | **真实重叠**：3 张卡仍用 4 列，第 4 列空白；第 3 张文案容器仅 21.3px；StorageClass 被省略但没有完整值入口；行副标题带 labels；表体只占 177px，顶部却很高 | 修 3 列或改为单行容量摘要；标题下一行可放 `绑定容量 30.0 / 请求 80.0 GiB`；Pending 的排查建议放到 Pending 行的提示或空态，不在正常时占卡；保留绑定状态、请求/实际容量、访问模式、StorageClass、PV、卷模式与容量 |
| **Nodes** · 1,444 | 标题说明（其中"requests 汇总，不是实时使用率"是必须保留的解读规则）；`Nodes · 集群级对象`；`节点池管理` 入口下方"扩缩容、回收与升级继续在节点池"的实现级引导 | **单位 bug**：两个 KPI 分别显示 `核 核`、`GB GiB`；4 张卡把表压到 y=371；10 列表格、节点名与两行资源值密度高；`节点池管理` 实为关闭 Explorer 回到 LKE 详情，但外观像当前页筛选动作 | 用同一 formatter 输出 `1.3 / 32 核`、`1.6 / 104 GiB`（或统一显示 `1.3 核 / 32 核`），修正即可；"requests 而非实时使用率"移到 CPU/内存列头说明与帮助，不删；`节点池管理` 改成明确的跳转入口；保留 kubelet 版本、角色、IP、请求率、Pod 数、节点池/机型 |
| **Pods** · 1,934 | 标题说明（定义 Kubernetes 最小单元）；默认结果计数；行菜单英文小标签；`kubelet 上报` 等装饰 | 15 行导致主内容区 `933/870` 纵向滚动；滚到底后末行菜单向下溢出视口 87.5px；若仅用铅笔作为"操作"，与"查看详情"的入口语义不清 | 去掉定义型说明；保持数量与筛选计数；为长列表让出高度并固定表头；菜单做上下翻转/限高；名称列加宽并把标签折叠；保留阶段、容器就绪、重启次数、IP、节点、创建时间和所有菜单动作 |

### 4.2 其余列表（统一模板问题）

这 11 个视图共有的问题：标题说明、左侧单选项 segmented 控件、搜索旁结果计数、通用 placeholder「名称、命名空间、值…」、重复刷新，以及过高的顶部空白。逐个差异如下：

| 视图（可见字符） | 视图特定的冗余 | 布局 / 语义问题 | 建议与保留 |
|---|---:|---|---|
| **Namespaces** · 673 | 标题说明；`切换上方命名空间选择器会限定列表与 Dashboard 范围`；创建弹窗的版本范围说明 | 单选项工具栏；搜索 placeholder 里含"值"，列表不展示值 | 把命名空间选择器的作用式说明移到选择器帮助 / tooltip；删单选项；保留名称、状态、年龄和创建入口；Namespace 弹窗见下节 |
| **Events** · 1,024 | 标题说明「用于辅助定位调度、拉取镜像、存储绑定等问题」；单选项 | 长消息是数据而非废话，不能为了留白删；当前没有按类型/时间的快速聚焦入口 | 保留全部消息、原因、次数、最近时间；可让 Warning 成为默认一眼可见的筛选或排序，但不要把提示改写成教程；搜索 placeholder 只列实际字段 |
| **StatefulSets** · 654 | 标题说明；单选项 | 通用模板；列表稀疏是正常，不是必须填满 | 删除定义型说明与单选项；其余只保留真实列与对象计数；搜索按真实字段生成 |
| **DaemonSets** · 664 | 标题说明；单选项 | 同上；`按节点运行` 之类的定义只需保留在工作负载语义实际需要的位置 | 同上 |
| **Jobs** · 640 | 标题说明「运行至完成…成功/失败计数」；单选项 | 标题说明在复述表格列；`成功/失败` 是数据不是提示 | 删说明、单选项；保留完成状态与成功/失败计数 |
| **CronJobs** · 631 | 标题说明「按计划周期性创建…最近调度时间」；单选项 | 同 Jobs；最近调度是数据 | 删说明、单选项；保留 schedule、最近调度、创建时间等真实列 |
| **Ingresses** · 627 | 标题说明「HTTP/HTTPS 路由规则…」；单选项；搜索 placeholder 的"值" | 无值列却提示可搜索值；只有 1 行时顶部控件仍占两层 | 删说明和单选项；placeholder 按 Host / 命名空间 / 入口类 / 后端 Service 这些实际可搜字段写；保留 Host、TLS、入口类等 |
| **PersistentVolumes** · 773 | 标题说明「由 LKE 节点上的 CSI / 存储供给器管理」；单选项；"值"搜索 | 定义和实现说明一起出现；搜索文案不匹配 | 删说明和单选项；placeholder 按名称、StorageClass、绑定声明写；保留容量、回收策略、绑定关系 |
| **StorageClasses** · 680 | 标题说明「动态存储供给模板…回收与绑定策略」；单选项 | 把它当作教程会掩盖真正的参数和 provisioner；placeholder 不匹配 | 删说明和单选项；保留 provisioner、reclaim policy、volumeBindingMode 等实际字段；若需解释，放到字段帮助 |
| **ConfigMaps** · 596 | 标题说明「以键数量与创建时间摘要展示」；单选项；"值"搜索 | 说明复述列；搜索暗示可搜值而界面没有值；没有任何对象的空态已有清楚文案 | 删说明、单选项，placeholder 改为键 / 命名空间；保留键数量、创建时间、命名空间和 YAML 只读入口 |
| **Secrets** · 653 | 标题说明，但其中「服务端只透传键名与类型，Secret 的值不会发送到浏览器」是安全事实，不能当普通废话删；单选项；"值"搜索 | 用「值⋯」placeholder 与隐藏值的事实相冲突；秘密值不应成为可搜索字段的暗示 | 保留安全事实，但放到锁图标/字段标题的按需帮助中；placeholder 改为名称、类型、键名；保留键名、类型、创建时间和只读 YAML 入口 |

**统一列表模板建议**

```text
[标题] [仅筛选器无法表达的健康/容量摘要]                   [同步时间] [主操作]
[状态筛选 chips（含计数）]        [搜索真实字段] [有筛选/搜索时才显示 N 个结果]
[表格：名称(名称+命名空间) | 关键状态 | 关键数值 | 次要列 | 创建 | ⋯]
```

- 不再输出“单选项 segmented”。
- 名称下第二行只放命名空间；标签做成「标签 N」入口，可展开完整键值；长文本必须有完整值出口。
- 「⋯」统一表示"更多操作"；「查看详情」用名称或单独明确的入口；删除在菜单视觉分离。
- 空列表说明当前范围无对象即可；加载、错误、无权限各自有清晰状态，不用"教程"填空白。
- 表格行密度和字号不动；页头腾出的空间用于让表格更早开始，而不是把行高继续压小。

---

## 5. 对话框、创建流程与 Pod 详情

### 5.1 操作菜单与确认

| 入口 | 可退场的提示 / 重复 | 布局与语义问题 | 必须保留 |
|---|---|---|---|
| **Deployment 行菜单**（196×222） | 头部 `DEPLOYMENT · 名称`；每项右侧 `replicas / rollout / paused / YAML`；铅笔触发图标 | 页内首次打开位置正常，但最后一行打开时会沿 `top:37px` 向下伸出视口；菜单没有方向避让 | 扩缩容、重启、暂停/恢复、查看/编辑 YAML、下载、删除全部动作；RBAC 禁用状态；删除的二次确认和后果 |
| **扩缩容弹窗** | `修改会写入 spec.replicas 并交给 Deployment 控制器执行` 后半句是流程旁白；上半部重复当前 desired / Ready 与输入值 | 540px 宽、结构轻，无明显溢出；但提示恒定显示在输入旁，容易与目标值抢注意力 | 当前副本与 Ready 数；0–1000 整数限制；`设为 0 会停止全部 Pod，但保留 Deployment`；"减少副本可能中断正在处理的请求"；提交、取消、错误。建议只有目标值低于当前或为 0 时显示对应风险，正常填入时只显示简洁差值 |
| **YAML 编辑弹窗** | `KUBERNETES MANIFEST / DEPLOYMENTS` 眉题、`直接编辑 YAML 后由服务端用 PUT 替换`、`/api/kube/…/deployments` 路径 pill、页脚对保存/错误保留的重复解释 | 弹窗本身 940px、编辑器高度合理；工具栏中的路径与状态徽标与标题争焦点；只读时又重复"只读对象"和"不能通过 Explorer 修改" | `metadata.name / namespace 不可修改`；可编辑 / 只读状态；YAML 编辑器、复制、下载、关闭、保存；保存失败的原文与编辑内容保留。PUT 等服务端实现移入帮助；错误时再解释"失败会保留内容" |
| **删除 Deployment 确认** | `CONFIRM / LKE OPERATION` 眉题；`删除请求将直接提交给 Kubernetes API。` | 三条警告全部有实际后果，不能按普通"提示文案"删；但三条都被做成同权重的高亮块，读者反而不容易分辨"会删什么"和"不会删什么" | ① Deployment 删除并级联清理其 ReplicaSet 与 Pod；② Service / ConfigMap / Secret 等独立对象不会自动删除；③ 不可撤销，确认已有副本与备份。可把②改成"保留"语气并降低视觉权重，但语义必须保留 |

删除确认是"提示多但必须保留"的典型。用户关心的不是把警告变短，而是把**真实后果**放到最清楚的位置；删除流程应继续使用不可逆的确认模式。

### 5.2 创建 Deployment（表单 + 上传 YAML）

**当前实测**

- 页头眉题 + 标题高 53px，模式切换栏又占 36px，工作区从 y=254 才开始。
- 同一"未填写完"状态出现在三处：页头 `1 项待修正`、预览 `待修正`、表单底部 `请修正：请填写 Deployment 名称`。
- 右侧有 4 枚摘要徽标重复表单：`3 个副本`、`1 个容器`、`端口 8080/TCP`、`0 个环境变量`；再叠加 `apps/v1`、`DEPLOYMENT MANIFEST / PREVIEW`、`YAML · SYNCED TO FORM`、`POST apps/v1`、整句校验与调度说明。
- 表单名称为空时，右侧仍显示 `name: deployment` 与占位镜像 `image:tag`，是一个看似可用的清单；但表格/命令实际不能提交。Service 和 PVC 预览同样回退成 `service` / `pvc-name`。
- 更新策略两卡的说明被截断（见 1.1）。表单虽然现在已经可内部滚动，但这里的裁切发生在**两个选项内部**，不是滚动问题。
- 上传 YAML 空态把同一组说明说了三次：模式栏提示、拖放区提示、校验结果区的 `尚未导入 YAML…`；再加一条长"导入范围"说明。左右面板为了等高，在空态留下很大块无意义卡片面积。切换模式和重复状态又重复出现。

**建议**

- 页头只留返回、标题、创建方式切换（或标题下的短 tabs）和主操作；去掉重复的版本 / 校验状态 pill。
- 校验只放一个主位置：未提交时在靠近提交按钮的汇总 + 字段级；预览不再挂"待修正"；API 失败时展示原文和已完成步骤。
- 右侧预览只保留：标题「YAML 预览」+ 清单 + 复制/下载（若需要）+ 底部操作。摘要徽标、来源徽章、同步标签、`POST apps/v1`、教程式页脚全删或移入帮助。
- **预览不得伪造名称和镜像**。名称未填时用明显占位（空值、灰色 `待填写`）并在预览顶部标明"尚未完成，非最终清单"，而不是回退为能提交的对象名。
- 更新策略，以及任何条件性后果（0 副本、暂停发布等）按触发状态显示；策略卡允许换行。
- YAML 空态只保留一个拖放区和一条 2 行以内的范围说明：
  - 一次一个 Deployment；List / 多文档 / 其他 kind 被拒绝；
  - 直接提交，不映射回表单；`readinessProbe`、`envFrom` 等高级字段保留。
  这三点需保留（影响成功率和数据完整性），但只在文件操作区说一次。右侧占位编辑区可保留；空态下不要让左右面板为了填满屏幕而拉到大片空白。
- 导入校验通过后，汇总信息（名称、命名空间、副本、容器数）已有真实数据，可以留；验证失败保留原文与具体行号。

对照见 [compare-03-create-deployment.png](compare-03-create-deployment.png)（概念稿中模式移入页头、校验合并、预览只留 YAML，表单顶部从 254px 上移到 197px）。

### 5.3 创建 Service

| 类别 | 内容 |
|---|---|
| 可以退场 / 缩短 | 标题上下的版本、校验徽标重复；右侧 `SERVICE MANIFEST / PREVIEW`、`YAML · SYNCED TO FORM`、四枚摘要和 `POST v1`；每种 Service 类型选项下的长定义；`Headless Service ...用于直接发现每个 Pod 的 DNS 记录` 的教程句；区域标题右侧 `spec.selector` / `spec.ports[]` 等代码路径；类型选项卡片中的平台实现说法 |
| 布局问题 | 左侧 817px 表单与 484px 预览等高，空态下方空余较多；顶部两排徽标与预览重复；错误态在页头、预览、表单重复；默认 `ClusterIP` 时页脚仍展示 LoadBalancer 的 NodeBalancer 费用说明，脱离当前选择 |
| 建议 | 预览只留 YAML 与操作；Service 类型的说明保留一行即可（`ClusterIP` / `NodePort` / `LoadBalancer` 名称本身已很标准），端口范围、LoadBalancer 会申请 NodeBalancer 且可能单独计费——保留但在选中 LoadBalancer 时就近显示，不用常驻页脚；保留 selector、端口、session affinity、external traffic policy、Headless 选项、DNS-1123 校验、名称不可变性、创建结果与 API 错误；预览名称空白时不能显示 `name: service` |

**注意**：LoadBalancer 的额外费用是钱包相关后果，必须保留并在创建前可见。它是"放对位置、按条件出现"的问题，不是删除对象。

### 5.4 创建 PVC

| 类别 | 内容 |
|---|---|
| 可以退场 / 缩短 | 页头与预览重复的状态徽标；`PVC 是命名空间级对象`；`必须显式选择；不会回退到默认 StorageClass` 与下方必填提示重复；`spec.accessModes[]`、`resources.requests.storage` 代码路径；`不会伪造 Bound` 的系统保证；四种访问模式各写一长段的教程式解释；页脚流程说明 |
| **必须保留** | 名称 DNS-1123 subdomain / 253 字符上限；StorageClass 必选、无默认时不回退；访问模式选择本身与兼容性警告（LKE Block Storage 通常只支持 ReadWriteOnce；多节点写需要文件存储）；选择不兼容模式时 PVC 可能保持 Pending 的后果；容量及单位；创建后真实结果与错误 |
| 布局问题 | 4 个访问模式卡片信息比标签多，视觉重量接近整页重点；名称为空时预览 `name: pvc-name`；页脚大段说明；与 Service 相同的等高空白、徽标重复 |

**建议**：把访问模式的"名称 + 短定义"放在选项里，把"与当前 StorageClass 不兼容的后果"放到选择后的条件提醒区。四种标签可保留 RWX / RWOP 等标准缩写，但不必用整段教程占每一张卡。预览不得用 `pvc-name` 冒充最终名字。

### 5.5 创建 Namespace

| 类别 | 内容 |
|---|---|
| 当前优点 | 单字段弹窗，层级清楚；没有多余统计卡和双栏预览，是其他创建流程可以参考的复杂度上限 |
| 可以退场 | 眉题 `CREATE / NAMESPACE`；`本版本只开放创建，不提供 Namespace 的编辑或删除。` 这是产品范围旁白，功能入口本身已经说明能力；如确需披露，可移到帮助 |
| 可以缩短 | `标签 可选 用于标识和筛选，例如 env / payments` → 标签（可选）+ placeholder 示例；空态「尚未添加标签」可保留一行或直接显示添加入口 |
| 必须保留 | 名称必填、1–63 字符及 DNS-1123 label 规则；**创建后名称不可修改**；标签添加/删除；创建失败原因与防重复提交 |

### 5.6 Pod 详情：日志 / 概览 / 事件 / YAML

**当前问题**

- 标题区 `KUBERNETES / WORKLOADS / PODS / DETAIL` 与左侧导航重复；长 Pod 名 + 状态 + 命名空间/IP/节点有真实价值，应保留。
- 日志头 `读取容器 stdout / stderr，只读` 是功能旁白；右侧三张卡的 `kubelet 上报`、`labels`、`METADATA`、`STATUS`、`CONTAINERS` 是重复标签。
- 自动刷新存在两个提示：标签栏右侧 `每 5 秒自动刷新日志` 与工具条的 `自动刷新 5s` 按钮；`Pod 状态同步于时间` 又是另一个同步时间。
- 日志底栏是完整 API 路径与查询参数：`来源 GET /api/v1/namespaces/prod/pods/.../log?...`。对排障者有用，对默认阅读日志的人是实现噪声；整行占日志终端下的可读高度。
- `上一个容器` 标签有歧义：开启后旁边才解释"上一个已终止容器实例"，应直接叫「上一容器实例」或「上次终止实例」。
- 概览 tab 的 6 个字段与 Conditions 是清晰的；事件可保留真实消息；YAML tab 已经只读呈现，无需再解释能力。

**建议**

- 保留 Pod 名称、状态、namespace/IP/node、日志容器选择、末尾行数、时间戳、自动刷新、下载、删除、Pod 状态/容器资源/标签、事件/YAML。
- 日志头去掉 stdout/stderr 旁白；卡片头去掉装饰性英文；底栏完整 API 地址移入"诊断信息"展开区，常驻只留 `更新于 22:01:36`。
- 自动刷新状态只出现一次；将 Tab 栏的同步信息与日志同步合并到一处。错误和无日志输出继续在日志区显示具体原因。
- 删除 Pod 按钮的 disabled 原因仍受 RBAC 约束，不应隐藏。

---

## 6. 三个概念稿说明了什么

| 对照 | 改变 | 保留 | 量化 |
|---|---|---|---|
| Deployments | 3 张卡片 → 标题下 1 行健康摘要；对象总数由筛选器承担；默认结果计数在无搜索时隐藏；labels 折成「标签 N」；操作统一 ⋯；去掉副标题与重复刷新 | 6 个对象的全部字段与值、全部筛选与搜索、4 种状态、可用/就绪/镜像/策略/时间、所有行操作；标签仍可查看和搜索 | 标题区 75→57px；表格顶 371→259px，上移 112px，约多 2 行可见 |
| Service TLS | 760×821 单列 → 880×503 双栏；证书/Secret 在左，结果与后果在右；底层注解、PUT/保留字段和 CCM 细节折叠到高级设置；去掉眉题、subtitle 重复和页脚流程旁白 | 证书有效性/到期/域名/签发机构；现有 443/TCP→8443；Service 类型、外部地址；DNS-1123 名称约束；同名非 TLS Secret 拒绝、旧 Secret 不删除、不新建/删除 NodeBalancer、CCM 延迟 | 高度 821→503px（−318px）；1366×768 下原先内滚 173px，概念稿不需要内滚（证书元数据为演示数据） |
| 创建 Deployment | 模式切换移入页头；只保留就近校验；移除 4 枚摘要与重复来源/校验/同步徽标；预览只留 YAML；策略卡小字允许换行；帮助说明退出默认层 | 表单全部字段与限制、所有 YAML 内容、错误原文、创建/取消按钮、0 副本后果、单文档和高级字段约束 | 表单顶部 254→197px（−57px）；避免两条策略说明被裁断 |

**以下是审计时的概念稿说明；实际实施结果以 [IMPLEMENTATION.md](IMPLEMENTATION.md) 和当前页面为准**：

- 它们是在当前页面 DOM 上临时改结构 / 样式后截图的，不是新路由或新组件。
- TLS 概念稿的 `api-gateway-2026 · api.example.test` 与剩余 42 天是演示证书元数据；`before` 捕获的是当前无证书的错误态。所有 Service、端口、外部地址来自当前 mock。
- Deployments 的「标签 N」入口代表折叠交互，落地时需要键盘可达的弹出层或详情区域；截图只是它的视觉位置。
- 概念稿都把侧栏分组英文去掉了，但保留了左侧中文分组、标准资源类型名与所有计数。这是为了验证"减少一级噪声"后的视觉结果，不是要求全站中文与 Kubernetes 术语二选一。

---

## 7. 实施顺序与验收（P0–P4 已完成，实际问题与结果见 IMPLEMENTATION.md）

### P0 · 先把错误修对（范围小、确定性高）

1. PVC 统计区改为 3 列或合并摘要；给所有统计卡设定不允许文本溢出的约束，用长文本/3 张/5 张卡分别测试。
2. 统一 CPU / 内存 units formatter，修正 Nodes KPI 与表格；显示同一个单位标准。
3. 长列表菜单做上下翻转/视口避让；验证最后一行、滚动中间行、窗口高度 768。
4. 名称副标题和 StorageClass 等长文本补完整值出口；没有 title 的省略不是可接受的"信息设计"。
5. 更新策略说明允许换行，修复 160/238 的裁切。

### P1 · 统一列表模板（收益最大）

1. 删除 17 个视图的固定 `desc`；保留需要解释的数据口径，但移到列头/帮助。
2. 17 个视图只保留一个刷新入口；页头保留同步时间与主操作。
3. 删除 11 个通用列表的无作用单选项；按各资源真实列生成搜索 placeholder。
4. Deployments / Services / PVC / Nodes 的 KPI 与筛选器去重；统计卡只在表达筛选器无法表达的健康/容量数据时保留，并将空数据指标隐藏。
5. 用筛选器计数 + 条件性结果计数替代重复总数；动行操作进入统一的"⋯"模式；labels 改成可访问的折叠入口。
6. 复测 1600×1000 与 1366×768：主表格的起始位置、首屏可见行数、无文字重叠、无水平溢出，键盘可以到达搜索、筛选、菜单与标签入口。

### P2 · 重排创建与 TLS

1. Service TLS 按概念稿的方向做信息分组与高级设置折叠；保持两个写操作、部分失败信息与重试语义。
2. 三个创建页统一预览规范：不生成伪造的可提交值；去掉重复状态、重复摘要、技术页脚；费用和空值后果按条件出现。
3. Deployment YAML 模式把重复说明压成一条范围说明；空态不再被等高面板硬撑；保留高级字段、单文档限制与错误的原文。
4. 对焦点顺序、`aria-expanded` / `aria-controls` / `role=dialog` 的现状做一次浏览器与屏幕阅读器验证，不要只做静态视觉验收。

### P3 · Pod 详情与低优先级清理

- 日志底栏的 API 查询串折叠到诊断区；`上一个容器` 改名；自动刷新和同步信息合并；去掉装饰英文。
- Namespace 弹窗和其他共用确认框只做小幅文案整理；删除确认的三条后果保留。
- 在这些之后，再评估标题、导航分组是否继续减层；不要在 P0/P1 未做时先全局改版。

### 验收口径

- **数据零损失**：每个视图的行数、状态、关键值列、容量/端口/镜像/副本等数值与当前一致；仅改变说明和布局，不隐藏字段，不删除数据。
- **关键后果仍在**：0 副本、扩缩容减少中断请求、删除级联与不可逆、TLS 不新建/删除 NodeBalancer、同名非 TLS Secret 拒绝、旧 Secret 不删除、CCM 延迟、费用、YAML 高级字段保留、部分失败可安全重试，都能在相关动作附近找到。
- **几何验收**：在 1600×1000 与 1366×768 下，无文字相交/裁切；菜单不超出视口；关键输入和按钮不被水平挤出；必要的滚动容器有可发现的滚动条或明确的滚动区域。
- **文案验收**：默认视图里不出现 `usableFor=lb`、PUT/status/resourceVersion/base64、`POST apps/v1`、完整 API URL 等实现细节；它们可以出现在高级/诊断/帮助中。字段约束和错误原文不在此列。
- **可访问性**：折叠入口支持键盘与焦点回退；不把关键信息仅藏在 hover 中。

---

## 8. 可以删除、移动与必须保留的清单

### 可以删除（默认视图）

- 17 个视图标题下的功能定义 / 页面用途说明。
- 标题上方的装饰性眉题、分组英文字、全大写装饰微标签、菜单右侧的代码词提示。
- 重复刷新、无作用的单个分段选项、无筛选时重复的对象总数。
- 空数据的指标卡和解释它为何为空的来源注解。
- 创建表单/预览中重复的版本、状态、副本/容器/端口/环境变量徽标。
- POST / PUT / GET、API 路径、`usableFor=lb`、`resourceVersion`、base64、`metadata.annotations` / `spec.ports` / `status` 等实现细节在默认层的常驻展示。
- "先创建再读取再更新""任一步失败会保留错误""不会伪造 Bound""由 Deployment 控制器执行"等流程旁白与系统保证；失败时再显示具体阶段。

### 应移动 / 按条件显示

- "CPU/内存为 requests 汇总，不是实时使用率" → CPU/内存列头说明或帮助（重要数据口径）。
- "Secret 值不会发送到浏览器" → 锁标识的帮助说明（安全事实）。
- Pending 的可能原因、StorageClass 兼容性 → Pending 行/访问模式选择后的条件提示。
- TLS 的详细注解、PUT 更新范围与保留字段 → 可展开高级设置。
- 服务类型定义、Namespace 版本范围等 → 简短帮助或空态，不常驻。
- "节点扩缩容在节点池管理" → 节点页入口的说明或跳转后的页面，而非长页头段。

### 必须保留

- 所有资源名称、命名空间、状态、计数、容量/单位、端口、IP/主机名/外部地址、镜像、标签键值、副本/就绪/可用数、创建时间、事件消息、日志内容。
- 所有可输入字段、选项、校验（DNS-1123、长度、端口 1–65535、副本 0–1000、资源数量格式、selector 固定与标签匹配等）。
- RBAC 与只读原因的说明；禁用按钮应可查询原因。
- 不可逆后果：删除级联与独立对象不删、备份提醒、0 副本停止 Pod、缩减副本可能中断请求、暂停/恢复 rollout 的后果、重启的行为。
- TLS 后果：仅 LoadBalancer、同名非 TLS Secret 拒绝、不自动删除旧 Secret、不新建/删除 NodeBalancer、端口保持与新增、CCM 生效延迟、部分失败后的已完成阶段与重试说明。
- 费用：NodeBalancer 可能独立计费；与资源创建同时出现。
- 预览和编辑的事实：YAML 不映射回表单、高级字段保留、名称/命名空间不可修改、失败保留输入与原文错误。
- 加载、空数据、无权限、错误、重试和真实状态；截图里的数据是演示数据，不应用于生产判断。

---

## 9. 边界与未覆盖

- 浏览器验证基于 Chrome 的 headless CDP，在 1600×1000 和 1366×768 两个视口；没有覆盖 1024px 以下、Safari/Firefox、真实移动设备和屏幕阅读器。
- 数值来自 mock 数据集（集群、Pod、证书等为演示），不包含真实生产账号资源；生产账号对象更多时，长表和菜单问题会更明显/更早出现。
- 审计阶段没有修改生产实现；P0–P4 随后已完成，见 [IMPLEMENTATION.md](IMPLEMENTATION.md)。`compare-*.png` 仍保留为当时的静态概念稿，其按钮是展示性的；实际交互以当前页面为准。
- 下文没有覆盖 LKE 集群创建、节点池管理等 LKE 其他模块；只在与 Explorer 入口/退出相关时提及。此外，本轮没有审计非 Explorer 页面，`copy-trim` 的历史约束是背景而不是本轮审计对象。

---

*审计与概念稿位于 `mockups/lke-explorer-concise/`；概念截图由临时 DOM/CSS 注入生成。生产实现与最终验证见 [IMPLEMENTATION.md](IMPLEMENTATION.md) 及 `evidence/implemented/`。*
