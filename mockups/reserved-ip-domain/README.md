# LUMEN · Reserved IP × Domain 设计稿与交互说明

> **状态：已按本设计落地 · 2026-12-26**  
> 设计基线（13 屏效果图 + 总览板 + 静态 HTML）保留在本目录，供离线复核；实际实现位于 [server/reserved-ips.js](../../server/reserved-ips.js)、[server/domains.js](../../server/domains.js)、[web/views/reserved-ips.js](../../web/views/reserved-ips.js)、[web/views/domains.js](../../web/views/domains.js)、[web/domain-workbench.js](../../web/domain-workbench.js)、[web/reserved-ips.css](../../web/reserved-ips.css) 与 [web/domains.css](../../web/domains.css)。页面结构、交互、配色与 API 边界按本稿落地；**字体与控件密度改用全站 [web/typography.css](../../web/typography.css) 的 `--fs-*` / `--lh-*` token（12 / 13 / 14px 体系）**，未沿用效果图中的 8–11px 静态字号。实机截图见 [docs/screenshots](../../docs/screenshots/) 的 46–59，测试与真实 API 兼容性记录见 [reserved-ip-domain-ui-results.json](../../docs/verification/reserved-ip-domain-ui-results.json)。
>
> 本目录本身只包含 UI / UX 设计方案、静态 HTML 与效果图。截图中的数据均为示例：账号 `prod-admin@example.com`、域名 `lumen.example` / `gateway.example`、RFC 5737 地址段（`192.0.2.0/24`、`198.51.100.0/24`、`203.0.113.0/24`）等；实现期间的临时真实 API 验证资源已清理，未在本目录记录任何 Token 或真实资源标识。

![Reserved IP × Domain · 设计总览](00-overview-board.png)

**交付物**

- 设计总览板：[`00-overview-board.png`](00-overview-board.png)（3000 × 2040）
- 13 张 1600 × 1000 效果图 + 同名静态 HTML（见下表）
- 共享设计规范：[`nx.css`](nx.css)；静态生成脚本：[`build.py`](build.py)、[`build_common.py`](build_common.py)、[`build_reserved.py`](build_reserved.py)、[`build_domains.py`](build_domains.py)、[`build_board.py`](build_board.py)；渲染脚本：[`render.py`](render.py)
- 截图底稿沿用 LUMEN 当前字体与样式资产（`assets/` 复制自 `mockups/firewalls/assets`），无外部 CDN、无脚本、无网络请求；直接用 Chrome / Edge 打开 HTML 即可复核。

## 1. 屏幕索引

| 编号 | 效果图 | 模块 / 屏幕 | 主要交互 |
|---|---|---|---|
| 01 | [`01-reserved-ip-list.png`](01-reserved-ip-list.png) | Reserved IP 列表 | 3 账号聚合、已绑定 / 待分配筛选、只读账号态、转换现有 IP / 保留新地址入口 |
| 02 | [`02-reserve-ip.png`](02-reserve-ip.png) | 保留公网 IPv4（模态） | 新地址 ⇄ 转换现有公网 IPv4；账号、地域、标签；按小时计费与不可变区域 |
| 03 | [`03-reserved-ip-detail.png`](03-reserved-ip-detail.png) | Reserved IP 详情 | 绑定拓扑、改绑入口、RDNS 独立保存、标签整组替换、生命周期、释放 |
| 04 | [`04-assign-reserved-ip.png`](04-assign-reserved-ip.png) | 分配 / 改绑到 Linode | 仅同区域 Linode、变更前后摘要、NodeBalancer / NAT Gateway 边界 |
| 05 | [`05-release-reserved-ip.png`](05-release-reserved-ip.png) | 释放确认（模态） | 释放语义（转为临时 IP / 回池）、不可逆提示、输入地址守卫 |
| 06 | [`06-domains-list.png`](06-domains-list.png) | 域名列表 | 账号聚合、NS 委托提示、主域 / 从域、业务记录数、只读账号态 |
| 07 | [`07-create-domain.png`](07-create-domain.png) | 新增域名（主域） | 主域 / 从域 / AXFR 导入三入口、SOA 邮箱、合法档位、默认值、上线前检查 |
| 08 | [`08-domain-detail-records.png`](08-domain-detail-records.png) | 域名详情 · 解析记录 | 类型筛选、9 种记录、业务记录分页、系统 NS 单列、域名信息与删除入口 |
| 09 | [`09-record-editor.png`](09-record-editor.png) | 添加解析记录（模态） | 9 种类型选择、条件字段、FQDN 预览、Reserved IP 快捷填入 |
| 10 | [`10-edit-domain.png`](10-edit-domain.png) | 域名设置（详情 tab） | 锁定域名与类型、状态开关、TTL / SOA 计时、AXFR、未保存 diff |
| 11 | [`11-import-domain.png`](11-import-domain.png) | 从 AXFR 导入 | 远端 nameserver、4 个 Linode AXFR 来源 IP、失败保留、手动替代路径 |
| 12 | [`12-zone-file.png`](12-zone-file.png) | 区域文件（详情 tab） | 只读渲染快照、复制 / 下载、渲染延迟与安全提示 |
| 13 | [`13-delete-domain.png`](13-delete-domain.png) | 删除域名确认（模态） | 级联删除记录、注册商所有权说明、输入域名守卫 |

> 设计聚焦 1600 × 1000 桌面端；低于约 1280px 时表格横向滚动、弹窗收缩为单列（见 §9 响应式说明）。

## 2. 设计原则

1. **地址是资产，不是资源附属品。** Reserved IP 归账号所有，删除 Linode 不会释放；未绑定也计费。界面把「保留 → 分配 / 改绑 → 资源变化 → 释放」拆成独立动作；释放与改绑分开确认。
2. **DNS 状态 ≠ 公网生效。** `status=active` 只表示 Linode DNS Manager 正在渲染；域名还必须在注册商完成 NS 委托。区域文件是“上一次渲染快照”，不是实时配置。
3. **把 API 语义写成界面事实。** 例如：Reserved IP 没有名称字段，只用标签；区域创建后不可变；NodeBalancer / NAT Gateway 不可在本页改绑；RDNS 只在 Linode 绑定时可编辑；记录的 `type` 创建后不可改；释放 / 删除不可逆。界面直接在对应位置解释，而不是等报错。
4. **权限先判，错误就近。** 账号卡片明确显示可写 / 只读；没有 `ips:read_write` 或 `domains:read_write` 时写入口禁用并说明。域名写操作还有 IAM 角色要求，无法从 token scope 提前得知，403 就地展示、保留表单、不伪装成功。
5. **沿用 LUMEN 的语言。** 顶部「网络」二级菜单新增 **Reserved IP**、**域名**；雾玻璃卡片、墨绿主按钮、等宽地址、类型 pill、未保存 diff、危险确认与搜索统一复用现有控件。列表/记录的搜索复用顶部搜索（不再重复放第二个搜索框），页内只保留类型、状态、账号等筛选。

## 3. 信息架构

```
网络 ▾
├─ 负载均衡      （既有）
├─ VPC           （既有）
├─ 防火墙        （既有）
├─ Reserved IP   （新增）
└─ 域名          （新增）
```

- **Reserved IP**：列表 → 保留新地址 / 转换现有 IP → 详情 → 分配 / 改绑 → 释放。
- **域名**：列表 → 新增主域 / 创建从域 / 从 AXFR 导入 → 详情（解析记录 / 域名设置 / 区域文件）→ 添加 / 编辑 / 删除记录、克隆、删除域名。
- 两个模块只通过 **A 记录的 IPv4 目标**产生自然引用（记录编辑器可“从 Reserved IP 填入”），**不建立隐式绑定**：Reserved IP 改绑不会改 DNS，DNS 记录也不会限制 Reserved IP 分配。跨模块引导只做填入与提示。
- 账号维度：两个模块均为多账号聚合，按账号分组；只读账号保留查看，写按钮禁用并带原因。

## 4. Reserved IP 模块

### 4.1 API 依据（2026-12-26 核对，文档版本 4.229.1）

