# Reserved IP 与 Domain 全量验证及排版审计报告

> **修复状态更新（2026-12-26）：本报告第 6 节列出的 P1/P2/P3 问题已全部处理，并完成自动化与浏览器复验。修复内容、最终指标和仍保留的历史基线说明见第 9 节。** 第 1–8 节保留首次审查时的原始发现和证据，便于对照。

- 日期：2026-12-26
- 被审对象：`linode-lumen`（含当前未提交的全局排版修复、Reserved IP、DNS 域名功能）
- 测试性质：只读审计；**未修改任何业务代码、测试代码或配置**，仅新增本报告
- 原始审查结论（修复前）：**核心功能可用，自动化测试 130/130 通过；未发现阻断性功能故障。** 新功能仍遗留交互字号低于既定下限、分配目标默认选中、窄列信息截断等问题；另有一项克隆行为需要产品确认。下列问题已在后续修复轮关闭

## 1. 环境与方法

| 项目 | 内容 |
|---|---|
| 应用 | `C:\Project\Linode\linode-lumen`，Node 24，零构建 Vue 页面 |
| 浏览器 | Chrome 159 headless，为主验证 `1600×1000`、DPR 1；补充 `1366×768`、`1280×800`、`1100×800` |
| 后端 | 本机隔离运行的 `server/index.js` + `test/mock-api.js`；所有数据在 `%TEMP%\linode-rd-audit`，没有写入仓库数据 |
| 账号 | 3 个完整可写账号；另加 3 个权限测试账号：`域名只读账号`（domains:read_only）、`IP只读账号`（ips:read_only）、`Linode只读账号`（linodes:read_only） |
| 功能验证 | 用 CDP 真实点击、输入、键盘事件和页面导航走 UI，不直接调用内部处理函数；每一步另用 `/api/reserved-ips`、`/api/domains`、`/api/domains/{accountId}/{id}` 回读确认落库 |
| 样式验证 | `getComputedStyle` + 全页面滚动 DOM 扫描：可见文本最小字号、可交互文字字号、overflow/裁切、占位符、横向溢出；静态检查新 CSS 的字号 Token |

> 本轮“实际功能测试”指**真实运行中的浏览器 → 面板服务 → 本地假 Linode API** 的端到端操作。没有调用外部真实 Linode 云 API，也没有创建或删除会产生费用的真实云资源。`docs/verification/reserved-ip-domain-ui-results.json` 中作者记录的 real-API 结果属于历史证据，不等同于本轮独立复现。

## 2. 测试结果摘要

| 类别 | 结果 |
|---|---|
| 自动化测试 | `package.json` 的完整 `scripts.test` 清单：**130 项通过，0 失败，0 跳过**，9.1 秒 |
| 新增自动化 | Reserved IP 单测 9 项 + 集成 1 项；Domain 单测 9 项 + 集成 1 项；全部通过 |
| 既有页面 | 18 个主页面全部重新扫描；原有 16 页未出现新的字号下限或横向溢出回归 |
| 新页面 | Reserved IP 列表 0 个小于 12px 文本、0 个低于 13px 的可见交互文字；Domain 列表 0 个小于 12px 文本，但存在 12px 可点击文字，见问题 |
| 新功能实际 UI | 新建保留 → 分配 → RDNS → 标签 → 释放；转换；Domain 新建 → 记录增改 → 设置 → 停用 → 区域文件 → 克隆 → 删除；只读权限守卫均走通 |
| 既有弹窗回归 | 账号、密码、新建工单、账单抽屉、实例/卷/负载均衡抽屉、挂载/扩容/添加节点、快速开机、防火墙规则、凭据/证书上传均再次打开检查，无新阻塞问题 |
| 阻塞性缺陷 | 无 |

## 3. 自动化测试

等价于 `npm test`（本机没有全局 npm，直接用打包的 Node 执行 `package.json` 中同一测试清单）：

```text
tests 130 / pass 130 / fail 0 / skipped 0
```

与本次功能直接相关且通过的项目：

- `test/reserved-ips.test.js`：区域/标签/RDNS/地址校验、scope 前置守卫、Reserved 新地址参数、RDNS、assign、release、convert、options。
- `test/reserved-ips.integration.test.js`：跨账号列表、配置、分配/改绑、标签、RDNS、转换、释放、只读权限。
- `test/domains.test.js`：域名/邮箱校验、master/slave 创建校验、不可变字段、9 种记录校验、`@` 规范化、Default TTL、列表计数、scope、克隆/导入。
- `test/domains.integration.test.js`：跨账号聚合、NS 拆分、记录 CRUD、设置、克隆、AXFR 导入、区域文件、删除和权限。
- `test/typography.test.js`：所有运行 CSS/JS/HTML 不再存在 Token 外的硬编码字号；新 `reserved-ips.css`、`domains.css` 也被纳入。

