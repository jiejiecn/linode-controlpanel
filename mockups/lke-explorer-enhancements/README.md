# LKE Explorer 三项增强：问题分析、修改方案与效果图

> **阶段：实现前的设计基线与效果图。** 三项功能已按本方案实现，并通过自动化与浏览器验证；以下截图保留为设计阶段的效果图，不是实现后的实时截图。实际界面和交互以当前代码为准。
>
> 效果图是在本地隔离环境（Mock API）运行当时的版本，再在浏览器内临时注入 CSS / DOM 得到的界面预览，用来确认布局、文案和交互位置。图中的文件名、Namespace `payments-prod`、Deployment `payments-api` 等均为演示数据。
>
> 分析基准：`9d319ff`。以下行号均指该版本。

## 总览

| 问题 | 根因 | 建议方案 | 规模 |
|---|---|---|---|
| Deployment 创建表单看不到下方选项 | 左侧表单固定在一屏高度内，内容超出后又被 `overflow:hidden` 裁切，滚动链断开 | 表单卡片内部独立滚动，右侧预览保留并可独立滚动 | 小，优先做 |
| 无法创建 Namespace | 界面没有入口；服务端集群级 POST 路由直接返回 405，创建校验也拒绝 Namespace | 只在 Namespaces 页增加「创建 Namespace」及弹窗，服务端仅开放 Namespace create | 中 |
| Deployment 创建不能上传 YAML | 创建页只有表单；右侧 YAML 是只读预览；现有手写解析器只支持很窄的 YAML 子集 | 增加「表单创建 / 上传 YAML」模式、文件入口、可编辑清单和完整 YAML 解析校验，复用现有 Deployment 创建接口 | 中偏大，单独一个里程碑 |

---

## 一、Deployment 创建时参数区不能滚动

### 1. 现象与实测

实际浏览器 1600 × 1000 打开「LKE → 集群 → LKE Explorer → Deployments → 创建 Deployment」：

| 容器 | clientHeight | scrollHeight | overflow-y | 实际表现 |
|---|---:|---:|---|---|
| `.exp-main` | 870 | 870 | auto | 自身没有可滚动余量 |
| `.dep-create-grid` | 745 | 745 | visible | 被 flex 限制为视口高度 |
| `.dep-form-card`（左侧表单） | 732 | 805 | **hidden** | **73px 内容被裁切且无法滚动** |
| `.dep-yaml-card .codebox`（右侧预览） | 510 | 705 | **hidden** | 长 YAML 同样会被裁切 |

默认画布下，第三段「03 更新策略」的标题在 y=914～935 可见，但下面的 RollingUpdate / Recreate 选项位于 942～1026，被卡片底边截断。对表单连续发送 8 次滚轮事件后：

- `.dep-form-card.scrollTop` 仍为 0
- `.exp-main.scrollTop` 仍为 0
- `window.scrollY` 仍为 0
- 第三段底部 1026 大于表单底边 967，选项仍不可见

![修改前：表单底部与更新策略选项被裁切](00a-before-deployment-form-clipped.png)

### 2. 根因

- `web/lke-console.css:867` 的 `.dep-create-grid` 使用 `flex:1; min-height:0`，在固定高度的 Explorer 画布里收缩到剩余视口高度。
- `web/lke-console.css:868` 的 `.dep-form-card` 同时设置了 `min-height:0` 和 `overflow:hidden`。卡片被限制在约 734px，但内容需要 805px，因此溢出内容被直接剪掉。
- 生产样式 `web/lke-console.css:1002` 给 `.exp-main` 加了 `overflow-y:auto`，看起来「外层可滚动」；但内部 grid 没有超过外层高度，真正超出的内容藏在禁止滚动的表单卡片里，所以外层滚动条不会出现，滚轮也没有作用。
- 右侧 `.dep-yaml-card .codebox` 同样由 `overflow:hidden` + `min-height:0` 限制，长清单会被裁切。