| 操作 | Linode API | Scope / 角色 | 关键语义 |
|---|---|---|---|
| 列表 | `GET /networking/reserved/ips` | `ips:read_only` | 返回 envelope（`data/page/pages/results`）；当前端点文档未定义 `page/page_size` 查询参数，不要传分页参数 |
| 详情 | `GET /networking/reserved/ips/{address}` | `ips:read_only` | 单个地址 |
| 价格 | `GET /networking/reserved/ips/types` | `ips:read_only` | 示例返回 `hourly: 0.0068`、`monthly: null`、`region_prices: []`、`transfer: 0` |
| 保留新地址 | `POST /networking/reserved/ips`，body `{ region, tags? }` | `ips:read_write` | `region` 必填；**没有 label / name 字段**；创建后立即计费；响应返回具体 `address` |
| 更新标签 | `PUT /networking/reserved/ips/{address}`，body `{ tags: [...] }` | `ips:read_write` | **整组替换**，必须回传要保留的旧标签 |
| 释放 | `DELETE /networking/reserved/ips/{address}` | `ips:read_write` | 返回 `{}`；已绑定资源时转为 **ephemeral**，未绑定时立即回池；不可撤销 |
| 分配到 Linode / 改绑 | `POST /networking/ips/assign`，body `{ region, assignments: [{ address, linode_id }] }` | `ips:read_write` + `linodes:read_write` | 同区域；地址可来自未分配池，或从另一 Linode 移走；旧 Linode 会失去该地址；返回 `{}` |
| 编辑 RDNS | `PUT /networking/ips/{address}`，body `{ rdns }` | `ips:read_write` | 只有绑定到 Linode 时可设置；`rdns: null` 恢复默认 `ip.linodeusercontent.com`；NAT Gateway 不可设 |
| 转换现有公网 IP | `PUT /networking/ips/{address}`，body `{ reserved: true }` | `ips:read_write` | 把已分配的 ephemeral IPv4 转为 Reserved IP；地址与绑定关系不变；计费开始 |
| 选择可转换 IP | `GET /networking/ips` | `ips:read_only` | 过滤 `type=ipv4`、`public=true`、`reserved=false` |

**响应字段与界面映射**

| 字段 | 用法 |
|---|---|
| `address` | 列表主键、详情标题、复制、确认输入 |
| `region` | 区域、同区域约束、改绑过滤 |
| `assigned_entity {type,id,label,url}` | 绑定对象 chip / 拓扑；`type` 为 `linode`、`nodebalancer`、`natgateway` |
| `linode_id` / `interface_id` | 改绑目标校验与回读；首版仅在详情属性显示 `linode_id`，`interface_id` 可选展示 |
| `gateway` / `subnet_mask` / `prefix` | 列表“网关 / 掩码”与详情地址属性 |
| `rdns` | RDNS 卡片；空串显示 `—` / 未设置 |
| `tags` | 标签编辑（整组替换）与搜索 |
| `reserved` / `public` / `type` | 只读标识；本模块只处理 public IPv4 |
| `vpc_nat_1_1` | 只读扩展字段；首版不在主视觉展示，可在详情“更多属性”扩展 |

**重要边界**

- 保留地址**不随资源删除而释放**；删除 Linode 后它会回到未绑定并继续计费。
- **释放（unreserve）**：未绑定时立即回池；已绑定 Linode / NodeBalancer / NAT Gateway 时，地址转为临时 IP，不会从资源上移除；但删除资源时会被回收。NAT Gateway 的官方指南还要求先在 NAT Gateway 侧解除地址，再释放保留 —— UI 遇到 `assigned_entity.type === "natgateway"` 时应展示这一额外步骤，API 报错则原样透传（不在首版效果图展开）。
- **没有通用“解绑但继续保留”的 API**：`assign` 是移动/分配；`DELETE reserved/ips/{address}` 是取消保留。首版不提供“解绑”按钮；需要换主机时用“改绑”，需要取消保留时用“释放”，并在文案中写清差异。
- **绑定对象的边界**：NodeBalancer 的 Reserved IP 只能在创建 NodeBalancer 时选择（更新接口的 `ipv4` 只读）；NAT Gateway 可在其自身流程中附加 / 移除地址（`POST /networking/natgateways/{natgatewayId}/addresses`、`DELETE /networking/natgateways/{natgatewayId}/addresses/{natgatewayAddress}`）。这两类都不在本页改绑。把未绑定的 Reserved IP 分配给已有 Linode 是官方 API / CLI 能力，本设计将其产品化。
- **RDNS 不走 reserved 标签接口**，而是走 `PUT /networking/ips/{address}`；修改标签或释放不会改动 RDNS。
- 价格：API 的 `monthly` 为 `null`，UI 只能显示按 **730h** 的估算（`$0.0068 × 730 = $4.964 ≈ $4.96/个/月`）；每个账号按地址数估算，并明确写“估算，以账单为准”。若 `region_prices` 有值，应优先用区域价格。

### 4.2 01 · Reserved IP 列表

**信息层级**

- 顶部：面包屑 `LINODE / 网络 / Reserved IP`；标题；副标题强调“独立公网 IPv4、与生命周期解耦、未绑定也计费”；右侧同步时间、刷新、`转换现有 IP`、主按钮 `+ 保留 IPv4 地址`。
- 四张统计卡：`Reserved IP 7`、`已绑定 4`（2 Linode + 2 NodeBalancer）、`待分配 3`（含 1 个来自只读账号）、`预计月费 ≈ $34.75`（7 × $0.0068/h × 730h）。
- 工具条：`全部 7 / 已绑定 4 / 待分配 3`、`每 30 秒自动刷新`（沿用 LUMEN 列表，默认关闭）、`全部地域`筛选；搜索复用顶部搜索框（`搜索 IP、标签、Linode`）。
- 账号分组：头像、账号名、邮箱、`可写` / `只读`、地址数、已绑定数、预计月费；只读账号整组标“写操作已禁用”。
- 行：`RESERVED IP / 标签`、区域、绑定对象、网关 / 掩码、RDNS、操作。地址与标签两行显示；绑定对象用 Linode / NodeBalancer 图标 + 名称 + `类型 · #ID`；未绑定使用虚线/浅色 `未绑定`。
- 行尾动作：未绑定且可写 → `分配`（深色）；绑定 Linode 且可写 → `改绑`；绑定 NodeBalancer → 仅详情箭头；只读 → 锁定标记 + 箭头。整行点击进入详情。
- 底部注脚说明 7 个地址、3 个账号与估算口径（最终以 Linode 账单为准）。

**交互与状态**

- 加载：账号分组骨架屏；某一账号失败时只在该组显示错误条与“重试”，其他账号正常展示（现有聚合列表模式）。
- 空状态：无任何地址 → 大号空态 + `保留 IPv4 地址` / `转换现有 IP` 两个入口；账号只读且无地址 → 说明权限原因。
- 刷新：保留当前筛选与滚动位置；`每 30 秒自动刷新` 默认关闭，遵循现有 LUMEN 列表约定。
- 筛选：类型 tab 与地域、顶部搜索共同作用；无结果时显示“清除筛选”。
- 复制：地址复制成功显示轻 toast；不对地址做整行可编辑。
- 从顶部 `转换现有 IP` 打开 02 的“转换”tab；主按钮打开 02 的“保留新地址”tab。

### 4.3 02 · 保留一个公网 IPv4（含转换现有 IP）

**入口**：列表主按钮 `保留 IPv4 地址` 或 `转换现有 IP`；也可从无绑定地址的 `分配` 进入详情后引导保留（不重复）。模态宽 900px，背景为列表（模糊压暗）。

**保留新地址（默认 tab）**

1. **归属账号**：3 张单选卡；只读账号置灰并解释“没有 `ips:read_write`，不能发起保留；仍可查看该账号地址”。账号与地址绑定，不可转移。
2. **保留区域**：卡片式区域选择（效果图用 6 个常用区域；实现复用现有 `region-picker` 的大区分组 + 国家信息）。选择 `Singapore 2 / sg-sin-2`；提示“创建后不可更改，只能绑定同区域资源”。
3. **标签**：chip 输入 + 已有标签建议；明确“Reserved IP 没有名称 / 描述字段，用标签整理”；非必填。
4. 右侧摘要：`203.0.113.x`（成功响应返回具体地址）、归属账号、区域、初始绑定=未绑定、计费；价格块 `≈ $4.96/个/月` 与公式；提示区域不可变、删除资源不会释放、未绑定也计费；CTA `保留 IPv4 地址`。
5. 提交：`POST /networking/reserved/ips`。提交中禁用所有输入与按钮，主按钮 loading；成功关闭模态并进入新地址详情，同时刷新列表与统计（toast：已保留 `address`）。
6. 失败：模态不关闭、保留输入，错误显示在摘要上方/字段旁；对 400 / 403 / 429 / 网络错误给官方 reason 或可读解释。**超时不确定是否成功时，先关闭并刷新列表/重试前按 `region + tags` 回读**，不要盲目重复 POST（会产生第二个地址和费用）。
7. 空 / 禁用：所有账号只读时入口禁用；所选区域无可用价格或区域列表失败时给出重试。