## 4. 浏览器端实际功能测试

### 4.1 Reserved IP

| 场景 | 实际操作与证据 | 结果 |
|---|---|---|
| 保留新地址 | 点击「保留 IPv4 地址」；在弹窗给新地址添加标签 `audit-ok`；选择默认可写账号/东京 2；提交。页面自动进入新地址详情，显示 `203.0.113.100`、待分配、未绑定、标签 `audit-ok`；列表 API 数量 7→8 | 通过 |
| 分配到 Linode | 在未绑定地址详情点击「分配到 Linode」；选择 `web-prod-02`；提交。API 回读 `assigned_entity={type:"linode",id:102,label:"web-prod-02"}`，页面转为「已绑定」并开放 RDNS | 通过 |
| RDNS | 设置 `audit-ptr-ea8t2.example.org` 并点击「保存 RDNS」；API 回读到同一值；页面出现「RDNS 已保存」，保存按钮恢复禁用 | 通过 |
| 标签整组替换 | 在详情追加 `audit-two` 并保存；API 回读 `["audit-ok","audit-two"]`，新标签出现在 hero 标签区 | 通过 |
| 释放守卫 | 点击释放，确认框初始按钮禁用；输入错误值仍禁用并显示「名称不匹配」；输入完整地址后启用；确认后列表回到 7 条且该地址不再存在 | 通过 |
| 转换现有 IP | 打开转换弹窗，账户分组/候选地址加载完成；选刚释放后变回 ephemeral 的 `203.0.113.100`，确认后列表 7→8，新 Reserved IP 保留 `web-prod-02` 绑定、无标签、RDNS 为空并自动进入详情；随后再次经 UI 释放，列表→7 | 通过 |
| 只读与 Linodes 只读 | `IP只读账号` 分组显示「只读」「写操作已禁用」，行内没有分配/改绑入口；详情中释放/标签保存按钮禁用并带原因。`Linode只读账号` 的分配/改绑按钮禁用，tooltip 说明缺 `linodes:read_write`；仍可写 IP 的账号正常可用 | 通过 |

### 4.2 Domain

| 场景 | 实际操作与证据 | 结果 |
|---|---|---|
| 新建主域 | 从「新增域名」进入全页工作台，填根域 `audit-ec8ed.example`、SOA 邮箱 `dns-audit@example.com`、描述；提交后自动进入详情，API 返回 id `482301`、状态 active、0 条业务记录 | 通过 |
| 新增根域 A 记录 | 打开记录编辑器；点击「从 Reserved IP 填入」→二级选择器选 `203.0.113.42`，目标输入框自动填入；主机记录输入 `@`；保存。API 记录 `name:""`、`target:"203.0.113.42"`、`ttl_sec:0`、`type:"A"`；列表显示 `@` 与「默认 · 24 小时」。另回读 Reserved IP 仍为未绑定，确认只填值未绑定 | 通过 |
| 编辑记录及锁定 | 编辑现有记录时 9 个类型卡全部 disabled；把目标改为 `203.0.113.43`、TTL 设置 `300` 保存；API 同 id 记录更新且 type 未变；再编辑把 TTL 改回 Default，API 回读 `ttl_sec:0` | 通过 |
| 域名设置 | 修改描述为 `Audit updated settings`、默认 TTL 0→300；右侧 diff 显示 2 项修改；保存后 API 回读生效。切换停用并保存时弹出二次确认，确认后 API `status:"disabled"`，A 记录仍保留 | 通过 |
| 区域文件 | 在已停用域名上打开区域文件 Tab，加载到只读 zone 文本（`$TTL 300`、5 条 NS、A 记录），「复制全部」「下载 .zone」可用 | 通过 |
| 克隆域名 | 对 disabled 源域执行克隆为 `clone-ec8ed.example`，API 生成 id `482302`；复制了 1 条业务 A 记录、5 条 NS，并复制 description/TTL；克隆状态仍为 disabled（见待确认项） | 通过 |
| 删除域名 | DangerDialog 初始禁用；输入完整克隆域名后启用并删除，API 列表 8→7；原始域也用同样流程删除，域名列表回到 6，未留测试数据 | 通过 |
| 只读域名 | `域名只读账号` 的分组显示「只读」「写操作已禁用」，行无编辑按钮；打开其域名详情后克隆/添加记录/编辑删除按钮全部禁用，并显示 `domains:read_only` 提示；新建工作台里该账号按钮 disabled。其他可写账号仍可正常新建 | 通过 |