影响范围不止 Deployment：Service 和 PVC 创建组件也复用 `.dep-create-grid` / `.dep-form-card`（分别见 `web/views/lke-service-create.js:70-71`、`web/views/lke-pvc-create.js:90-91`、`web/views/lke-deployment-create.js:94-95`）。修复应作为共享布局修复并一起回归。

### 3. 修改方案

只让内容区内部滚动，不把整页改成滚动：

```css
/* 提案：仅示意，本次未写入应用 */
.lke-app .dep-form-card {
  overflow-y: auto;
  overflow-x: hidden;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
  scrollbar-width: thin;
}

.lke-app .dep-yaml-card .codebox {
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
}
```

- 左侧表单卡片成为独立滚动容器；顶部页头、右侧预览和底部提交按钮位置保持不变。
- 细滚动条沿用控制台绿色系；滚动条槽预留宽度，出现滚动条时左侧内容不横向跳动。
- 右侧只读 YAML 预览独立滚动；后续 YAML 上传模式的编辑区也遵守同一原则。
- 可选增强：卡片底部增加很淡的渐隐或向上小提示，只有「还能继续向下滚」时出现。它是提示，不代替滚动条。
- 不采用「整个 `.exp-main` 滚动」作为主要修复：那样会把左侧表单、右侧预览和底部操作一起推走，破坏左右对照与固定操作区。
- 不在多个创建组件里复制样式；统一在共享 CSS 修复，再按需给个别组件加类。

### 4. 效果图

滚动到顶部：左侧出现细滚动条，右侧长 YAML 也可滚动。

![修复后：表单与 YAML 预览各自可滚动，初始位置在顶部](01a-deployment-form-scroll-top.png)

滚动到底部：第三段完整显示 RollingUpdate / Recreate 和校验错误区域，右侧 YAML、提交按钮没有移动。

![修复后：滚到底部可以完整看到更新策略和错误提示](01b-deployment-form-scroll-bottom.png)

关键验收：

- 1600 × 1000、1600 × 800、1280 × 800 下，左侧能滚到第三个区块、所有字段和表单底部错误。
- 添加多个标签、端口、环境变量后仍可滚到最后一项，不被卡片裁切。
- 滚轮只在表单内滚动；到边界后不会意外滚动外层页面或带动右侧。
- Deployment、Service、PVC 三个创建页均回归；Service / PVC 表单内容较短时不应出现无意义滚动条。

---

## 二、无法创建 Namespace

### 1. 现象与根因

当前 Namespaces 页面只有「刷新」，顶部 Namespace 选择器也只有已有命名空间。直接调用正规创建接口同样失败：

```http
POST /api/kube/<accountId>/<clusterId>/namespaces
Content-Type: application/json

{"apiVersion":"v1","kind":"Namespace","metadata":{"name":"audit-ui-ns"}}
```

返回 `405`：

```json
{"error":"此资源为集群级对象，不支持从此入口创建"}
```

前后端一共缺了三层，不只是少一个按钮：

1. **界面没有入口。** `web/views/lke-explorer.js` 里只有 Deployment、Service、PVC 的创建按钮和 `createMode` 分支；Namespaces 页头没有创建动作。
2. **BFF 路由一刀切拒绝集群级 POST。** `server/index.js:1170-1175` 中，无路径参数的 POST 在 `def.clusterScoped` 时直接返回 405；所以 Namespace 即使有合法请求体也到不了 `kubeSvc.create()`。
3. **服务层也拒绝 Namespace。** `server/kube.js:307` 对 `readonly` 以及 `pods`、`namespaces`、`nodes` 一律返回 405，`namespaces` 的描述符（`:158`）也没有任何创建能力标记。

界面把 Namespaces 放在 `READONLY_KINDS`（`web/views/lke-explorer.js:31`）里，不能编辑、改 YAML 或删除，这是有意保护。新增「创建」不应解除这些保护。