**转换现有公网 IPv4（tab 2，效果图仅展示 tab 入口）**

- 入口：列表 `转换现有 IP`；模态切到第二 tab。
- 账号 → 读取 `GET /networking/ips`，过滤 `type=ipv4 && public=true && reserved=false`；展示地址、区域、当前绑定（Linode / NodeBalancer / NAT Gateway）、当前 RDNS。注意该响应没有 `tags`；`tags` 只属于 Reserved IP 对象。空状态：“没有可转换的公网 IPv4”。
- 选择一张卡；地址保持不变，区域与绑定关系不可选；**没有标签字段**（转换接口只接受 `reserved/rdns`；标签转换成功后在详情添加），也无需重新选择区域。
- 摘要：当前 ephemeral → 转换后 Reserved；绑定不变；开始按 `$0.0068/h` 计费；RDNS 保持。CTA `转换为 Reserved IP`。
- 提交：`PUT /networking/ips/{address}` `{ reserved: true }`；成功 → 进入新 Reserved IP 详情；失败保留选择并显示原因。超时先回读预留列表/该 IP 的 `reserved` 状态再决定是否重试。
- 说明：只支持公网 IPv4；私有 IP 不出现在可选列表。已保留地址不出现。

### 4.4 03 · Reserved IP 详情

- 标题：大号等宽 `203.0.113.40`、复制、`已绑定 · Linode`、`公网 IPv4`；副信息：账号、区域、说明“保留地址独立于资源生命周期”。右上：刷新、`释放`（危险软按钮）、`改绑到 Linode`（主按钮）。
- **当前绑定**卡：`203.0.113.40 → web-prod-01` 拓扑（Linode 图标、`#48219371 · sg-sin-2`）；`查看主机`、`改绑`；注脚强调改绑立即生效、旧主机失去地址、同区域约束与先对齐 DNS / 防火墙 / 健康检查。
- **反向 DNS（RDNS）**卡：输入 `web.example.org`、`保存 RDNS`；说明独立保存、清空恢复默认 `ip.linodeusercontent.com`、未绑定 / NodeBalancer / NAT Gateway 不可编辑。保存调用 `PUT /networking/ips/{address}`；成功后就地更新；失败保留输入并显示原因。未绑定或不可编辑时显示只读态与解释，不显示可用的保存按钮。
- **标签**卡：chip ×、添加、`保存标签`；整组替换 `PUT /networking/reserved/ips/{address}`；成功/失败就地反馈；不改变绑定/RDNS/区域。
- **生命周期**卡（4 步）：保留地址 → 分配 / 改绑（当前）→ 资源变化（删除 Linode 回到未绑定并继续保留）→ 释放（停止计费；已绑定转临时 IP，未绑定立即回池）。并说明 NodeBalancer 在创建时绑定、NAT Gateway 在其自身流程管理，本页只改绑 Linode。
- 右栏：**地址属性**（区域、网关、`/24`、类型、账号、当前绑定、保留状态）；**计费**（`$0.0068/h`、估算月费、绑定与否均计费、释放即停）；**释放地址**（说明已绑定资源释放后转临时 IP、删除主机时会被回收；按钮打开 05）。
- 加载：骨架；404（已释放/地址不存在）→ 空态“该地址已不在 Reserved IP 列表”，回列表并刷新；403 → 说明权限；部分字段缺失按只读空白显示。
- 账号只读：`改绑`、`释放`、标签保存、RDNS 保存禁用；显示原因；释放按钮不显示为可用。

### 4.5 04 · 分配 / 改绑到 Linode

**触发**：未绑定可写行的 `分配`、详情 `改绑到 Linode`、详情拓扑的 `改绑`。

- 顶部 strip：`203.0.113.42`、标签、`Reserved IPv4 · Singapore 2 · 生产账号`、`当前未绑定`。
- 左侧：搜索同区域 Linode（名称或 ID）；`sg-sin-2 · 3 台可分配`；单选卡显示 Linode 名、`#ID · 规格 · 运行状态`、当前公网 IPv4；只列当前账号、同区域、可访问的 Linode。空态：无可用 Linode → “在 sg-sin-2 创建一台 Linode”链接；搜索无结果 → 清除搜索。
- 右侧：`分配后` 变更摘要（地址、当前绑定 → 新绑定、Linode 公网 IPv4 +1、区域不变、保留状态保持）；绿色校验“同区域通过；仍保留在账号下”；提示“分配后即可设置 RDNS；改绑时旧 Linode 立即失去地址”。
- 边界说明：**NodeBalancer 只在创建时选择 Reserved IP；NAT Gateway 在其自身地址流程中附加 / 移除地址**；本分配操作只接受 Linode。
- 提交：`POST /networking/ips/assign` `{ region, assignments: [{ address, linode_id }] }`；加载时禁用选择与按钮；成功关闭并回到详情（或列表），刷新绑定对象/资源，toast；失败保留选择并显示官方 reason（如地址已不是未绑定、Linode 跨区域、权限不足、requirement 不满足）。
- 参数校验：目标 Linode 必须与地址同区域。约束是**所有涉及的 Linode 最终都至少有 1 个公网 IPv4**：目标 Linode 可以当前为 0 个并借此获得首个公网地址；改绑时若旧 Linode 因此失去最后一个公网地址，API 会拒绝并返回原因，就地解释。
- **改绑**与 **分配** 共用同一模态，只改标题、CTA（分配地址 / 改绑并切换）与警告强度；改绑时在顶部加橙色提示：“当前绑定 web-prod-01；提交后它将立即失去该地址”。
- 没有“解绑”按钮；不要在 UI 中暗示可以仅解除绑定而继续保留。

### 4.6 05 · 释放确认

- 小模态，红色危险图标；标题 `释放 203.0.113.40？`；危险条标明地址与当前绑定。
- 正文先给**准确定义**：已绑定时保留取消 → IP 转为临时 IP（仍在资源上），删除该资源时会被回收；未绑定时立即回池。`立即停止计费`，`不可撤销`。
- 三条后果：停止计费且不再由账号保留；当前 Linode 上的地址转为临时 IP（不是立即失去连接）；不会删除 Linode / 其他 Reserved IP / DNS 记录。
- 绿色替代路径：只想换主机 → `改绑到 Linode`。
- **输入守卫**：必须完整输入 `203.0.113.40`；未匹配时主按钮禁用；匹配后才启用 `释放 Reserved IP`（危险实心）。支持粘贴，不做部分匹配。
- 提交：`DELETE /networking/reserved/ips/{address}`；成功 → 从列表移除；若绑定 Linode，toast 提示“已转为临时 IP，仍附加在 web-prod-01”；若未绑定，toast“已释放回公共池”。失败保留弹窗；404 视为已释放 → 刷新列表；409/403 透传原因。
- **按绑定类型的文案变体**：`assigned_entity.type === nodebalancer` → 明确“仍附加在 NodeBalancer 并转为临时 IP”；`natgateway` → 先提示官方要求先在 NAT Gateway 解除地址，再允许释放（API 拒绝时显示原因）；未绑定 → “立即回池、无法找回”，替代方案改为“保留新地址 / 取消”。效果图展示 Linode 变体。
- 释放按钮不是默认焦点；默认焦点在取消；Esc / 点遮罩关闭（未提交时）；提交中禁用关闭。

### 4.7 权限、只读与异常