### 4.3 未在本轮浏览器中独立覆盖的分支

- 未逐个录入 AAAA/CNAME/MX/TXT/NS/SRV/CAA/PTR 全部类型；这些由 `domains.test.js` 的字段校验测试覆盖。
- 未在 UI 提交 slave 创建、AXFR 导入、批量分页和 API 403/409/503 错误注入；本轮只打开了 master/slave/import 三个工作台检查布局。相关行为有自动化测试或作者历史验证记录，但不计入本轮独立 UI 通过数。
- 未对真实 Linode API 做新的写入或只读鉴权；成本、凭据与清理边界见第 1 节。

## 5. 全页面字体与样式审计

### 5.1 主页面：1600×1000，全部 18 页

以下为页面计算样式扫描，包含首屏及滚动后的全部可见 DOM（重复文本节点按 DOM 统计）；`文本字号` 是所有非空文本节点的字号档位。

| 页面 | 文本字号档位（px） | 档数 | 可交互元素继承字号（px） | H1 |
|---|---:|---:|---:|---:|
| 概览 | 12, 13, 14, 18, 24, 30 | 6 | 13–14 | 30 |
| 云主机 | 12, 13, 14, 24, 30 | 5 | 13–14 | 30 |
| 开机模板 | 12, 13, 14, 16, 18, 24, 30 | 7 | 13–14 | 30 |
| 负载均衡 | 12, 13, 14, 24, 30 | 5 | 13–14 | 30 |
| 块存储 | 12, 13, 14, 24, 30 | 5 | 13–14 | 30 |
| Kubernetes | 12, 13, 14, 24, 30 | 5 | 13–14 | 30 |
| 镜像 | 12, 13, 14, 24, 30 | 5 | 13–14 | 30 |
| 凭据 | 12, 13, 14, 16, 24, 30 | 6 | 12–14（12 为图标式多选按钮，不承载可见文字） | 30 |
| VPC | 12, 13, 14, 24, 30 | 5 | 13–14 | 30 |
| 防火墙 | 12, 13, 14, 24, 30 | 5 | 13–14 | 30 |
| **Reserved IP** | **12, 13, 14, 24, 30** | **5** | **13–14** | **30** |
| **域名** | **12, 13, 14, 24, 30** | **5** | **12–14（存在可见 12px 链接，见 P1-1）** | **30** |
| 置放群组 | 12, 13, 14, 24, 30 | 5 | 13–14 | 30 |
| 操作日志 | 12, 13, 14, 24, 30 | 5 | 13–14 | 30 |
| 维护日志 | 12, 13, 14, 24, 30 | 5 | 13–14 | 30 |
| 支持工单 | 12, 13, 14, 18, 24, 30 | 6 | 13–14 | 30 |
| 历史账单 | 12, 13, 14, 24, 30 | 5 | 13–14 | 30 |
| 流量使用 | 12, 13, 14, 20, 24, 30 | 6 | 13–14 | 30 |

结论：

- **全站正文字号下限成立**：18 页均未发现可见文本 `<12px`；`body` 均为 `14px`，H1 均为 `30px`。
- 新页面整体沿用统一体系，主视图没有另起一套 8–11px 的静态稿字号；Reserved IP 主列表未发现 12px 可交互文字。
- `domains.css` 167 处、`reserved-ips.css` 104 处字号/字体声明全部引用 `--fs-*` / `--lh-*`，源码中没有写死字号；但 Token 使用正确不代表语义映射正确，P1-1 就是把 caption(12) 用在了按钮/链接上。
- 既有页面在 1600 的 `boot`、`vpcs`、`tickets` 中有显式设计的两行省略/单行省略（模板简介、VPC 长网段摘要、工单消息摘要）仍被扫描识别为 overflow；属于有意截断，不作为新缺陷。

### 5.2 响应式与布局

