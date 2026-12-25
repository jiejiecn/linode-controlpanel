# LUMEN · 置放群组「创建 / 编辑」效果图

按当前 LUMEN（雾白玻璃、墨绿主操作、单一信号橙、工作台式创建页）制作的**审批用静态设计稿**。本目录保留审批时的效果图与交互提案，现已按本稿完成生产实现。

> **落地状态（已实现）**：服务端编排位于 [server/placementgroups.js](../../server/placementgroups.js)，路由位于 [server/index.js](../../server/index.js)；前端工作台、列表 / 详情入口与样式位于 [web/views/placementgroup-editor.js](../../web/views/placementgroup-editor.js)、[web/views/placementgroups.js](../../web/views/placementgroups.js)、[web/placementgroup.js](../../web/placementgroup.js) 与 [web/placementgroups.css](../../web/placementgroups.css)。实际界面截图见 [列表](../../docs/screenshots/19-placement-groups-list.png)、[创建](../../docs/screenshots/20-create-placement-group.png)、[编辑](../../docs/screenshots/21-edit-placement-group.png)；回归说明与验证记录见根目录 [README](../../README.md)。

![置放群组创建与编辑 · 总览板](00-overview-board.png)

## 交付图片

| 编号 | 文件 | 尺寸 | 内容 |
|---|---|---|---|
| 00 | [总览板](00-overview-board.png) | 2800 × 1140 | 四张界面缩略图 + 设计原则与边界 |
| 01 | [列表入口](01-list-entry.png) | 1600 × 1000 | 列表新增「创建置放群组」，行尾新增编辑铅笔 |
| 02 | [创建置放群组](02-create-placement-group.png) | 1600 × 1000 | 基本信息、策略选择、可选初始成员、右侧创建摘要 |
| 03 | [编辑置放群组](03-edit-placement-group.png) | 1600 × 1000 | 改名、成员增删、锁定字段、右侧变更摘要 |
| 04 | [详情入口](04-detail-entry.png) | 1600 × 1000 | 详情页右上角新增「编辑置放群组」，并更新只读说明 |

每张图都有同名 `.html` 静态原稿，直接用 Chrome / Edge 离线打开即可查看。

## 建议方案

### 入口

- **列表顶部**：「创建置放群组」放在标题下方、KPI 上方的右侧。位置、尺寸、深绿胶囊按钮和橙色加号都沿用当前 [NodeBalancer 列表](../../web/views/nodebalancers.js) 的「创建负载均衡」。
- **列表行尾**：保留原本的详情箭头，在它左边增加一个铅笔按钮；整行仍然可点击进入详情。
- **详情页**：在标题卡片右侧增加「编辑置放群组」主按钮，同时把原来的只读提示改为「在『编辑置放群组』中可修改名称并调整成员，账号、地域、类型与策略创建后不可更改」。

### 创建置放群组（02）

- 沿用「创建负载均衡」的全页工作台：左侧编号分节（01 基本信息 / 02 初始成员），右侧 434px「本次创建」摘要与底部主按钮。
- **01 基本信息**：置放群组名称、归属账号、地域、类型。类型只展示当前唯一可用的 **反亲和 `anti_affinity:local`**，不画一个实际选不了的「亲和」选项。
- **成员加入策略**：两张选择卡直接讲清后果：
  - 严格 `strict`：不合规就拒绝加入，每组上限 5 台；适合高可用。
  - 宽松 `flexible`：允许暂时不合规，由 Linode 迁移恢复；每组上限 250 台，迁移时可能短暂重启。
  - 默认建议选严格；策略创建后不可更改（字段旁、卡片说明、底部提示三处说明）。
- **02 初始成员（可选）**：候选主机按「同账号、同地域、尚未加入任何置放群组」过滤；已属于别的群组的主机置灰并标出原群组。搜索、状态筛选和已选数量都放在这一节内。
- **右侧摘要**：群组身份、账号权限与字段校验、归属地域与初始成员、反亲和分布示意、三项校验、四步自动化（创建群组 → 加入成员 → Linode 校验分布 → 就绪），底部是「创建并加入 2 台主机」主按钮。
- 示意中的 `HOST 01 / HOST 02` 仅解释反亲和目标，**不代表真实宿主机分配**；最终由 Linode 在加入成员时校验。

### 编辑置放群组（03）

- 复用同一套工作台，只把可以改的部分做成可编辑：
  - **名称**：可修改，带「已修改」标记并显示原名称。
  - **成员**：当前成员可点「移出」；可加入候选可勾选；移出项可以撤销，保存前会标上「保存后移出」。
  - **账号 / 地域 / 类型 / 策略**：带锁图标的只读面板，并在「可调整范围」提示中说明「如需更换，请新建置放群组并迁移成员」。
- 右侧「本次变更」把名称、移出、加入三件事列成 diff；下方是保存后的成员分布预览、校验项和主操作「保存变更 / 取消」。
- 左侧策略提示明确告知：严格策略下若新增成员无法保持反亲和，本次加入会被拒绝；名称修改与移出不受影响。右侧还提示页面会按 API 实际响应逐项反馈，不把部分成功画成全部成功。

## 按 Linode API 真实能力收紧

这不是「所有字段都能改」的通用表单；编辑范围由官方 API 决定：