![现状：Namespaces 页面只有刷新，没有创建入口](00b-before-namespaces.png)

### 2. 修改方案

#### 界面

- 只有 `activeView === 'namespaces' && writable` 时，在页面标题右侧显示主按钮「＋ 创建 Namespace」，与「刷新」并列；只读或没有 LKE 写权限时不显示。
- 点击打开「创建 Namespace」弹窗。字段保持最小集：
  - **名称**：必填。实时校验 DNS-1123 label：1～63 个字符，只能是小写字母、数字和连字符，首尾必须是字母或数字；大写、空格、下划线、点、中文等直接给出可读错误，不自动改写。
  - **标签**（可选）：可增删 key/value；按 Kubernetes label 规则校验 key 和 value，key 为空的行给出错误或忽略前先提示。
  - 说明文字明确「创建后名称不可修改」「本版本只开放创建，不提供 Namespace 删除」。
  - 提交中禁用按钮并显示加载态；失败时在弹窗内显示原因，不关闭弹窗、不清空已填内容。
- 成功后关闭弹窗，toast 提示「Namespace 已创建」，立即刷新 Namespaces 列表、侧栏数量和顶部的 Namespace 选择器，并切换到刚创建的 Namespace，方便直接确认结果。至少必须刷新列表与选择器；不建议让用户手动刷新后才看到。
- `409 AlreadyExists` 转为「Namespace `payments-prod` 已存在」这类明确提示；`403 Forbidden` 原样说明当前账号 / Kubernetes 身份没有创建权限。
- 复用时优先沿用现有 Lumen 弹窗、输入、校验与 toast 风格；需求独立时新建 `web/views/lke-namespace-create.js`，在 `lke-explorer.js` 注册 `createMode === 'namespace'`。

![效果图：Namespaces 页头新增创建入口](02-namespace-create-entry.png)

![效果图：创建 Namespace 弹窗](03-namespace-create-dialog.png)

#### 接口与数据

沿用现有 BFF 入口，只在集群级 POST 分支为 Namespace 开放创建：

```http
POST /api/kube/:accountId/:clusterId/namespaces
{
  "apiVersion": "v1",
  "kind": "Namespace",
  "metadata": {
    "name": "payments-prod",
    "labels": { "env": "payments" }
  }
}
```

- 成功返回 `201`（沿用现有写入接口的 `{ resource }` 包装也可以），资源类型始终为 Namespace。
- 客户端不需要也不应传 `?namespace=`：Namespace 是集群级对象，始终请求 `/api/v1/namespaces`。

#### 服务端

- **拆开「创建」和「修改/删除」能力。** 给描述符增加独立创建能力（如 `creatable: true`）或为 Namespace 做专门分支；不要简单标成 `writable: true`，否则可能顺带打开通用更新、删除。BFF 只对白名单中的集群级创建放行，`nodes` 等其他集群级资源继续 405。
- 新增专用 `validateNamespace(body)`，只接受 Namespace 创建需要的字段：
  - 根对象必须是普通对象，`apiVersion: v1`、`kind: Namespace`。
  - `metadata.name` 必须通过 DNS-1123 label 校验（最多 63，小写字母、数字、连字符，首尾字母或数字）。
  - 只允许 `metadata.name`、`labels`、`annotations`；拒绝 `metadata.namespace`、`status`、未知顶层危险字段等，不用「先静默改掉再提交」掩盖输入问题。
  - labels / annotations 做类型和长度校验；不把任意对象转成字符串。