| 视口 | 结果 |
|---|---|
| `1600×1000` | 全部 18 页 `documentElement.scrollWidth == clientWidth == 1600`，无整页横向滚动 |
| `1366×768` | 18 页无整页横向溢出；仅既有 boot 模板摘要、maintenance 原因等有意省略；新两页无主布局溢出 |
| `1280×800` | 18 页无整页横向溢出；Reserved IP、Domain 主视图均正常；Domain 仍有 P1-1 的 12px 控件 |
| `1100×800` | 新两页主视图无溢出；但既有顶栏在部分页面出现溢出，见 P2-3 |

补充：在 `1100×800` 打开 Reserved IP 的保留弹窗、分配弹窗、释放确认，以及 Domain 的 master/slave/AXFR 工作台、记录编辑、Reserved IP 选择器、设置/区域文件、克隆/删除弹窗，均无整页横向滚动；带 `overflow-x:auto` 的宽表正常在容器内滚动。

### 5.3 Reserved IP 弹窗/详情的样式缺陷

在 1600×1000、全新 Mock 数据（3 个可写账号）下对保留新地址弹窗进行全 DOM 扫描：

| 元素 | 计算/测量 | 结果 |
|---|---|---|
| `.rsv-suggest` 标签建议按钮（8 个） | 字体 `12px / 18px`，高 24px，`<button>` 可点击 | **低于交互文字 13px 下限（P1-1）** |
| `.rsv-acct-copy small` 账号邮箱 | 3 个账号均出现横向 ellipsis：`lumen-pr@example.com` 需要约 136px，实际内容宽 100px，差 34–38px | 邮箱域名不可见；元素无 title，无法悬停查看完整值（P2-1） |
| `.rp-tile-sub` 区域副标题（东京） | 文本需 `ap-northeast`，容器约 132px，实际内容宽 138px，差 6px 截断为 `东京都 · ap-northea…` | 区域代码后缀被省略（P2-1） |
| `.rp-country` 国家徽标 | CSS `height:16px`，但 `font-size:12px; line-height:18px`，且 `overflow:hidden`；scrollHeight 比 clientHeight 多 3px | 文字行盒被裁切，换字体/缩放时有削字风险（P2-1） |
| `.rsv-lright .mono` 可分配 Linode 的公网 IP | 经真实流程「新建→分配 web-prod-02→释放」后，web-prod-02 有两个 ephemeral 公网 IP；分配弹窗里 `172.104.88.22、203.0.113.100` 被 `max-width:180px;text-overflow:ellipsis` 截掉 17px | 第二个公网 IP 不可见、无完整值入口（P2-2） |

转换弹窗、未绑定/已绑定详情、RDNS、标签、释放 DangerDialog、只读详情在 1600 未发现额外字号或裁切问题。

### 5.4 Domain 页面与弹窗

| 状态 | 结果 |
|---|---|
| 列表 | 文本字号 12/13/14/24/30；无 `<12px` 文本；无裁切。唯一低于 13 的可点击元素为 `a.dom-nsguide`「NS 指引」= 12px |
| 解析记录详情 | 业务记录筛选按钮 `.dom-rchip`（全部/A/AAAA/CNAME/MX/TXT/SRV/CAA）全部为 `12px`；列表页 `.dom-fchip` 同类筛选项是 `13px`，同模块不一致 |
| 新建主域 / 从域 / AXFR 导入工作台 | 无整页溢出、无裁切；输入控件 14px，主按钮 14px；但背景列表的 NS 指引链接问题仍在，AXFR 折叠触发行内「配置白名单」文字规则 `.dom-axfr-link` 也是 12px |
| 添加/编辑记录弹窗 | 9 类记录卡、输入、TTL 下拉、两个底部按钮清晰；无裁切/溢出；编辑时类型卡全部禁用；无额外字号问题（底层详情筛选按钮仍计入 P1-1） |
| Reserved IP 选择器（二级弹窗） | 可打开，目标卡正常；填入后不触发绑定；无溢出 |
| 设置 / 区域文件 / 克隆 / 删除弹窗 | 均无 `<12px` 文本、无裁切；删除确认在输入完整域名前禁用 |
| 只读账号详情 | 写操作按钮禁用且原因清晰，无溢出 |

## 6. 问题清单（按优先级）

### P1-1（已修复）　新页面仍有多处可交互文字为 12px，不符合统一排版约定

**复现**：