| 字段 / 动作 | 创建 | 编辑 | 依据 |
|---|---|---|---|
| 名称 `label` | 必填 | **可改** | 创建后可 `PUT` 名称；1 个字符以上，首尾为字母或数字，中间可含字母、数字、`-`、`_`、`.` |
| 归属账号 | 选择上下文 | 锁定 | 置放群组属于账号资源，没有跨账号迁移接口；换账号请新建并迁移 |
| 地域 `region` | 必填 | 锁定 | 创建时选择；`PUT` 只能改 `label` |
| 类型 `placement_group_type` | 当前仅 `anti_affinity:local` | 锁定 | 官方文档：目前只有反亲和类型可用；已有 `affinity:local` 数据仍可只读展示 |
| 策略 `placement_group_policy` | 必填，`strict` / `flexible` | 锁定 | 官方说明：创建后不能更改 enforcement setting |
| 成员 | 可选；随后 `assign` | **可增删** | `assign` / `unassign` 是独立接口；一台 Linode 只能属于一个置放群组 |
| 权限 | `linodes:read_write` | `linodes:read_write` | 无独立 placement scope；只读账号的创建 / 编辑入口应禁用并说明原因 |

补充：

- 严格策略每组最多 5 台、宽松最多 250 台来自官方文档；**实现时应再读取区域 `placement_group_limits` 的当前配额，不要把 5 / 250 写死**。效果图为演示值。
- 创建带初始成员时，实际上是「创建群组 + `assign`」两次调用。若 `assign` 被严格策略拒绝，群组仍会存在；页面应展示“群组已创建，成员未全部加入”的真实结果，可稍后编辑成员。
- 保存编辑时建议顺序：更新名称（有变化才调用）→ `unassign` 待移出成员 → `assign` 待加入成员。这样可以先腾出配额；每一步分别捕获错误并返回实际结果。
- 账号、地域、类型的只读、以及“亲和暂不可选”，都是按当前官方文档收紧的结果；如果之后 Linode 开放更多类型 / 字段，再同步开放。

参考：
[创建置放群组](https://techdocs.akamai.com/linode-api/reference/post-placement-group)、
[更新置放群组](https://techdocs.akamai.com/linode-api/reference/put-placement-group)、
[加入成员](https://techdocs.akamai.com/linode-api/reference/post-group-add-linode)、
[移出成员](https://techdocs.akamai.com/linode-api/reference/post-group-unassign)、
[Work with placement groups](https://techdocs.akamai.com/cloud-computing/docs/work-with-placement-groups)。

## 落地时补齐的实现边界（已覆盖）

- **只读权限**：列表里的创建按钮在没有任何可写账号时禁用并显示原因；详情 / 行尾编辑按钮在所属账号 Token 只有只读权限时同样禁用。账号下拉中只读账号也应明确标注，不能等提交才报错。
- **切换账号 / 地域**：清空已经选择的地区与成员，只保留仍满足“同账号、同地域、未入组”的主机；被清掉的已选成员在界面上重选。
- **提交中与重复点击**：主按钮进入 loading，防重复提交；关闭 / 返回时如果有未保存改动，应二次确认。
- **失败反馈**：按实际操作展示结果（成功 / 被策略拒绝 / 权限不足 / 配额不足）；部分失败后刷新列表和群组详情，保留失败原因，不能把界面留在旧的“合规”“2 台成员”状态。
- **空状态**：没有候选主机时给出「该地域没有可加入的未入组主机」并保留创建空群组的路径；账号没有可写权限时整页只读说明。
- **测试**：服务端覆盖名称规则、候选过滤、配额、策略校验、部分失败及从 mock API 返回的最终状态；浏览器回归覆盖 01–04 的入口与 02 / 03 的保存路径。

## 演示数据口径

- 列表（01）和详情（04）的底图来自当前 LUMEN 真实页面的演示账号状态：3 个演示账号、4 个置放群组、成员与合规状态均来自 Mock API。
- 创建（02）与编辑（03）是为说明交互而填写的**示例**：`checkout-ha-prod`、`web-prod-anti-affinity`、`web-prod-03…06` 等不是当前数据库中的真实记录；人数、IP、规格仅用于呈现。
- 时间、账号邮箱、按钮数量沿用截图时的演示环境；不包含真实 Token，页面内也没有任何对外请求或脚本。

## 设计确认结果（已按推荐方案落地）

1. **编辑范围**：✅ 已实现「名称 + 成员增删」；账号、地域、类型、策略只读带锁。
2. **初始成员**：✅ 创建页可选初始成员并一次提交；若加入被严格策略拒绝，群组仍存在并如实提示，可稍后编辑补齐。
3. **入口**：✅ 列表顶部创建、行尾编辑铅笔、详情页编辑按钮三者都已实现；只读 Token 时入口禁用。

> 实现相对静态稿的差别仅在数据与布局适配：候选列表较长时内部滚动；截图使用真实 Mock 账号数据（包含 LKE 节点等候选主机）。实际交互、字段、策略提示与部分失败反馈均按 02 / 03 落地。

## 文件与重建

```text
00-overview-board.html / .png      总览板
01-list-entry.html / .png          列表入口 + 行尾编辑
02-create-placement-group.html / .png
03-edit-placement-group.html / .png
04-detail-entry.html / .png        详情入口
placement-groups.css               本目录补充样式
build.py                           生成 HTML（静态数据，无脚本）
render.py                          Chrome 无头渲染 PNG（1600 × 1000 / 总览 2800 × 1140）
assets/                            来自 web/ 的 LUMEN 样式、字体，以及本目录使用的列表 / 详情页面 DOM 快照
```

重新生成（需要已安装 Chrome 或 Edge；Python 需有 Pillow，`build.py` 还需 lxml）：

```powershell
cd C:\Project\Linode\linode-lumen\mockups\placement-groups
python build.py
python render.py
```

`assets/list-capture.dom.html` 与 `assets/detail-capture.dom.html` 是设计时从演示账号页面保存的静态 DOM 快照，只用于生成 01 / 04 的原稿；最终 `.html` 已去掉所有脚本和运行时依赖。所有页面均为设计评审用的静态稿，不参与生产运行。