- 统一由服务端写入 `apiVersion` / `kind`，请求体只控制窄白名单字段；最终 POST 到集群的 `/api/v1/namespaces`。
- 仍受原有 LKE Token scope（需 `lke:read_write`）与 Kubernetes RBAC 约束。BFF 不绕过集群权限；上游 `401/403/409/422` 保留状态语义与可读消息。
- **附带收紧项：** 当前界面虽然把 Namespaces 视为只读（`READONLY_KINDS`），服务端 `replace()`（`server/kube.js:328-345`）只检查 `d.readonly`，而 `namespaces` 描述符没有设置 `readonly`。因此通用集群级 PUT 在服务端并未被专门拦住，只靠界面不发送。建议此次同时把 Namespace 更新（以及删除）明确拒绝，确保「仅创建」在服务端也成立。这是权限边界收紧，不是解除保护。
- 不提供 Namespace 改名、YAML 编辑或删除；避免误删导致整个命名空间资源被级联清理。

### 3. 验收重点

- 创建合法 Namespace：返回 201；列表、侧栏计数、顶部选择器均出现；刷新页面仍存在；在 Mock 中读回验证。
- 校验失败：空名称、大写/下划线/中文、超过 63、连字符开头结尾、非法 label；客户端与服务端都能拒绝，API 返回 400 和明确字段原因。
- 重复名称返回 409，弹窗内可读，不产生第二个对象；只读 scope / RBAC 拒绝返回 403，不伪装成功。
- 用同一接口尝试 PUT / DELETE Namespace，确认仍然 405；`nodes` 等集群级 POST 仍为 405。
- 只读账号在浏览器中看不到创建按钮；直接调用接口依然被服务端拒绝。

---

## 三、创建 Deployment 时上传 YAML 文件

### 1. 现状

- `web/views/lke-deployment-create.js` 只有可视化表单；右侧 `<pre>` 是从表单实时生成的只读 YAML，没有文件输入、拖拽区或导入状态。实测 `input[type=file]` 数量为 0，代码预览 `contentEditable=false`，操作按钮只有取消和「创建 Deployment」。
- 现有 `web/views/lke-yaml.js` 是为表单预览写的轻量手写解析器，只覆盖一个很小的 YAML 子集，**不能拿来解析用户上传的真实清单**。实测：
  - `command: ["/bin/sh", "-c"]` 被解析成字符串 `'["/bin/sh", "-c"]'`，不是数组；
  - `note: |` 多行块标量直接报「YAML 缩进或结构不正确（第 7 行附近）」；
  - 多文档 `---` 报「YAML 第 5 行缺少冒号分隔的键值」。
- 因此不能「把上传文件丢给现有 parser，再映射回表单」。真实 Deployment 常见的 `envFrom`、`readinessProbe`、`volumes`、`tolerations`、`strategy` 等，表单并不能完整表达。

### 2. 交互设计

在「创建 Deployment」页头增加分段模式切换：**表单创建 / 上传 YAML**，默认仍是现有表单，不改变老用户路径。

- 进入上传模式后保留右侧 YAML 区域，但改为**可编辑清单**；左侧由参数表单变为「导入文件 + 校验摘要」。布局仍使用左右两栏，长内容在各自区域内滚动。
- 表单模式与上传模式各自保留草稿；如果用户在一种模式已经输入或上传，切换前确认放弃当前草稿，避免误丢。不要将上传的高级字段压平回表单。
- 文件入口同时支持：
  - 拖拽文件到虚线区域；
  - 点击区域或「选择文件」打开系统文件选择器。
- 文件限制：一次一个 `.yaml` 或 `.yml` 文件，最大 256 KB，按 UTF-8 解码；空文件、读取失败、编码错误、格式不支持均直接显示错误且不修改当前内容。文件在浏览器内读取，不是先上传到服务器再解析。
- 读取成功后：
  - 显示文件名、大小、读取状态，可「重新选择」或移除；
  - 原始文本进入右侧编辑器作为起点，可继续修改；也可直接粘贴 YAML；
  - 左侧显示校验状态和对象摘要（kind / 目标 Namespace / 名称 / 副本数 / 容器数）；
  - 校验通过前主按钮禁用；按钮文案为「校验并创建」或「创建 Deployment」。