- 打开 `?tab=domains`：页头 NS 提示条右侧 `a.dom-nsguide`「NS 指引」计算字号 **12px**；`web/domains.css:36` 明确用 `var(--fs-caption)`。
- 打开任意域名详情：记录类型筛选 `button.dom-rchip`（全部、A、AAAA、CNAME、MX、TXT、SRV、CAA）计算字号 **12px**；`web/domains.css:102` 用 caption token。同页列表筛选 `.dom-fchip` 是 13px。
- 打开 Reserved IP「保留 IPv4 地址」弹窗并滚动到标签区：8 个 `.rsv-suggest` 建议标签全部 **12px / 高 24px**；`web/reserved-ips.css:151` 用 caption token。
- AXFR 高级区的「配置白名单」文字（`.dom-axfr-link`，`web/domains.css:435`）也是 12px。

**影响**：12px 用于元数据/说明是合理的，但这些是按钮/链接，直接违背全站约定的“可交互文字 >=13px”；两个新增页面均已出现，说明是系统性的角色映射遗漏，不是单点偶发。

**建议**：将上述交互角色改为 `--fs-label`（13px，紧凑控件）或 `--fs-control`（14px，主控件），并同步检查对应高度/点击区；纯统计数量后缀仍可保持 caption。修复后把 `dom-nsguide`、`dom-rchip`、`rsv-suggest` 加入浏览器回归的交互字号断言。

### P1-2（已修复）　分配 Reserved IP 时默认选中第一台 Linode，确认按钮即可提交

**复现**：对于新建的未绑定 IP `203.0.113.100`，打开「分配到 Linode」后，API 列表刚加载完成即出现：

- 第一张卡 `web-prod-01`（#101）自动带 `.on`；
- 「分配地址」按钮 `disabled=false`；
- 用户没有点击任何目标，直接点一次按钮就会向 #101 发起分配。

**代码证据**：`web/views/reserved-ips.js:1612–1615` 的 `watch(assignTargets, ...)` 在旧选择不在列表时执行 `assign.selectedId = list[0].id`。而 `openAssign` 初始把它设为 `null`，所以加载完成又自动选中了第一项。

**影响**：这是写操作，选错主机会让地址入口切到非预期主机；当前界面却不需要任何显式的目标选择动作。虽然本轮按规范点击 `web-prod-02` 后功能正确，但默认值放大了误操作风险。

**建议**：未绑定时初始 `selectedId=null` 并保持确认按钮禁用；只有用户点击目标卡（或键盘明确确认）才启用。若一定要预选，应至少显示“推荐/上次使用”并增加二次确认；本审计只记录，未改代码。

### P2-1（已修复）　Reserve IP 弹窗在 1600 宽度下仍截断账号邮箱、区域副标题并裁切国家徽标

**证据**：`.rsv-acct-copy small` 在 3 个默认账号上就因 100px 内容宽而省略域名；`.rp-tile-sub` 东京副标题截掉 `ap-northeast` 末尾；`.rp-country` 固定高度 16px 小于 12px 字体产生的 18px 行盒，产生 3px 纵向 overflow。对应 `web/reserved-ips.css:132,151` 与 `web/region-picker.css:52,55`。

**影响**：账号邮箱/区域代码是选择错误成本较高的信息，却被省略且没有 title/详情入口；国家徽标虽当前仍可读，行盒裁切是样式缺陷。不是阻断流程，但不符合“完整可读”的验收目标。

**建议**：减少三列账号卡的固定内宽或改为两列/自动换行，给账号邮箱完整展示或 title；区域副标题允许换行或扩宽；`.rp-country` 高度至少 18–20px 或改 `min-height`。复测 1600/1280/1100。

### P2-2（已修复）　Linode 有多于一个公网 IPv4 时，分配弹窗右侧列表被固定宽度省略

**复现**：通过正常 UI 流程「保留（或转换）203.0.113.100 → 分配到 web-prod-02 → 释放」后，203.0.113.100 按文档变为仍附着在 web-prod-02 的临时公网 IP，因此该主机同时拥有 `172.104.88.22` 与 `203.0.113.100`（合法的真实 API 状态）。重新打开任意地址的分配弹窗，web-prod-02 的当前公网 IP 文本被 `max-width:180px; overflow:hidden; text-overflow:ellipsis` 截断 17px（`web/reserved-ips.css:250–252`）。

**影响**：用户无法在选主机时看到完整公网 IP 清单；该问题只有多公网 IP 状态才暴露，容易被单 IP 的 Mock 常规数据漏掉。

**建议**：允许 `.rsv-lright .mono` 换行/多行，或对列表增加 title/展开查看，不要用省略号隐藏地址；把“目标拥有多个公网 IPv4”加入 UI 回归数据。