| 能力 | 所需 | 只读 / 缺失时的 UI |
|---|---|---|
| 列表 / 详情 / 价格 / 可转换 IP | `ips:read_only`（或 `ips:read_write`） | 缺失时该账号显示“Token 没有 IP 权限”，不影响其他账号 |
| 保留、标签、RDNS、释放、转换 | `ips:read_write` | 只读账号：入口禁用 / 标签与 RDNS 只读 / 释放按钮禁用，并说明原因 |
| 分配 / 改绑 | `ips:read_write` + `linodes:read_write` | 若缺 `linodes:read_write`：保留“改绑 / 分配”按钮禁用，tooltip 说明“该账号缺少 Linodes 写权限”；保留、标签、释放仍可用（各自判断，不因一个能力失败全部禁用） |

- 账号级权限矩阵来自现有 token `scopes`；后端返回的 403 / 400 / 404 / 422 / 429 保留官方 reason（优先 `errors[].reason`），映射为中文说明 + 原始信息（可折叠）；不要只显示“操作失败”。
- 并发：同账号在其他窗口释放/改绑后，提交报错 → 刷新该地址与列表，显示“状态已变化，请重新确认”。
- 双重提交：按钮 loading + 请求级去重；提交中 Esc 不关闭；避免重复 POST/DELETE。
- 复制、复制全部等使用 `navigator.clipboard` 失败时回退选中文本提示。

## 5. Domain 模块

### 5.1 API 依据（2026-12-26 核对，文档版本 4.229.1）

| 操作 | Linode API | IAM 角色 | Scope |
|---|---|---|---|
| 列表 | `GET /domains`（分页） | `domain_viewer` | `domains:read_only` |
| 详情 | `GET /domains/{domainId}` | `domain_viewer` | `domains:read_only` |
| 创建主域 / 从域 | `POST /domains` | `account_domain_creator` | `domains:read_write` |
| 更新域名 | `PUT /domains/{domainId}` | `domain_admin` | `domains:read_write` |
| 删除域名 | `DELETE /domains/{domainId}` | `domain_admin` | `domains:read_write` |
| 克隆域名 | `POST /domains/{domainId}/clone`，body `{ domain }` | `domain_admin` | `domains:read_write` |
| 从远端导入 | `POST /domains/import`，body `{ domain, remote_nameserver }` | `domain_admin` | `domains:read_write` |
| 记录列表 | `GET /domains/{domainId}/records`（分页；每域最多 12,000 条有效记录） | `domain_viewer` | `domains:read_only` |
| 创建记录 | `POST /domains/{domainId}/records` | `account_domain_creator` | `domains:read_write` |
| 更新记录 | `PUT /domains/{domainId}/records/{recordId}` | `domain_admin` | `domains:read_write` |
| 删除记录 | `DELETE /domains/{domainId}/records/{recordId}` | `domain_admin` | `domains:read_write` |
| 区域文件 | `GET /domains/{domainId}/zone-file` | `domain_viewer` | `domains:read_only` |

> **角色 ≠ scope**：token 可能具备 `domains:read_write`，但用户没有被授予 `account_domain_creator` 或 `domain_admin`，API 仍会 403。UI 只能按 scope 预判可写；角色失败由 API 返回后就地展示，不把它当成“网络错误”，也不提前假装成功。列表/详情角色为 `domain_viewer`。

**Domain 字段**

| 字段 | 类型 / 语义 | 设计用法 |
|---|---|---|
| `id` | integer，只读 | 详情、删除确认、请求路径；多账号聚合用 `accountId + id` 作为 key |
| `domain` | 根域名，唯一（跨账号全局），≤253，标签 ≤63，符合 RFC1035 pattern，允许 `*.` 前缀 | 列表主标题；创建必填；编辑锁定（见 §5.4 产品决策） |
| `type` | `master` / `slave` | 主域 / 从域 pill；创建三入口；编辑锁定 |
| `status` | `active` / `disabled`（默认 `active`） | 活跃 / 已停用；说明“正在渲染”，不写成“公网已生效” |
| `soa_email` | 主域必需（email） | 创建 / 编辑；提示“不会自动创建邮箱” |
| `master_ips[]` | 从域至少 1 个；总长 ≤1000 字符 | 从域创建的必填主服务器 IP 列表 |
| `axfr_ips[]` | 主域可配置的区域传送白名单；总长 ≤1000 | 高级折叠；默认空；强调安全风险 |
| `ttl_sec` / `refresh_sec` / `retry_sec` / `expire_sec` | 受控离散值（0、30、120、300、3600、7200、14400、28800、57600、86400、172800、345600、604800、1209600、2419200）；`0` 使用默认值：TTL → 86400，refresh/retry → 14400，expire → 1209600 | 用 select 限制合法档位；显示等价值；明确“非合法值会被 API 向上取整”；默认 TTL 影响 Default（记录 `ttl_sec=0`）与之后新建的默认记录，显式 TTL 不变 |
| `description` | 可选，最多 253 字符 | 计数；展示在域名信息 |
| `tags[]` | 仅组织用途；可过滤 | 列表 / 详情 pill 与筛选 |
| `group` | **已废弃** | 不暴露；用标签替代 |

**记录字段（`Domain Record`）**

`id`、`type`、`name`、`target`、`priority`、`weight`、`port`、`protocol`、`service`、`tag`、`ttl_sec`、`created`、`updated`。

| 类型 | `name` | `target` | 条件字段 / 备注 |
|---|---|---|---|
| `A` | 可选；**空字符串 = 根**（列表 / 预览显示为 `@`，提交前必须把 `@` 规范化为空字符串）；主机名 / FQDN；左侧可为 `*` | IPv4；必填 | `[remote_addr]` 是 API 特殊值，首版不主动暴露，可在帮助中说明 |
| `AAAA` | 同 A：空字符串 = 根，列表显示 `@` | IPv6；必填 | — |
| `CNAME` | 必填；必须唯一 | 合法域名；必填 | 主机名不能与同名的其他记录冲突（以 API 错误为准） |
| `MX` | 可选；邮件子域；空字符串 = 根（显示 `@`） | 合法域名；必填（Null MX 时为空） | `priority` 可选，默认 0；Null MX 需 name 与 target 均为空且无其他 MX，作为高级边缘项由 API 校验 |
| `TXT` | 可选；空字符串 = 根（显示 `@`） | 文本；必填 | 长文本在列表截断，编辑器完整显示 |
| `NS` | 可选；子域；不支持 wildcard NS | 名称服务器；必填 | 系统 NS 单独展示，避免与业务记录混淆 |
| `SRV` | **不使用**；由 `service` + `protocol` 组成 | 目标域名 / 子域；必填 | `priority`、`weight`、`port`、`protocol`、`service` 均需填写；`service` 自动加 `_` 前缀与 `.` 后缀 |
| `CAA` | 可选；空字符串 = 根（显示 `@`；文档写作 Omit or empty string） | 证书签发方域名或 `mailto:` / `http(s)`；必填 | `tag` 必填：`issue`、`issuewild`、`iodef`；`iodef` 接受 `mailto:` / URL |
| `PTR` | 按指南（一般为主机名） | 必填 | 见 Linode rDNS 指南 |

- **记录 TTL 与 Default（0）**：记录响应可能返回 `ttl_sec: 0`（Default），表示跟随域名的 `ttl_sec`。**修改域名默认 TTL 会同步影响这些 Default 记录以及之后新建的默认记录；显式 TTL 不变**（见 10 的变更后果与 D-10）。显式记录的合法档位为 `300 / 3600 / 7200 / 14400 / 28800 / 57600 / 86400 / 172800 / 345600 / 604800 / 1209600 / 2419200`（最大 28 天）。记录编辑器提供「跟随域名默认 → Default」与显式档位；实现 Default 时按当前 API 校验：创建可省略 `ttl_sec`（0 不保证被接受）；若把显式记录恢复 Default 时 API 不接受 0，需要明确提示，不得静默改成显式 TTL。
- **`type` 创建后不可改**：`PUT /domains/{domainId}/records/{recordId}` 的请求 schema 不包含 `type`；编辑模式类型只读；切换类型会清空该类型的无关字段（例如 SRV 的 `service` / `protocol` / `priority` / `weight` / `port`、CAA 的 `tag`）。
- **记录写入是单条语义**：创建 / 更新不会替换整个记录列表；删除只删该 `recordId`。
- **系统记录**：NS / SOA 由 Linode DNS Manager 维护；设计将系统 NS 放在右侧“NS 服务器”卡，记录表只列业务记录（mock 为 14 条）。实现时若 `records.results` 包含 NS/SOA，需要按类型拆分计数或统一口径；不要把系统 NS 当业务记录可编辑。