- 编辑后重新解析（可做短暂防抖）。语法或字段无效时，错误定位到行列或字段路径，主按钮禁用；保留编辑内容，让用户修正。
- 提交中防重复点击；服务端返回 409、403、422 等错误时保留编辑内容并内联显示，不清空、不自动重试。
- 成功后沿用现有创建回调刷新 Deployment 列表，并切换到目标 Namespace 展示新对象；toast 显示 `namespace/name`。

效果图中的上传状态：

![效果图：上传 YAML 模式，左侧文件与校验摘要，右侧可编辑清单](04-deployment-yaml-import.png)

### 3. 解析与校验

#### 使用完整、固定的 YAML 解析器

- 引入成熟完整的 YAML 解析器，并固定版本、随应用本地提供，例如 `yaml` 或 `js-yaml` 的浏览器构建；**禁止运行时 CDN**，不继续扩展手写 parser。
- 使用该库的默认安全 schema，不启用自定义类型或可执行对象；设置别名展开保护 / 文档数量上限。文件大小先限制在 256 KB，解析结果再检查对象规模。
- 解析库只负责把文本变成对象和给出语法错误；业务结构校验由我们自己的代码完成。最终是否可创建由服务端与 Kubernetes API 决定，不信任客户端解析结果。
- 如不希望浏览器携带解析库，也可增加一个受 Deployment 限制的服务端 YAML 解析校验端点；但两种方案都不能继续使用现有手写解析器。本文以「本地固定版本浏览器解析器 + 现有 JSON 创建接口」为推荐路径。

#### 文档级校验

当前 MVP 只导出一个 Deployment：

- 必须是合法 YAML，根节点必须是映射。
- 只允许**一个** Document；空文件、`List`、多文档（`---` 分隔多个对象）、Helm 模板 / Kustomize 占位文本等明确拒绝。错误说明「一次只能导入一个 Deployment 文档」或给出解析行列。
- `apiVersion` 必须为 `apps/v1`，`kind` 必须为 `Deployment`。
- `metadata.name` 必填且符合 Kubernetes DNS-1123 名称规则（最多 253）；展示名称与提交对象一致。
- 其他 kind（Namespace、Service、ConfigMap、Secret、CronJob 等）一律拒绝，不尝试自动识别并创建。后续若要做批量导入另立需求，不能在本入口偷偷扩权。
- 不把高级字段映射到表单；但基本语义仍要检查：`spec.selector.matchLabels` 非空并与 Pod template labels 匹配、副本数为 0～1000 的整数、至少一个容器且每个都有 name/image、容器端口范围合法。完整字段合法性交给 Kubernetes API。
- 清单中合法的 `envFrom`、`readinessProbe`、`volumes`、节点选择/容忍、更新策略等字段原样保留并提交；不因表单没有这些选项就拒绝或静默丢弃。

#### 目标 Namespace

这是上传模式最容易出错的地方，必须明确：

1. YAML 写了 `metadata.namespace`，且属于当前集群可见的 Namespace：以它为准，界面标记「来自 YAML」。
2. YAML 没写：使用当前选中的具体 Namespace；若当前选的是「全部命名空间」，要求先在顶部选定一个具体 Namespace，或在 YAML 中补 `metadata.namespace`。**绝不把 `_all` 当目标提交。**
3. YAML 写了但不在当前 Namespace 列表：阻断创建并提示「目标 Namespace 不存在，请先创建或修改 YAML」，不自动创建 Namespace，也不回退到当前选择。
4. YAML 中 Namespace 与用户之后修改顶部选择不一致时，以清单中的 `metadata.namespace` 为展示目标并明确提示两者差异，或要求一致后提交；最终请求的 `?namespace=` 必须与清单目标一致。

#### 服务端复核与现有接口