### P2-3（已修复）　1100px 宽度下既有页面仍有顶栏/模板卡溢出（非新增两页引入）

**实测**：

- `1100×800` 的概览、云主机、块存储页：`.lum-nav` 的 `scrollWidth > clientWidth`（概览约 533 vs 493，超出 40px），顶栏导航内容被裁切。
- 概览页部分支持工单/账号文案也有裁切；开机模板页多张 `.tpl` 卡片的标题/摘要/用量出现更多截断。
- 同一宽度下 **Reserved IP 与 Domain 主页面没有整页横向溢出或顶栏溢出**；`1366`、`1280` 全部 18 页也无整页横向溢出。

**判断**：这是既有页面的窄屏回归，不是新增功能引起；如果产品验收只要求 ≥1280 主页面，可降为观察项。如果 1100 也属于支持范围，应列入后续修复，与新增功能验收分开记录。

### P3-1（已处理：补充明确提示）　从已停用的域名克隆出的新域名也处于 disabled（行为待产品确认）

**实测**：把 `audit-ec8ed.example`（active）在设置里停用为 disabled 后克隆出 `clone-ec8ed.example`。克隆 API 回读：

- `status:"disabled"`；
- `description:"Audit updated settings"`、`ttl_sec:300`；
- 1 条业务 A 记录与 5 条 NS 均被复制。

克隆弹窗文案写明“标签、描述、SOA 等元数据是否随克隆复制，以创建响应回读为准”，但没有明确说明**停用状态会被复制**。如果用户把克隆当作“新建一个可用的副本”，可能还要手工启用；如果产品定义就是完整复制（包含状态），则属于预期。**这是待确认行为，不是已确认的功能错误。**

**建议**：在克隆弹窗/结果页明确提示“源域名为停用时，新域名也会停用，需手动启用”，或在创建后回读时高亮该状态；增加对应单测/UI 测试锁定预期。

### 非缺陷说明

Reserved IP 列表、已绑定详情、转换后详情，以及 Domain 记录列表/设置/zone/克隆/删除弹窗没有发现超出上述清单的字体或裁切问题。全站 `boot` 模板卡摘要、VPC 长网段摘要、工单摘要的省略号/类 clamp 属于有意截断，未列为本次新功能缺陷。`rsv-acct-copy small`、`rp-tile-sub` 的 CSS 本身也是显式 ellipsis，但漏掉的信息见 P2-1，仍建议优化或提供完整查看入口。

## 7. 建议修复顺序与复验清单

1. **先修 P1-2（分配默认选中）**：改为显式选择、禁用确认，复验未选目标时不能提交；这是唯一涉及写操作安全的交互问题。
2. **再修 P1-1（交互字号）**：`.dom-nsguide`、`.dom-rchip`、`.rsv-suggest`（及 AXFR 链接文字）统一 13/14px；复验新增页面无 12px 可点击文字。
3. **修 P2-1/P2-2（Reserve IP 信息截断）**：扩大/换行或提供完整查看入口；加入多公网 IP 的主机数据；复验 1600/1280/1100 弹窗。
4. **确认 P3-1（disabled clone 状态）并补文案/断言**。
5. **另行处理 P2-3（1100 既有顶栏）**，避免与新增功能验收混淆。

修复后重跑：

- 完整自动化测试（目标仍为 130+ 全通过）；
- 本报告第 4 节两条浏览器主链 + 只读权限场景；
- 1600/1366/1280/1100 的 18 页扫描，重点断言新页面交互文字 >=13px、无整页横向溢出；
- Reserved 弹窗在 3 账号与 6 账号、多公网 IP 主机状态下的全 DOM 裁切检查。

## 8. 附件与证据位置

- 本轮自动化原始输出：`%TEMP%\linode-rd-audit\automated-tests.log`（运行期临时文件，不在仓库）
- 本轮浏览器结果：`%TEMP%\linode-rd-audit\tabs-all.json`、`layout-*.json`、`dialog-tour.json`、`audit-reserved-dialogs.json`、`audit-domains-ui.json`、`shots\*.png`（临时文件，不在仓库）
- 仓库内作者提供的新功能界面截图：`docs/screenshots/46-reserved-ips-list.png` 至 `59-domain-readonly.png`
- 仓库内作者提供的界面验证记录：`docs/verification/reserved-ip-domain-ui-results.json`

## 9. 修复记录与复验（2026-12-26 后续更新）