### 5.2 06 · 域名列表

- 顶部：`LINODE / 网络 / 域名`；标题 `域名` + `DNS MANAGER` pill；副标题说明“Linode 不提供注册商服务，NS 委托需在注册商处完成”；右侧刷新、`导入区域`、`+ 新增域名`。
- 四统计卡：`域名 6`（3 账号 · 主域 5 / 从域 1）、`渲染活跃 5`（1 个已停用）、`主域 / 从域 5 / 1`、`业务记录 48`（不含系统 NS / SOA；列表懒加载计数）。
- NS 提示条：提醒将注册商 NS 指向 Linode；右侧列出 5 个 NS chips + `NS 指引 →`。
- 工具条：`全部 6 / 主域 5 / 从域 1 / 已停用 1`、自动刷新提示；`全部账号` 筛选；搜索复用顶部搜索（`搜索域名、SOA 邮箱`）。
- 账号分组：账号、邮箱、`可写`/`只读`、域名数、业务记录总数；只读账号行只显示只读锁 + 箭头。
- 行：域名 + 标签、类型（主域 / 从域）、状态（活跃 / 已停用）、默认 TTL、业务记录数、SOA 邮箱 / 从域主服务器、操作（可写：编辑铅笔 + 箭头；只读：锁 + 箭头）。整行进入详情。
- 列表记录数：每域一次轻量 `GET /domains/{id}/records` 读取 `results`（使用 API 最小合法 `page_size`，例如 25，不需要处理返回的明细）；并发限制 4–6；失败该格显示 `—` 并在 tooltip 说明，不阻塞域名列表；离开页面取消未完成请求。
- 状态：骨架 / 空态（无域名 → `新增域名` / `导入区域`）/ 单账号失败隔离 / 搜索无结果；`每 30 秒自动刷新` 沿用 LUMEN 列表，默认关闭。
- 操作入口：`导入区域` → 11；`新增域名` → 07；行编辑 → 10（域名设置）；行点击 → 08；详情溢出/按钮 → 克隆、区域文件、删除。

### 5.3 07 · 新增域名（主域）

- 顶部：`LINODE / 网络 / 域名 / 新增域名`；标题、说明；右侧草稿状态 + `取消`。三入口 tab：`新建主域 MASTER`（当前）/ `创建从域 SLAVE` / `从 AXFR 导入 IMPORT`。
- **01 归属与域名**：账号卡片（只读账号置灰并解释没有 `domains:read_write`）；根域名输入（聚焦、`15 / 253`、`AUTHORITATIVE` 尾标）；说明：只填根域名、不要协议 / 路径 / 端口 / `www`；唯一性与格式由 API 提交时校验；示例记录预览 `www.gateway.example → 待添加 A 记录`。创建后域名不可更改。
- **02 SOA 与缓存参数**：SOA 邮箱（主域必填）、默认 TTL（预填 **24 小时 / 86400s**，即 API 的 `0` 默认值）、Refresh、Retry、Expire（合法档位下拉）、描述（`25 / 253`）、标签、高级 AXFR 折叠（默认空、安全警告）。提示：主域必须提供 SOA 邮箱；TTL/计时使用合法档位；非合法值 API 会**向上取整**；默认值见 §5.1。
- **03 上线前检查**：创建权威域名 → 添加业务记录 → 注册商 NS 委托，三步；强调 `active` / 创建成功不代表公网已可解析。
- 右侧 `本次创建`：域名、主域、账号、SOA 邮箱、TTL、状态 active；5 个 Linode nameserver；创建后下一步；创建后不可更改项（账号、根域名、类型）；主按钮 `创建域名`；说明“创建成功后进入详情；失败不会产生半成品域名”。
- **从域（tab 2）**：字段切换为根域名 + 必填 `master_ips[]`（至少 1 个 IP，总长 ≤1000）；隐藏主域专属 SOA 邮箱 / AXFR；`type: slave`。从域是主服务器的只读副本，记录只读；说明需由主服务器提供权威数据。
- **AXFR 导入（tab 3）**：见 11。
- **提交**：`POST /domains`；SOA 邮箱 / 域名 / 合法档位本地校验；提交中禁用表单与 tab；成功刷新列表并进入详情；失败保留输入与 tab，就地显示（尤其“域名已存在”全局唯一错误）。超时先回读列表确认是否创建成功，再决定重试（避免重复创建不可行但可避免错误提示）。
- **空/错误**：域名为空、非法字符、超长、SOA 邮箱格式错误、从域 master_ips 为空/非法 → 字段下错误并聚焦第一处；403 角色 / scope 失败顶部 banner + 解释。

### 5.4 08 · 域名详情 · 解析记录

**头部与 tabs**

- 面包屑 `LINODE / 网络 / 域名 / lumen.example`；大标题 `lumen.example` + 复制；pill `主域 · master`、`活跃 · active`；副信息：账号、域名 ID `482001`、14 条业务记录、默认 TTL 1 小时。
- 右上：同步、刷新、`克隆域名`、`+ 添加记录`。
- 三个 tab：`解析记录 14`（当前）/ `域名设置` / `区域文件`。切换 tab 保留标题与账号上下文；设置 tab 显示未保存状态，区域文件按需加载。

**解析记录主卡**

- 标题 + 描述；`最近更新 · 12-26 22:06`。
- 类型筛选 chips：`全部 14 / A 3 / AAAA 1 / CNAME 2 / MX 2 / TXT 2 / SRV 2 / CAA 2`（计数来自当前记录集合；实现可服务端过滤）。右侧提示“按类型筛选 · 在顶部搜索主机记录或目标”。
- 表格列：主机记录（`@` pill + FQDN 小字 / 主机名 + FQDN）、类型 pill、目标 / 值、TTL、更新于、操作（编辑铅笔 + `⋯` 更多）。目标按类型着色：
  - A / AAAA / CNAME：等宽目标；A 若与 Reserved IP 匹配，显示 `Reserved IP` 标记（**只是客户端匹配提示，不是绑定关系**）。
  - MX：优先级 chip + 目标；SRV：目标 + 次行“优先级 · 权重 · 端口”；CAA：tag chip + 目标；TXT：截断单行。
- 分页：效果图显示 `1–10 / 14`，左右翻页；小区域每页 10 条，可一次拉取后客户端筛选/搜索（≤ ~200 条）。大区域（最多 12,000 条）必须服务端分页 + `X-Filter`（`type`、`name`、`target` 为 filterable 字段），并按 API 的最小合法 `page_size`（如 25 / 50）整页加载、表体滚动，不要把 12,000 条一次拉完。
- 行操作：编辑 → 09 同款模态（类型锁定、预填）；`⋯` → 复制记录 / 删除记录（删除前轻确认：“删除 `www A 203.0.113.40`？”）；行点击不直接编辑，避免误摸。
- 底部：`显示 1–10 / 14 条业务记录 · 另有 5 条系统 NS 在右侧汇总`。

**右侧**

- 域名信息：域名 ID、归属账号、类型（主域 / 从域）、状态、默认 TTL、SOA 邮箱（主域）、描述、标签。
- NS 服务器卡：5 个 `ns1..ns5.linode.com`、`复制全部 NS`、`NS 指引`；强调 `status=active` 只代表渲染，不代表注册商 NS 委托；公网生效还受 TTL 与缓存影响。
- 底部危险链接 `删除域名`（连同全部记录移除）→ 13。

**状态与异常**

- 域名 404 / 无权查看；单账号异常已在列表隔离；记录加载失败 → 卡片内错误与重试，不清空域名头信息；空记录 → “还没有业务记录” + `添加第一条记录`（仍有系统 NS）。
- 只读账号：`添加记录`、编辑、更多删除、`克隆域名`（需 domain_admin）、域名设置保存与删除域名全部禁用/隐藏，解释 scope；`复制`、`区域文件`、`NS 指引` 仍可用。
- 记录写冲突 / 字段非法：服务端 400/422 reason 就地显示在 09 模态；记录数量达到 12,000 → 禁用“添加记录”并说明上限。
- 从域：记录只读，隐藏写入口，说明“由主服务器同步”；禁止把从域当主域编辑记录。