- 沿用 `POST /api/kube/:accountId/:clusterId/deployments?namespace=<目标 Namespace>`，提交**解析后的 Deployment JSON 对象**，不需要新增文件存储或上传接口。
- `server/kube.js` 的 `create()` 目前已把输入对象展开后提交，保留未知的高级字段；会强制 `apiVersion` / `kind` / `metadata.namespace`，清理 `status`、`uid`、`resourceVersion`、`managedFields`、`creationTimestamp` 等服务端管理字段，然后执行 `validateDeployment`。这与「保留高级配置」的目标一致，不需要把上传内容再映射回受限表单。
- 但要补上创建入口的一致性检查：请求体若自带 `apiVersion` / `kind` 与 Deployment 不符，或自带 `metadata.namespace` 与目标 Namespace 不符，应返回 400，而不是静默覆盖后创建到别处。现有表单提交的字段本来就一致，不会受影响。
- 对 Namespace 是否存在再做服务端校验；RBAC 403、重名 409、Kubernetes 字段错误保留上游语义与可读 `message`，不要统一吞成 500。
- 不新增 Secret、ConfigMap、Namespace 等其他资源的创建权限。上传 Deployment 清单里如果嵌套了不能写的引用，由 Kubernetes 校验与调度结果反馈，不会由面板代为创建。

### 4. 明确不在当前范围

- 多文档 / 多文件 / 批量创建；
- 导入 `List`、Helm Chart、Kustomize、模板变量渲染；
- 通过 YAML 创建或修改 Service、ConfigMap、Secret、Namespace 等其他资源；
- URL 导入、压缩包、上传到服务器保存草稿；
- 把上传清单双向同步回表单。

### 5. 验收重点

- 单元测试解析器与清单校验：块标量、anchors/aliases（在保护范围内）、flow 写法、`envFrom`、probe、多维数组、引号/特殊字符；空文件、坏缩进、多文档、`List`、错误 kind、缺 name、非法 name、超 256 KB、非 UTF-8 等有准确错误。
- Namespace 四种情况分别覆盖；`_all` 永远不能成为提交目标；YAML 与选择器不一致时不产生对象。
- 集成测试：创建带 `readinessProbe`、`envFrom`、`volumes` 的 Deployment，读回确认高级字段仍在；确认 apiVersion/kind/namespace 已核对；409 重名与 403 权限错误透传；不新增其他资源写权限。
- 浏览器：选择文件和拖拽都能导入；合法文件启用「校验并创建」；修改成非法 YAML 后立即禁用并显示行列；服务端失败保留编辑器内容；成功后列表出现新 Deployment；模式和表单草稿切换有确认。
- 布局：1600 × 1000、1600 × 800、1280 × 800 下左右栏不互相覆盖；长清单和错误摘要在各自容器内可滚动；底部操作按钮始终可触达。

---

## 四、建议实施顺序与涉及范围

1. **先修滚动（低风险、立刻改善当前使用）。** 修改 `web/lke-console.css` 的共享创建卡片布局，补浏览器回归和样式约束测试；同时检查 Deployment / Service / PVC。
2. **再做 Namespace 创建。** 新增弹窗组件、Explorer 入口、服务端仅创建白名单与校验、权限收紧；补 BFF / 集成 / 浏览器测试。不要解除 `READONLY_KINDS`。
3. **最后做 YAML 上传。** 需要引入并固定完整 YAML 解析器，是单独可评审的改动；先完成解析、校验、Namespace 规则和提交链路的测试，再做拖拽/编辑器细节。

预计涉及（实施时，不是本次）：

- 滚动：`web/lke-console.css`，必要时调整创建组件的滚动容器标记。
- Namespace：`web/views/lke-explorer.js`、新 `web/views/lke-namespace-create.js`、`server/index.js`、`server/kube.js`，以及相应测试。
- YAML 上传：新解析 / 导入校验模块（或固定的解析库）、`web/views/lke-deployment-create.js`、`web/lke-console.css`、`server/kube.js` 的一致性校验，以及解析单测、集成测试和浏览器回归。

以上效果图只验证设计方向。业务实现应以自动化测试、接口读回和上述浏览器验收为准。