### 9.1 已实施的修复

| 问题 | 修复内容 | 涉及位置 |
|---|---|---|
| P1-1 交互字号 12px | Domain 的 NS 指引链接、记录类型筛选按钮、AXFR 折叠行内「配置白名单」改用 `--fs-label`（13px）；记录筛选按钮高度 27→30px。Reserved IP 的标签建议按钮改为 13px、高 24→28px。 | `web/domains.css:36,102,435`；`web/reserved-ips.css:151` |
| P1-2 分配默认选中 | `watch(assignTargets)` 不再用 `list[0]` 填充空选择，只清除已经失效的旧选择。打开弹窗时 `selectedId=null`，目标列表加载完后仍无选中，主按钮 `:disabled` 生效。 | `web/views/reserved-ips.js:1612–1618`（目标判断逻辑） |
| P2-1 Reserve 弹窗截断 | 保留弹窗宽度 940→1060px；账号邮箱取消省略、允许换行并提供 `title`；区域副标题允许换行；国家徽标用 `min-height:18px` 容纳 12px 行盒；区域卡内边距/间距略收紧。 | `web/views/reserved-ips.js:357,375`；`web/reserved-ips.css:132`；`web/region-picker.css:45,52,55` |
| P2-2 多公网 IP 被省略 | 分配卡右侧 `max-width` 180→240px；公网 IP 文取消 `nowrap + overflow:hidden + ellipsis`，改为右对齐、任意点换行，显示完整地址。 | `web/reserved-ips.css:250,252` |
| P2-3 1100px 既有页面溢出 | ≤1165px 隐藏装饰性 `CONSOLE` 徽标并让导航不收缩，保留全部导航项和动作；≤1180px 概览账号卡改两列、修复对应行列分隔线，支持工单说明允许换行；开机模板库改三列，描述、配方元数据可换行，页脚 `usage/tools` 不收缩并允许折行。 | `web/lumen.css:715–728`；`web/boot.css:432–441` |
| P3-1 disabled 克隆未说明 | 不改后端「保留 disabled」响应语义，补齐 UI 告知：源已停用时克隆弹窗出现橙色 warning note；创建响应 `status === 'disabled'` 时成功 toast 改为警告色并提示去详情启用。 | `web/views/domains.js:978,1800–1808` |

P1-1 同时新增了静态回归守卫 `test/ui-regression.test.js`（4 个测试）：检查四个紧凑交互选择器使用 label token；Reserve 弹窗关键信息规则不可用 ellipsis；assign watcher 不自动选 `list[0]`；disabled 克隆提示在模板和结果 toast 中都存在。`package.json` 的完整 `test` 清单已加入该文件，README 的自动化/克隆说明同步更新。

### 9.2 修复后的自动化结果

```text
tests 134 / pass 134 / fail 0 / skipped 0
```

- 测试文件 25 个（新增 `test/ui-regression.test.js` 后总数）；全部通过，最近一次耗时 12.2 秒。
- 原 130 项全部通过，新增 4 项 UI 回归全部通过；`typography.test.js` 仍通过（所有字体仍只引用 Token）。
- 修改文件：`web/domains.css`、`web/reserved-ips.css`、`web/region-picker.css`、`web/views/reserved-ips.js`、`web/views/domains.js`、`web/lumen.css`、`web/boot.css`、`package.json`、`test/ui-regression.test.js`、`README.md` 及本报告。

### 9.3 修复后的浏览器实测

#### Reserved IP

- **分配安全**：在 1600×1000 打开未绑定 `203.0.113.42` 的分配弹窗，11 张候选卡加载完成后 `selected=0`，右侧「新绑定」显示「请选择 Linode」，`分配地址` 按钮 `disabled=true`。点击 `web-prod-02` 后 `selected=1`、按钮才启用。之前真实操作「选择 web-prod-02 后提交」也再次走通。证据：`shots/fix-assign-no-default.png`（本轮临时目录）。
- **多公网 IPv4**：再次走「新建保留→分配到 web-prod-02→RDNS→标签→释放→转换→释放」后，web-prod-02 显示 `172.104.88.22、203.0.113.100` 两个公网 IP；分配弹窗该文本 `clientWidth=197, scrollWidth=197, height=18`，完整显示，无 ellipsis。`audit-reserved-dialogs.mjs` 对保留、转换、分配、释放全部弹窗在 1600 的 `clippedCount` 均为 0。证据：`shots/fix-assign-multi-ip.png`、`shots/reserve-modal-initial.png`。
- **保留弹窗**：弹窗实际宽 1060px；在 6 个测试账号下，所有账号邮箱 `scrollWidth/clientWidth` 相等（无截断；只读账号的长邮箱会完整折为两行），区域副标题 `东京都 · ap-northeast` 宽 178/178，国家徽标高度 22 可容纳行盒；没有低字号标签建议（13px）。全 DOM 扫描 `clippedCount=0, lowControls=[]`。
- **生命周期回归**：在修复后重新完成新建保留（带标签、自动详情）、分配 web-prod-02、RDNS 保存、标签整组追加、错误/正确释放守卫、释放后转换、再次释放清理；API 回读结果均正确。1100×800 复扫新增弹窗无违规（文档全 DOM 中仅底层列表原有长 RDNS 的单行省略，不属于弹窗）。