### 5.5 09 · 添加 / 编辑解析记录

- 模态 790px，背景为详情并 blur；标题 `添加解析记录` / `编辑解析记录`；副标题写明域名和“保存后立即提交；传播取决于 TTL 与缓存”。
- **类型选择器**：9 个类型卡 `A / AAAA / CNAME / MX / TXT / NS / SRV / CAA / PTR`，每项附中文短义（IPv4 / IPv6 / 别名 / 邮件 / 文本 / 名称服务器 / 服务 / 证书 / 反向）。添加模式可选；**编辑模式类型只读**，展示锁与“记录类型创建后不可修改”。
- 选择类型后：
  - 类型提示行：`A · IPv4 地址记录` + “本类型字段：主机记录 · IPv4 地址 · TTL”；切换类型动态显示/隐藏并清空无关字段。
  - 条件字段按 §5.1 矩阵；SRV 额外显示 service / protocol / priority / weight / port（service 自动带 `_` 前缀、protocol 自动 `_`）；CAA 显示 tag 三段选择；MX 显示优先级；TXT 大文本；CNAME 强制不能空主机。
  - 目标输入框：A 时提供 `从 Reserved IP 填入`（打开该账号 Reserved IP 选择；只是填入 `target`，不会建立绑定）；也可粘贴 IPv4。A / AAAA 目标校验 IP；CNAME / MX / NS 校验域名；SRV/CAA 按 tag 校验。
  - 主机记录：A / AAAA / TXT / CAA 等**留空 = 根**（列表与预览以 `@` 展示；提交前把用户输入的 `@` 规范化为空字符串）；后缀固定显示 `.lumen.example`；预览 FQDN；CNAME 必填；SRV 不使用此字段。
  - TTL：默认选中「跟随域名默认」（Default，`ttl_sec=0`；当前域名默认 1 小时），也可选 5 分钟 – 28 天的显式档位。选 Default 时提醒：域名默认 TTL 变化后此记录会跟随；显式 TTL 不跟随。创建 Default 记录优先省略 `ttl_sec`（以当前 API 校验为准）。
  - 实时预览条：`www.lumen.example [A] → 203.0.113.40` + “目标匹配 · Reserved IP”。
- 底部：说明“单条写入，不修改其他记录；切换类型清空无关字段”；按钮 `取消`、`保存并再添加`（添加模式；重置 host/target 保留类型与 TTL，成功后刷新记录数与列表，焦点回主机）和 `添加记录` / `保存修改` 主按钮。
- 异常：字段校验就地显示并聚焦第一个错误；失败保留全部输入；API 冲突、记录上限、跨域限制等显示服务端 reason。提交中禁用；Esc / 点遮罩确认未保存。
- **编辑**：预填所有字段；`type` 只读；其他字段可改；保存 `PUT /domains/{domainId}/records/{recordId}`，仅提交变更字段（或按 API 接受的部分更新提交），成功刷新行与更新时间。
- **删除**：从行 `⋯` 或编辑模态底部（次要危险链接）打开轻确认；`DELETE .../records/{recordId}`；成功后刷新计数与分页，若当前页空了则回上一页。

### 5.6 10 · 域名设置（编辑）

- 从详情 tab `域名设置` 进入；标题仍为 `lumen.example`；tabs 进度保持；右上显示“2 项未保存 · 本地校验通过”、`取消`、`保存更改`。
- **01 基本设置**
  - 域名与类型：**只读锁定**，解释“创建后不可更改；需要更换域名请使用克隆域名”。这是产品决策，虽然 `PUT /domains/{id}` schema 接受 `domain` / `type`；见 §8 开放决策。
  - SOA 邮箱（主域必填）、描述（`28 / 253`）、标签。
  - 状态：`活跃 · active` 开关 + 标签；停用前需确认，说明“停用后 Linode DNS 不再渲染该域名；记录保留，可重新启用；不改变注册商 NS”。`status: disabled` 会立即停止渲染，需在保存前给出确认。
  - 从域编辑时隐藏 SOA 邮箱 / AXFR 专属项，改为必填 `master_ips[]`。
- **02 缓存与 SOA 计时**：TTL、Refresh、Retry、Expire 4 个下拉；变更项高亮 + `已修改` 标签 + 原值；提示“显式 TTL 的已有记录不变；**Default（0）记录会跟随新的域名默认 TTL**，之后新建的默认记录也跟随”；非合法档位 API 会向上取整。变更 diff 需明确本次 3600→300 会影响 Default 记录与新建默认记录。
- **03 区域传送（AXFR）**：白名单空态 `未配置白名单` + `+ 添加 IP`；安全提示；主域可配置，从域不显示。
- 右侧 `本次变更`：2 项未保存；账号 / 域名 / 类型 / 状态不变；逐项 diff（`1 小时 (3600s) → 5 分钟 (300s)`、`4 小时 (14400s) → 2 小时 (7200s)`）；“保存后会发生什么”；未变更项；保存失败保留草稿说明；停用风险提示卡。
- 提交：仅提交变更字段；`PUT /domains/{domainId}`；成功后刷新详情、返回记录 tab 或停留设置 tab，toast；失败保留草稿。取消 / 切 tab / 离开有未保存 diff 时确认“放弃未保存的更改？”（默认继续编辑）；保存中禁用。
- 无变更时 `保存更改` 禁用并显示“没有未保存的更改”；不要发送无意义 PUT。

### 5.7 11 · 从 AXFR 导入

- 入口：域名列表 `导入区域`；或新增域名 tab `从 AXFR 导入`。标题 `从 AXFR 导入域名`；副标题“从远端 nameserver 拉取完整区域文件并由 Linode DNS Manager 接管”。
- 01 归属与导入来源：账号（需 `domains:read_write` + `domain_admin`；只读账号禁用）、根域名、远端主名称服务器（`remote_nameserver`，示例 `ns1.provider.example`）。
- 02 AXFR 放行要求：明确列出 Linode 的 4 个来源 IP（来自官方文档）：
  `96.126.114.97`、`96.126.114.98`、`2600:3c00::5e`、`2600:3c00::5f`；要求远端允许 TCP/53 AXFR；警告 AXFR 暴露完整区域；不可修改 ACL 时手动新建。
- 03 导入后会发生什么：同步等待；成功后生成主域（active）并进入详情；SOA/NS 由 Linode 规范化（以响应为准），其他记录按远端复制；失败保留表单、不创建域名并显示上游原因。
- 04 无法开启 AXFR？：替代路径，“新建主域”手动录入记录；适合无法改远端 ACL 或记录很少时。
- 右侧：域名、账号、远端 NS、传输方式 `AXFR · TCP 53`、结果类型主域、初始状态 active；开始前确认 3 项；导入后仍需 NS 委托；适合 / 不适合；不可覆盖已有域名；`开始导入`。
- 提交：`POST /domains/import` `{ domain, remote_nameserver }`；加载态明确“正在向远端请求区域，可能需要较久”；禁用重复提交；成功 → 详情；失败保留。**超时不要直接重试**：先刷新域名列表确认是否已创建；若已创建进入详情，未创建再重试。
- 空/错误：域名或远端 NS 为空、格式错误；403 `domain_admin`；远端拒绝 AXFR、域名冲突（全局唯一）、NS 无响应等显示官方 reason。
- 说明：创建从域（slave）不是 AXFR 导入；从域只读同步，表单字段不同（§5.3）。

### 5.8 12 · 区域文件

- 从详情 tab `区域文件` 进入；标题仍为域名，tabs 保持；右上保留刷新 / 克隆 / 添加记录。
- 主卡：`lumen.example.zone` + `READ ONLY`；`复制全部`、`下载 .zone`；深色等宽代码块（行号 + 语法着色：记录类型、IP、引号值）。底部只写 `上一次成功渲染的只读快照 · 排版示意`（**API 返回的 `zone_file` 是字符串数组；SOA 通常为一个数组元素，不能把本稿为可读性拆出的 27 行当成 API 行数**）；包含 5 条 NS、SOA 与 14 条业务记录。
- 右栏：`关于区域文件`（来自 `GET /domains/{id}/zone-file`，最近一次成功渲染；修改后需下一次渲染；可能有短暂延迟）；`推荐变更流程`（1 编辑 → 2 保存 → 3 重新打开核对）；`分享前注意`（暴露全部公网记录、SOA 邮箱、内部命名；不含 Token / 凭据）。
- 加载：首次打开 tab 时请求；加载骨架；失败在卡内重试，不影响记录 tab；空/长文件按行滚动，长行横向滚动；复制/下载使用浏览器能力（非 API）；下载文件名为 `<domain>.zone`。
- 安全：zone 内容以文本节点渲染，禁止 `innerHTML` 直插；保留行号与原始顺序。
- 无写入按钮；不要提供“编辑区域文件”入口（逐条记录管理才是写路径）。

