# LUMEN · LKE Explorer — Kubernetes 集群资源管理 UI 效果图

> **实现状态（2026-12-25）**：以下为审批时的静态设计稿；对应的 Kubernetes Cluster Explorer 已在主程序实现（LKE 详情 →「LKE Explorer」），实机截图见 `docs/screenshots/32`–`39`，功能、BFF、路由与验证见根目录 [README · LKE 章节](../../README.md#8-lke-集群生命周期--kubernetes-explorer真实功能)。下面“没有修改生产接口、路由或页面”的描述是设计稿交付时的历史状态。

这是在 LKE 集群创建之后，**在当前 LUMEN 面板中集成 Kubernetes 资源管理**的 UI / 交互设计稿：服务端用集群的 kubeconfig / API Endpoint 访问 Kubernetes API，前端提供类似 Rancher Cluster Explorer 的分组导航、列表、详情与操作，视觉继续沿用 LUMEN。

> 本轮只新增 `mockups/lke-explorer/` 下的静态效果图、HTML/CSS 与说明，**没有修改生产接口、路由或页面**。版本号、命名空间、Pod 名、IP、价格等均为演示数据。

## 效果图清单

单屏为 **1600 × 1000**，总览板为 **3000 × 1510**。

| 图片 | 场景 | 说明 |
|---|---|---|
| `00-overview-board.png` | 总览板 | 8 屏全景、导航结构、服务端连接架构与范围 |
| `01-explorer-overview.png` | 集群资源概览 | 连接状态、资源数、异常告警、工作负载健康、最近事件 |
| `02-deployments.png` | Deployments 列表 | 状态 / 副本 / 镜像 / 更新策略；展开 Rancher 风格的行操作菜单 |
| `03-create-deployment.png` | 创建 Deployment | 表单与右侧同步 YAML：名称、命名空间、副本、标签、容器、端口、环境变量、资源、更新策略 |
| `04-pod-logs.png` | Pod 详情与日志 | 实时日志终端、容器选择、Pod 状态、Owner、容器、标签与事件 |
| `05-services.png` | Services 列表 | ClusterIP / NodePort / LoadBalancer、Cluster IP、外部地址、端口映射、Selector、Endpoints |
| `06-create-service.png` | 创建 Service | 选择 Service 类型、selector、端口映射；LoadBalancer 与 Linode CCM 的提示；同步 YAML |
| `07-storage-pvc.png` | PersistentVolumeClaims | Bound / Pending、容量、访问模式、StorageClass、绑定 PV、Pending 原因与回收策略提示 |
| `08-nodes.png` | Nodes | Ready / NotReady、角色、kubelet、内网 IP、CPU / 内存 Requests、Pod 数；只读边界 |

直接打开对应 `.html` 可编辑原稿；评审 / 分发使用 PNG。

## 导航结构（参考 Rancher Cluster Explorer）

进入某个 LKE 集群后，LUMEN 顶栏保持不变；其下增加 **集群上下文栏**（集群名、状态、版本、LKE 地域、控制平面 HA / ACL 摘要、命名空间选择器、Kubernetes API 连接状态、刷新与 Dashboard）和左侧资源导航：

| 分组 | 菜单项 |
|---|---|
| **集群 / CLUSTER** | 概览、Nodes、Namespaces、Events |
| **工作负载 / WORKLOADS** | Deployments、StatefulSets、DaemonSets、Pods、Jobs、CronJobs |
| **服务发现 / SERVICE DISCOVERY** | Services、Ingresses |
| **存储 / STORAGE** | PersistentVolumeClaims、PersistentVolumes、StorageClasses |
| **配置 / CONFIG** | ConfigMaps、Secrets |

设计参考了 Rancher Cluster Explorer 的菜单分类：Workloads（Deployments / StatefulSets / DaemonSets / Pods / Jobs / CronJobs）、Service Discovery、Storage 与配置资源，以及行尾 `⋮` 操作菜单的模式。本轮视觉重点覆盖 **Nodes、Deployments、Pods、Services、PVC**；其余项保留在导航中，复用同一套资源列表 / 详情模板，后续按需补专属创建表单。

## 连接架构：kubeconfig 只留在服务端

前端**不接收 kubeconfig 明文**，也不允许浏览器自由构造任意 Kubernetes API 路径。推荐的数据流：

```text
Browser (LUMEN Explorer)
   │  /api/k8s/...（只传 accountId / clusterId / resource / namespace / name / action）
   ▼
Panel BFF（服务端）
   │  1. 取 LKE 集群的 kubeconfig：GET /v4/lke/clusters/{id}/kubeconfig
   │     （account token 必须具有 lke:read_write）
   │  2. 在内存中缓存 kubeconfig，按 accountId + clusterId 索引，短 TTL；401 时刷新一次
   │  3. 用 kubeconfig 中的 API Server / CA / client cert 或 token 发起请求
   ▼
Kubernetes API Server（https://…linodelke.net:443）
```

- **为什么需要 `lke:read_write`**：Linode 的 `GET /lke/clusters/{id}/kubeconfig` 需要 `lke:read_write`；只有 `lke:read_only` 的账号 Token 无法拉取 kubeconfig，Explorer 应显示连接受阻并说明需要管理员补权限 / 配置独立只读 kubeconfig（后者不在本轮范围）。由于 LKE kubeconfig 自带集群管理员访问权，服务端必须限制可调用的资源与动作，并在每次写操作前校验面板管理员会话、Origin、scope 与 Kubernetes 权限。
- **不持久化到浏览器**：kubeconfig 不写入 localStorage、不塞入页面 HTML、不在接口响应、日志或错误堆栈中输出；服务端内存缓存可设置 TTL 并支持失效。页面只展示派生的连接状态。
- **动作白名单**：BFF 只代理需要的资源类型与动作（见下表），不是透明的任意 HTTP 代理；目标 namespace / name 必须来自 URL，且做资源名与 URL 编码校验。
- **权限检查**：通过 Kubernetes `SelfSubjectAccessReview` / `SelfSubjectRulesReview` 以当前 kubeconfig 身份检查 `canI`，在 UI 中禁用不可用动作并说明；实际 API 请求仍由 Kubernetes RBAC 二次强制。LKE 默认 kubeconfig 是管理员，因此前端还需用面板策略和危险确认保护破坏性操作。
- **网络失败**：区分无权限、集群不可达、kubeconfig 过期、命名空间 / 对象已删除、资源版本冲突（409）与 API 限流（429）；断连时保留缓存或显示明确离线态，不能伪装成空列表。

### 建议的 BFF 资源映射

| 页面 / 操作 | Kubernetes API | 说明 |
|---|---|---|
| 概览聚合 | `GET /apis/apps/v1/deployments`（全命名空间）、`/api/v1/pods`、`/api/v1/nodes`、`/api/v1/persistentvolumeclaims` / `…/events` | 按 RBAC 过滤；节点 / Pod / Deployment 状态取 `status.conditions` / `phase` 等原始字段 |
| Namespace 列表 | `GET /api/v1/namespaces` | 用于命名空间选择器；切换后列表请求带 `namespace` 或使用全命名空间路径 |
| Deployments 列表 | `GET /apis/apps/v1/deployments?namespace=…` | 行展示 replicas / readyReplicas / availableReplicas、images、strategy |
| 扩缩容 | `PATCH /apis/apps/v1/namespaces/{ns}/deployments/{name}/scale` | 只改 `spec.replicas`，使用 scale 子资源 |
| 重启 Deployment | `PATCH /apis/apps/v1/namespaces/{ns}/deployments/{name}` | 修改 Pod template 的 `kubectl.kubernetes.io/restartedAt` 注解，触发 RollingUpdate |
| 暂停 / 恢复发布 | `PATCH /apis/apps/v1/namespaces/{ns}/deployments/{name}` | `spec.paused: true / false`；暂停状态在列表中标识并提供恢复 |
| 查看 / 编辑 / 下载 YAML / 删除 | `GET`、`PATCH`（服务端 Apply 或带 resourceVersion 的更新）、`DELETE …/deployments/{name}` | 删除即级联清理受管 ReplicaSet 与 Pod；必须确认；初始版本不做基于历史 ReplicaSet 的回滚 |
| 创建 Deployment | `POST /apis/apps/v1/namespaces/{ns}/deployments` | 表单需保证 `spec.selector.matchLabels` 与 `spec.template.metadata.labels` 匹配；创建成功后进入详情 |
| Pods / 日志 | `GET /api/v1/namespaces/{ns}/pods`；`GET …/pods/{pod}/log?container=…&tailLines=200&timestamps=true&follow=true` | 日志支持容器选择、tail lines、时间戳、跟随（SSE / WebSocket 由 BFF 转发）；本版不做 exec / attach |
| Service 列表 / 创建 / 编辑 / 删除 | `GET/POST/PATCH/DELETE /api/v1/namespaces/{ns}/services` | 类型 `ClusterIP` / `NodePort` / `LoadBalancer`；selector 匹配 Pod labels；端口 `port / targetPort / protocol / nodePort`；Headless 用 `clusterIP: None` |
| PVC 列表 / 创建 / 删除 | `GET/POST/DELETE /api/v1/namespaces/{ns}/persistentvolumeclaims`；`/api/v1/persistentvolumes`、`/apis/storage.k8s.io/v1/storageclasses` | 展示 accessModes、requests.storage、storageClassName、volumeName、phase 与 Events；动态供给依赖 StorageClass / CSI |
| Nodes 列表 / 详情 | `GET /api/v1/nodes`；可选 `GET /apis/metrics.k8s.io/v1beta1/nodes` | 只读；CPU / 内存列是 Pod requests 汇总（对比 allocatable），不是实时用量；metrics-server 可用时单独显示使用量 |
| Ingress / ConfigMap / Secret 等 | 同名命名空间资源 API | 本轮仅在菜单中占位，复用列表模板；Secret 永不把 value 回传前端，只返回 key 数量与类型 |

## 关键交互约定

### 通用

- **集群切换 / 命名空间**：集群上下文栏始终显示当前集群与命名空间；切命名空间后列表、计数、筛选全部刷新，当前页面的 `?cluster=…&ns=…&view=…` 深链接可恢复。命名空间为「全部」时调用集群级列表并按 RBAC 过滤。
- **列表**：搜索（名称、标签、Namespace）、状态筛选、刷新；行点击进入详情；行尾 `⋮` 展开操作菜单；危险动作（删除）以红色分隔并在确认框中写明对象与级联影响。
- **操作反馈**：按钮进入 loading 防重复提交；成功后刷新对应列表 / 详情与相关计数；409 冲突提示重新加载；403 显示“Kubernetes RBAC 禁止 …”；429 提示稍后重试；异步对象（Pod 创建、Service External IP、PVC Pending）显示进行中状态。
- **空 / 降级态**：当前 namespace 无资源时给出“清除 namespace 筛选”与“创建”入口；API 不可达时显示连接错误与重试，保留上次成功时间；metrics 不可用时隐藏 / 标记指标而不是显示 0。
- **读屏与键盘**：侧栏使用 `nav` 语义与 `aria-current`，行操作菜单支持 Esc / 点击外部关闭，状态不只依赖颜色。

### Deployments（02 / 03）

- 列表中的 `Available` / `Progressing` 来自 `status.conditions`，副本数字取 `status.readyReplicas` 等；不把“副本 Ready”直接等同于 Available。
- 行操作：**扩缩容**（输入新 replicas，显示当前 → 目标及影响）、**重启**（仅加 restartedAt 注解，不修改镜像）、**暂停 / 恢复发布**、**查看 / 编辑 YAML**、**下载 YAML**、**删除**。编辑 YAML 提交前做 schema / 必填字段校验，带 `resourceVersion` 处理 409 冲突；回滚、历史版本对比留在后续。
- 创建表单实时生成 YAML；默认 `RollingUpdate`，可选 `Recreate`；镜像、端口 1–65535、requests ≤ limits、selector 与 template labels 匹配、名称 / namespace 合法性均在客户端提示，最终以 Kubernetes 准入结果为准。
- 标签 / 注解：selector 必须匹配 Pod template labels，界面直接显示匹配结果；RBAC 不足时隐藏不可用动作而非发送请求。

### Pods 与日志（04）

- 日志区按容器选择；支持 `tailLines`、时间戳开关、实时跟随、下载 `.log`。日志只读，不提供 terminal / exec（Kubernetes exec 需要 SPDY / WebSocket 升级与额外权限，属于后续迭代）。
- Pod 详情展示 phase、Pod IP、Node、QoS、restartCount、ServiceAccount、Owner（ReplicaSet → Deployment）、容器镜像 / ports / resources、labels / annotations 与近期 Events。
- 删除 Pod 前说明：若由 Deployment / StatefulSet 管理会被控制器立即重建；不要在排查时误以为是永久删除工作负载。日志 / 详情下载需考虑脱敏，不把 Secret 内容打到日志区。

### Services（05 / 06）

- 类型选择影响字段：`ClusterIP`（可设 `clusterIP: None` 为 Headless）、`NodePort`（可选 nodePort，范围通常 30000–32767）、`LoadBalancer`（External IP 由云控制器回填）。
- 在 LKE 中 `type: LoadBalancer` 由 **Linode Cloud Controller Manager** 创建 NodeBalancer（可能与已有 NodeBalancer 资源独立计费）；创建页明确提示，列表显示 External IP 与状态过渡（Pending → IP）。
- selector 为空 / 不匹配时仍可创建 Service，但 Endpoints 为空；提供匹配 Pod labels 的辅助选择或提示。端口行校验 name、port、targetPort、protocol、nodePort 唯一性。
- 编辑 / 删除 Service 会立即改变集群内流量入口；确认框写明影响；支持导入 YAML，后续再做 Ingress 专属表单。

### Storage（07）

- PVC 列表展示 phase（Bound / Pending）、容量、accessModes、storageClass、绑定 PV；Pending 行展开 Events 原因。StorageClass 与 PV 列表可查看，但由集群管理员维护，不提供随意删除。
- 创建 PVC 需选择 namespace、StorageClass、accessModes（RWO / ROX / RWX / RWOP，按 CSI 实际支持）与 requests.storage；创建后等待绑定，不把 Pending 显示成失败。
- 删除 PVC 前提示 `reclaimPolicy`（Retain / Delete）影响：Retain 时 PV 及底层 Linode 块存储可能继续计费，需要另行清理；扩容仅在 StorageClass 允许 `allowVolumeExpansion` 且驱动支持时开放（本版可只做只读提示）。

### Nodes（08）

- Nodes 为只读观察视图：节点对象是 LKE 管理的一部分，**不在 Explorer 中删除 Node 对象**。需要扩缩容、回收或升级时，跳回既有 LKE 节点池管理 / 回收流程。
- 展示 Ready / NotReady、角色、kubelet 版本、内网 IP、CPU / 内存 Requests（requests 总和与 allocatable 对比）、Pod 数、加入时间、节点池来源。实时 utilization 仅在 metrics-server 存在时从 `metrics.k8s.io` 读取，否则明确不可用。
- 行菜单为「查看详情 / 查看 YAML / 查看关联 Pod / 到 LKE 节点池管理」，不提供 Delete Node 或随意 Patch。

## 本轮范围与边界

- **已画出的重点屏**：列表（Deployments / Services / PVC / Nodes）、创建（Deployment / Service）、Pod 详情与日志、节点与存储观察、通用行操作菜单、概览仪表盘。
- **菜单中占位、复用同一列表模板但未单独出图**：Namespaces、Events、StatefulSets、DaemonSets、Jobs、CronJobs、Ingresses、PersistentVolumes、StorageClasses、ConfigMaps、Secrets；实现时按对应 Kubernetes API 的资源字段补充列与专属动作。
- **不在本轮 v1 内**：Pod exec / terminal、port-forward、Helm / Apps / CRD / Operator、事件中心、告警与日志聚合、RBAC 可视编辑、多集群联合搜索、成本分摊；这些可以作为后续迭代。
- 设计依据：Kubernetes 资源 API（apps/v1、batch/v1、networking.k8s.io/v1、storage.k8s.io/v1）与 [Linode API v4](https://github.com/linode/linode-api-docs/blob/development/openapi.json)；导航分类参考 Rancher Cluster Explorer 的 Workloads / Service Discovery / Storage / Config 分组及行操作菜单。Rancher 文档参考：[Deploy workloads](https://ranchermanager.docs.rancher.com/how-to-guides/new-user-guides/kubernetes-resources-setup/workloads-and-pods/deploy-workloads)、[Upgrade workloads](https://ranchermanager.docs.rancher.com/v2.13/how-to-guides/new-user-guides/kubernetes-resources-setup/workloads-and-pods/upgrade-workloads)。

## 原稿与渲染

```text
00-overview-board.html/.png    8 屏总览板
01-explorer-overview.html     资源总览
02-deployments.html           Deployments + 操作菜单
03-create-deployment.html     创建 Deployment
04-pod-logs.html              Pod 详情与日志
05-services.html              Services 列表
06-create-service.html        创建 Service
07-storage-pvc.html           PersistentVolumeClaims
08-nodes.html                 Nodes
lke-ui.js                     共享顶栏、集群上下文栏、Rancher 风格分组侧栏
explorer.css                  Explorer 布局、表格、菜单、日志终端、表单
board.css                     总览板样式
menu.css / menu.js            来自 ../lke 的 LUMEN 顶栏
lke.css                       来自 ../lke 的页面基础与 LUMEN 组件
icons.js / fonts / fonts.css  图标与本地字体
render.py                     Chrome headless 渲染与尺寸校验
```

重新生成：

```powershell
python render.py
```

`render.py` 使用与 `../lke/render.py` 相同的 Chrome headless 方案；`01`～`08` 使用 `--virtual-time-budget` 等字体与图片稳定，3000px 总览板使用 `--run-all-compositor-stages-before-draw`。

> 本目录只是设计稿；真实实现需要新增服务端 BFF / Kubernetes 客户端、权限与审计、删除 / 更新确认、错误与加载状态，并补充集成测试。当前仓库的生产代码没有接入该 Explorer。