#### Domain

- **Typography**：1600×1000 全 18 页扫描结果中，`domains` 与 `reservedips` 的交互字号均变为 `minInt=13, maxInt=14`（修复前 domains 含12）；两者 `textBelow12Pct=0`。`audit-domains-ui-full.mjs` 在 1600 的 list、master/slave/import、detail、记录编辑、Reserved IP picker、settings、zone、clone、delete 全部 `lowControls=[]`；1100 seeded 复扫同样 `lowControls=[]`。证据：`shots/fix-domain-records-1600.png`（筛选 chip 已为 13px）。
- **功能回归**：修复后再次通过新建主域 `audit-gtbdx.example`（id 482301）、从 Reserved IP 填入并保存 A 记录、编辑目标与 TTL、恢复 Default TTL、修改描述和默认 TTL、二次确认停用、区域文件读取、克隆、输入完整域名删除克隆与原域；最终 `/api/domains` 回到 6 条。测试过程中使用的临时 Mock 状态已重置，没有写入仓库数据。
- **disabled 克隆告警**：源 `audit-gtbdx.example` 停用后打开克隆，弹窗 `.dom-clonewarn` 可见并显示「源域名当前已停用：克隆会保留停用状态，新域名创建后需在详情中手动启用，才会重新渲染解析记录。」；创建 `clone-gtbdx.example` 后 toast class 为 warn，文字「域名已克隆，但仍为停用 … 已保留停用状态，请在详情中启用」。API 回读新域名仍 `status:"disabled"`、1 条业务记录、5 条 NS、TTL 300，说明文案与实际一致。证据：`shots/fix-clone-disabled-warning.png`、`shots/fix-clone-disabled-toast.png`。

#### 全站与窄屏

- `1600×1000` 重扫全部 18 页：可见文本仍无 `<12px`；Reserved IP 与 Domain `lowText=0, lowControls=0, clipped=0`。其他页面仅保留原报告已确认为既有设计省略的 boot 模板描述摘要、VPC 长摘要、tickets 消息 clamp；Reserved/Domain 无回归。
- `1100×800` 重新扫描全部 18 页：**18 页均 `docW=clientW=1100`、`lowText=0`、`lowControls=0`、`topbarSW=topbarW=1100`、`topKids=[]`**。新页面无整页/顶栏溢出。概览账号文案和 8 张开机模板卡不再被裁切；开机模板从四列变三列、卡片从 246px 扩至332px，描述/配方允许换行、usage 完整显示。`shots/fix-overview-1100.png`、`shots/fix-boot-1100.png` 显示布局正常。仅 maintenance 的 `.reason` 仍按原设计单行省略且带 `title`（原有、含完整值入口）。
- `1366×768`、`1280×800` 重扫：18 页无整页横向溢出、无低于下限的交互/文本字号、无顶栏溢出；boot 模板/ maintenance 的既有单行省略保持原样（非 1100 新增问题）。

### 9.4 仍保留的边界

- 本轮仍为本地 Mock + 面板 + 真实 Chrome 的端到端验证，未调用真实 Linode 云 API，也未产生真实费用。P3-1 的修复是**明确告知已观察到的 Mock/实际 API 回读语义**，不改变后端克隆出的状态；若产品决定 disabled 源域克隆必须自动变为 active，需要另行调整后端与真实 API 契约测试。
- 既有 `boot` 四列桌面布局（≥1181px）和 maintenance 行中的单行省略按原报告约定视为既有设计；1100 以下新增问题已修复。46–59 截图是首次审查时的界面，修复后外观以本轮证据为准。