### 5.9 13 · 删除域名确认

- 从详情危险链接进入；标题 `删除 lumen.example？`；副标题说明从 DNS Manager 移除，全部记录一并删除且不可恢复。
- 危险条：`lumen.example`、`主域 · 活跃 · 14 条业务记录`。
- 三条后果：
  1. **所有记录永久删除**：14 条业务记录与自动生成的 NS / SOA 一并移除，解析停止；
  2. 域名从 Linode nameserver 移除；**注册商处仍归你所有**，但需重新创建并配置 NS 才能继续解析；
  3. 依赖该域名的网站、API、邮件、证书续期校验可能中断；域名不会从注册商自动删除。
- 绿色提示：先到「区域文件」复制 zone，确认流量迁移后再删除；不影响其他域名或云主机。
- **输入守卫**：完整输入 `lumen.example`；未匹配时 `永久删除域名` 禁用（危险实心）；匹配后启用。
- 提交：`DELETE /domains/{domainId}`；成功 → 返回域名列表并刷新，toast；若记录多，删除可能需要时间；失败保留弹窗；404 视为已删除并刷新；403 角色不足透传。
- 效果图未展示“克隆域名”独立模态：点击详情 `克隆域名` 打开轻量模态，仅输入新根域名（`POST /domains/{id}/clone` `{domain}`，需 `domain_admin`）。官方说明会克隆域名及全部关联 DNS 记录；成功后进入新域名详情，原域名与记录不变；新域名唯一性由 API 校验；标签 / 描述 / SOA 等元数据是否随克隆复制，以创建响应回读为准并在详情确认；失败保留输入。

### 5.10 权限 / 只读 / 异常

- 账号级 scope：`domains:read_only` → 只能查看，所有写按钮禁用；`domains:read_write` → 显示写入口，但 IAM 角色仍可能 403，就地解释“需要 `account_domain_creator` / `domain_admin` 角色”。
- 每次写入只触碰目标记录或当前域名；跨账号互不影响；单账号成功/失败独立反馈。
- 网络超时 / 5xx：保留表单/草稿，提供重试；对创建类 POST（域名、记录、导入、克隆）重试前先回读确认，避免重复对象。
- 404：域名/记录已不存在 → 清理本地行、刷新列表、回到合理位置。
- 429：显示官方限流信息与 Retry-After（若有）；禁用提交直到可重试。
- 输入校验优先级：本地可确定的字段（必填、格式、长度、合法档位）→ 失焦/提交时显示；服务端唯一性、同名冲突、角色等以 API 为准；不要把服务端错误改写成“网络错误”。
- 并发：域名被其他窗口修改 → 提交返回冲突/读取新版本后再编辑；保留草稿并提示“域名已更新，请对比后重试”。

## 6. 只读 / 空态 / 错误态汇总

| 位置 | 空态 | 加载 | 失败 |
|---|---|---|---|
| Reserved IP 列表 | 无地址：保留新地址 / 转换现有；只读账号无地址解释权限 | 分组骨架屏 + 统计占位 | 账号组内错误条 + 重试；其他账号正常 |
| Reserved IP 详情 | 404 已释放：回列表并刷新 | 卡片骨架 | 404 提示已释放；403 权限；重试 |
| 分配模态 | 同区域无 Linode：去创建；搜索无结果：清除搜索 | 列表加载骨架 | 保留选择；显示官方 reason |
| 释放确认 | — | 按钮 loading | 保留弹窗；404 刷新；403/409 透传 |
| 域名列表 | 无域名：新增 / 导入；只读解释 | 域名骨架 + 统计占位 | 单账号错误隔离；记录计数失败显示 `—` |
| 记录列表 | 无业务记录：添加第一条；仍有系统 NS | 行骨架 | 卡片内错误 / 重试，不清空域名信息 |
| 记录编辑器 | — | 按钮 loading | 保留输入；字段错误聚焦首个；API 冲突就地显示 |
| 域名设置 | 无变更：保存禁用 | 保存按钮 loading | 保留草稿；未保存离开确认 |
| 导入 | 无 | 同步等待（禁用） | 保留表单；超时先回读；403/冲突/远端错误透传 |
| 区域文件 | — | tab 首次加载骨架 | 卡内重试；不影响记录 tab |
| 删除确认 | — | 按钮 loading | 保留弹窗；404 刷新；403 透传 |

## 7. 权限预判与多账号

- **新增 scope key**：当前面板 `server/linode.js` 的 `SCOPE_KEYS` 还没有 `ips` 与 `domains`；实现时需加入，并同步 `web/common.js` 的 `SCOPE_OF` / `canWrite`、账号健康提示（建议：`ips` / `domains` 为只读时仅禁用对应写操作，不要将整个账号中标为错误）。
- 需要区分的写权限：`ips:read_write`（保留、标签、RDNS、释放、转换）、`linodes:read_write`（分配 / 改绑）、`domains:read_write`（所有域名写）。分组聚合时按账号分别判断；只读账号仍可查看。
- 域名另有 IAM 角色：`domain_viewer`（读）、`account_domain_creator`（创建域名 / 记录）、`domain_admin`（更新、删除、克隆、导入、修改/删除记录）。角色无法从 Token scope 看出；403 错误需保留服务端原文并给出角色说明。
- 所有列表 / 详情保留现有 LUMEN 的账号切换与全局顶栏搜索；列表页内不再放第二搜索框；选择器、弹窗内搜索仅属于该局部操作。
- 账号头像、名称、邮箱与现有页面一致；只读与可写状态同时用文字（`可写` / `只读`）和颜色表达，不只依赖颜色。

## 8. 实现建议（批准后）

1. **服务端模块**：参照 `server/vpcs.js` / `server/firewalls.js`，新增 `server/reserved-ips.js`、`server/domains.js`；所有上游错误统一映射 `{status, error, detail?}`；保留 `errors[0].reason` 原文；分页 `fetchAll` 或透传 `page/page_size`。
2. **建议路由**（按现有 `/api/...` 风格；多账号参数由 `accountId` / body 决定）：
   - `GET /api/reserved-ips`（聚合列表 + per-account errors）、`GET /api/reserved-ips/options`（价格、可转换 IP、可选 Linode、区域可由已有缓存提供）
   - `POST /api/reserved-ips`（保留新地址）、`POST /api/reserved-ips/convert`（转换现有）、`PUT /api/reserved-ips/:address/tags`、`PUT /api/reserved-ips/:address/rdns`、`POST /api/reserved-ips/:address/assign`、`DELETE /api/reserved-ips/:address`
   - `GET /api/domains`、`POST /api/domains`、`PUT /api/domains/:accountId/:domainId`、`DELETE /api/domains/:accountId/:domainId`、`POST /api/domains/:accountId/:domainId/clone`、`POST /api/domains/import`
   - `GET /api/domains/:accountId/:domainId/records`、`POST .../records`、`PUT .../records/:recordId`、`DELETE .../records/:recordId`、`GET .../zone-file`
   - 路由命名仅是建议，可按现有 `server/index.js` 路由约定调整；关键是账号隔离、路径 ID 校验与防止跨账号访问。
3. **数据缓存**：复用现有 `store` / `listAll` 模式；Reserved IP 列表与域名列表走账号聚合缓存；价格可长缓存（`/networking/reserved/ips/types` 随账号 token 请求）；记录列表与 zone file 不缓存或短缓存；写操作成功后只失效相关账号。
4. **分页 / 性能**：域名列表分页；记录列表服务端 `page/page_size` + `X-Filter`（大区域强制），列表记录计数仅取 `results`；并发限制 4–6；记录可达 12,000 条，禁止前端一次全量拉取。
5. **可访问性**：模态焦点陷阱、Esc 关闭（提交中/有未保存草稿除外）、初始焦点在标题或首个字段；错误使用 `aria-describedby`，提交失败聚焦首个错误；危险按钮禁用有明确原因；toast 使用 `aria-live=polite`；行内可点击区 44px 目标；颜色对比达到 WCAG AA（标签同时有文字）。
6. **响应式**：≥1440px 为设计基准；1024–1439px 列表列隐藏次要列（网关 / 掩码、更新时间），详情右栏下移；模态 `max-width: calc(100vw - 32px)`，内部可滚动；移动端（<768px）优先列表卡片化 + 详情全屏，需另做一轮移动端评审（本稿只交付桌面基线）。
7. **安全**：域名、标签、记录目标、zone 行全部按文本渲染（禁止 `innerHTML` 直插）；复制内容来自服务端；不返回 Token；写操作复用现有 Origin / CSRF / 2FA 会话策略；确认输入精确匹配。
8. **提示与回读**：所有写操作成功后重新读取目标资源（或明确用响应更新），不要只乐观更新；超时 / 未知结果先回读；错误保留草稿。

## 9. 设计决策与待确认

| # | 决策 | 当前稿 | 说明 |
|---|---|---|---|
| D-1 | 域名 / 类型是否允许原地修改 | **锁定** | `PUT /domains/{id}` 接受 `domain`、`type`，但改根域名会影响授权区域、NS 委托与全部记录；首版建议通过「克隆域名」建立新域名，再迁移。若需要原地改，另做高风险确认与影响预览。 |
| D-2 | 转换现有 IP 的入口 | 保留模态第二 tab + 列表 `转换现有 IP` | 现有 ephemeral 转 Reserved 是官方推荐路径；不放在新增 Linode/NodeBalancer 的创建向导中（本模块之外）。 |
| D-3 | 转换时标签 | 不在转换表单设置，成功后详情添加 | `PUT /networking/ips/{address}` 只接受 `rdns/reserved`；标签需另一接口，避免“转换成功但标签失败”的复合状态。 |
| D-4 | 已绑定地址的“解绑” | **不提供** | API 没有通用 unassign；改绑用 `POST /networking/ips/assign`，取消保留用 `DELETE reserved/ips/{address}`。文案明确两者差异。 |
| D-5 | 系统 NS / SOA 与 `records.results` 计数 | 业务记录与系统记录分开展示 | 实现时确认 `records.results` 是否含 NS/SOA；后端统一响应口径并在 UI 注脚说明，避免“48 条”和实际列表不一致。 |
| D-6 | 大区域筛选 | 首版服务端分页 / 过滤；小区域客户端 | 域名记录上限 12,000；按数量阈值选择策略，避免对 12k 记录全量 fetch。 |
| D-7 | NAT Gateway（Beta） | 本模块只读展示；不提供改绑 | NAT Gateway 可在自身地址流程中附加 / 移除已保留地址；官方指南要求先在 NAT Gateway 解除地址再释放。当前稿不展开该管理流程，遇到时透传错误 / 指引。 |
| D-8 | 创建资源时绑定 Reserved IP / IP sharing | 本模块不做 | 既有 Linode / NodeBalancer / NAT Gateway 创建向导后续可增加「选择 Reserved IP」选择器；IP sharing / failover 沿用现有 IP 相关流程。本稿仅做独立模块。 |
| D-9 | 记录类型总数 | 9 种（A/AAAA/CNAME/MX/TXT/NS/SRV/CAA/PTR） | 按当前 API `type` enum；SOA 不通过记录接口管理；Null MX 等边缘项由 API/高级模式处理。 |
| D-10 | 记录 TTL 的 Default（0） | 提供「跟随域名默认」并单独标注；不把它当显式 TTL | 记录响应可为 `ttl_sec: 0`（跟随域名 `ttl_sec`）；域名默认 TTL 改动会影响 Default 记录与后续新建的默认记录，显式 TTL 不变。创建 Default 记录优先省略 `ttl_sec`；0 是否被当前端点接受、以及如何把显式记录重置为 Default，实现前必须用真实 API 验证，不得静默改成显式值。 |

## 10. 数据来源与复现

- **文档核对**：2026-12-26 读取 Akamai Linode API 参考（文档版本 4.229.1），覆盖 Reserved IP、IP 分配 / 更新、Domains、Records、Import、Clone、Zone file；另阅读官方指南 [Manage and assign reserved IPs](https://techdocs.akamai.com/cloud-computing/docs/managing-reserved-ips)。
- **只读实测**：本轮仅执行只读探测：`GET /networking/reserved/ips`（当前账号 0 条）、`GET /networking/reserved/ips/types`（`hourly: 0.0068`、`monthly: null`、`region_prices: []`）、`GET /regions`（确认 `sg-sin-2` / `eu-central` / `jp-osa` / `us-east` / `us-west` 等标签）、`GET /networking/ips`、`GET /domains`（0 条）。**未创建 / 修改 / 删除任何真实资源**；效果图数据为 mock。
- **生成**：

```powershell
cd C:\Project\Linode\linode-lumen\mockups\reserved-ip-domain
# 只需 Python 3.10+（build 仅标准库）
python build.py
# 需要 Pillow + 本机 Chrome / Edge
python render.py
# 单独渲染某几张：python render.py 01-reserved-ip-list 06-domains-list
```

- 图片尺寸：单屏 1600 × 1000；总览板 3000 × 2040；均为本地 Chrome headless（`--headless=new --force-device-scale-factor=1`）渲染。

## 11. API 参考

**Reserved IP / IP**

- [Reserve a public IPv4 address](https://techdocs.akamai.com/linode-api/reference/post-reserved-ip) · [List reserved IP addresses](https://techdocs.akamai.com/linode-api/reference/get-reserved-ips) · [Get a reserved IP address](https://techdocs.akamai.com/linode-api/reference/get-reserved-ip)
- [Update reserved IP address tags](https://techdocs.akamai.com/linode-api/reference/put-reserved-ip) · [Unreserve an IP address](https://techdocs.akamai.com/linode-api/reference/delete-reserved-ip) · [Get reserved IP pricing](https://techdocs.akamai.com/linode-api/reference/get-reserved-ip-types)
- [Assign IP addresses](https://techdocs.akamai.com/linode-api/reference/post-assign-ips) · [Update an IP address](https://techdocs.akamai.com/linode-api/reference/put-ip) · [Allocate an IP address](https://techdocs.akamai.com/linode-api/reference/post-allocate-ip)
- [Manage and assign reserved IPs](https://techdocs.akamai.com/cloud-computing/docs/managing-reserved-ips)（官方行为说明：绑定资源释放 → 转 ephemeral；删除资源时回收）
- NAT Gateway（Beta，本稿仅边界说明）：[Add an address to a NAT Gateway](https://techdocs.akamai.com/linode-api/reference/post-natgateway-address) · [Remove an address from a NAT Gateway](https://techdocs.akamai.com/linode-api/reference/delete-natgateway-address) · [Manage NAT Gateway addresses](https://techdocs.akamai.com/cloud-computing/docs/managing-nat-gateways#manage-ips-on-a-nat-gateway-manual-scaling-only)

**Domains / DNS**

- [Create a domain](https://techdocs.akamai.com/linode-api/reference/post-domain) · [List domains](https://techdocs.akamai.com/linode-api/reference/get-domains) · [Get a domain](https://techdocs.akamai.com/linode-api/reference/get-domain) · [Update a domain](https://techdocs.akamai.com/linode-api/reference/put-domain) · [Delete a domain](https://techdocs.akamai.com/linode-api/reference/delete-domain)
- [Import a domain](https://techdocs.akamai.com/linode-api/reference/post-import-domain) · [Clone a domain](https://techdocs.akamai.com/linode-api/reference/post-clone-domain)
- [List domain records](https://techdocs.akamai.com/linode-api/reference/get-domain-records) · [Create a domain record](https://techdocs.akamai.com/linode-api/reference/post-domain-record) · [Update a domain record](https://techdocs.akamai.com/linode-api/reference/put-domain-record) · [Delete a domain record](https://techdocs.akamai.com/linode-api/reference/delete-domain-record)
- [Get a domain zone file](https://techdocs.akamai.com/linode-api/reference/get-domain-zone)
