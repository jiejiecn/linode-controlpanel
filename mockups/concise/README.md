# LUMEN CONCISE · 简版 Lumen 设计提案

保留 LUMEN 的气质，只把信息层级调轻：**更少的常驻容器、更短的提示、更多按需展开**。本轮挑选 4 个核心页面，在同一份演示数据、同一 `1600 × 1000` 视口下给出修改前后对照。

> 本目录是静态设计稿与对照图，**未修改生产代码或线上页面**。落地范围需另行确认。

## 先看这三个

| 打开 | 用途 |
|---|---|
| [index.html](index.html) | **互动对照画廊**：4 个页签 + 可拖动的前后对比线，直接在同一画布上看差别 |
| [00-design-board.png](00-design-board.png) | **设计总览板**：四屏 before / after、设计原则、色板与整体文字量变化 |
| [compare-01-overview.png](compare-01-overview.png) 等 | **单屏完整对照长图**：`2480 × 1080`，适合放大评审或转发 |

## 四个核心页面

| # | 页面 | 修改前 | 简版怎么改 | 可见文字量* |
|---|---|---|---|---|
| 01 | 概览 | 4 张指标卡 + 整块工单面板 + 3 张各含 9 项数字的账号卡 + 说明脚注 | 一条「需要留意」+ 一条三数字摘要带 + 3 行账号；主要资源只露云主机 / vCPU / 内存，其余收进「全部资源」 | 1,079 → 425，**−60.6%** |
| 02 | 云主机 | 4 张统计卡 + 3 组账号表 + 每行 7 列与 3 个动作图标，K8s 节点混在列表里 | 标题后一行状态；默认只列 11 台独立实例，13 台 Kubernetes 节点单独成组、默认收起；每行只保留扫视必需列与 2 个动作 | 2,238 → 728，**−67.5%** |
| 03 | Kubernetes 集群 | 顶部重复集群信息 + 双重 IP 的拓扑 + 每节点 Ready 文案 + 3 组环图与九条图例 | 集群状态并进标题行；节点只留名称与状态点，IP / 完整状态退到悬停和节点详情；三组环图改为三条同色系堆叠条 | 914 → 603，**−34.0%** |
| 04 | 历史账单 | 4 张指标卡 + 每根柱子都标数 + 三组图例 + 带三行脚注的明细表 | 四张卡并成一条摘要带；账号筛选兼作图表图例；常驻只标 12 月与本期；去掉脚注，细节交给颜色深浅和悬停 | 951 → 607，**−36.2%** |
| | **四屏合计** | | | 5,182 → 2,363，**−54.4%** |

\* 统计口径：用 Chrome 读取实际渲染后的 `document.body.innerText`，去掉全部空白后计字符数，含公共顶栏；修改前取自运行中的 LUMEN（3 个演示账号），修改后取自本目录的静态原稿。明细见 [assets/text-metrics.json](assets/text-metrics.json)。原始表格的每行列数、数据条数或月份列数不变，因此表格行数可能不降反持平；减少的是重复标签、解释和装饰性文案。

## 设计原则

1. **少一层容器** — 一张卡能说完的事，不再拆成四张 KPI 卡和一块面板。概览摘要、账单摘要都是把多个指标放回同一条玻璃带。
2. **少一句解释** — 说明、图例与脚注只在真的需要时出现。去掉「最终以账单为准」「颜色越深表示…」「自动伸缩最多可扩至 5 台」这类常驻文字，改成 title、悬停或就地展开。
3. **晚一步展示** — IP、完整资源、镜像 / 创建时间、重启与销毁等低频信息不和无异常时的主任务抢位置。默认视图先回答：现在是否正常、哪里需要我、下一步点哪里。
4. **保留同一束光** — 不换品牌语言：雾面玻璃底、`#14291f` 深墨绿、`#ff5c29` 信号橙、`#6c95af` 钢蓝、药丸导航、Instrument Sans / Noto Sans SC / Geist Mono 全部沿用。变的是层级、密度和节奏。

### 视觉上的具体动作

- 顶栏保持原样（当前 LUMEN 的 8 个一级入口 / 4 个二级菜单），只作为识别锚点；四个页面的顶栏高亮项与真实页面一致。
- 内容区左右边距从约 `34px` 放宽到 `56px`，标题下的长说明句改为**标题旁的一行状态**，减少「页眉本身又是一段话」。
- 玻璃卡统一为更轻的描边和阴影；强调色只给真正需要注意或可操作的地方（已超额流量、启动中节点、危险操作）。
- 文本字号没有为了「显得简洁」整体缩小；改变的是**同时出现的信息种类与数量**。图表轴、辅助说明适当降到安静一级，正文与可操作项保持清晰。

## 修改前后逐屏看

### 01 概览 · 先看结论，再看明细

- 当前：四张并排指标卡（账号 / 云主机 / 待付账单 / 本月流量）、整块支持工单面板（待处理 / 处理中 / 已关闭 / 最近工单）、三张账号大卡（每张 9 项资源数字）以及底部说明。
- 简版：只有**一条「2 项需要留意」**出现真正异常（海外业务流量超出、2 条工单待处理）；一条**三数字摘要带**呈现待付账单、本月流量、云主机状态；三行账号默认只露账单、流量、云主机 / vCPU / 内存，完整 9 项进「全部资源」。
- 修改前：[01-overview-before.png](01-overview-before.png) · 简版：[01-overview-after.png](01-overview-after.png) / [HTML 原稿](01-overview-after.html) · 对照长图：[compare-01-overview.png](compare-01-overview.png)

### 02 云主机 · 把 24 行，变成 11 行 + 一个收纳层

- 当前：顶部四张统计卡（云主机 / 运行中 / 已关机 / 块存储）；按账号拆成三组表，每行 7 列 + 开关机 / 重启 / 删除三个圆形图标，K8s 节点与独立实例混排。
- 简版：标题后一行 `24 台 · 20 运行中 · 1 台转换中`；列表顶部以 `独立实例 11` / `Kubernetes 节点 13` 两个页签分区，K8s 节点默认收起，展开后仍可操作；每行保留名称、状态、规格、地域、IPv4、账号，动作只露开关机与「更多」。
- 修改前：[02-instances-before.png](02-instances-before.png) · 简版：[02-instances-after.png](02-instances-after.png) / [HTML 原稿](02-instances-after.html) · 对照长图：[compare-02-instances.png](compare-02-instances.png)

### 03 Kubernetes 集群 · 拓扑只回答「在哪里」

- 当前：大号集群信息卡又重复一次集群名；三个节点池里每个节点有两行 IP 和 `Ready` 胶囊；右侧三组环形图 + 每条腿上的名称、数量、百分比，再加 3 行元信息。
- 简版：集群版本、控制平面高可用和「1 个节点启动中」收进标题行；节点池卡片只展示节点名与状态点（状态点颜色 + 启动中胶囊），节点 IP 与完整状态放在 title / 节点详情；右侧资源分布用三条堆叠条，保留节点 / vCPU / 内存总量与每个池的数值，三组环图与九条图例退场。
- 修改前：[03-kubernetes-before.png](03-kubernetes-before.png) · 简版：[03-kubernetes-after.png](03-kubernetes-after.png) / [HTML 原稿](03-kubernetes-after.html) · 对照长图：[compare-03-kubernetes.png](compare-03-kubernetes.png)

### 04 历史账单 · 一个重点，一条趋势，一张明细

- 当前：四张带三重账号拆分的指标卡；筛选标签里又重复一遍合计；图表每根柱子顶上都写金额，上方图例与下方表格占用大量文字；明细表下有三行解释。
- 简版：一条摘要带以 12 个月合计为主角，月均、最近一期环比、本期未出账作为副指标；账号筛选就是图例；柱子只在 12 月与本期常驻标数，其他悬停给出账号拆分与合计；明细表保留 12 个月 × 3 个账号、本期未出账与合计，热度着色沿用，三行脚注移除。
- 修改前：[04-billing-before.png](04-billing-before.png) · 简版：[04-billing-after.png](04-billing-after.png) / [HTML 原稿](04-billing-after.html) · 对照长图：[compare-04-billing.png](compare-04-billing.png)

## 对照图与目录

```text
index.html / gallery.css / gallery.js        可拖动的前后对照画廊（无外部依赖）
00-design-board.html / .png                  四屏设计总览板（2400 × 1780）
compare-01-overview.html / .png              概览对照长图（2480 × 1080）
compare-02-instances.html / .png             云主机对照长图
compare-03-kubernetes.html / .png            Kubernetes 集群对照长图
compare-04-billing.html / .png               历史账单对照长图
01..04-*-before.png                          修改前：真实运行的 LUMEN 截图（1600 × 1000）
01..04-*-after.html / .png                   简版原稿与截图（1600 × 1000）
concise.css / topbar.css / chrome.js         简版原稿共用样式、顶栏与图标
billing.js                                   账单原稿的柱图 / 热力表渲染（演示数据）
board.css / build_boards.py                  对照板的样式与生成脚本
fonts/ / fonts.css                           本地 Instrument Sans / Geist Mono 及许可
assets/before/                               原始修改前截图
assets/mock-api-baseline.mjs                 本次对照使用的 mock API 快照（commit d4f0501；24 台云主机、3 个账号）
assets/text-metrics.json                     修改前后可见文字量统计
assets/verification.json                     画廊交互 / 页面边界 / 资源检查结果
capture-before.mjs                           从运行中的本地 LUMEN 抓修改前截图
measure-text.mjs                             计算修改前后可见文字量
render.py                                    Chrome / Edge headless 渲染 PNG
verify.mjs                                   画廊拖动、页签、链接与页面边界检查
```

## 重新生成（可选）

环境：Windows、Chrome 或 Edge、Python 3 + Pillow、Node 18+。演示数据与截图时间都取自 2026-12 的本地 mock 数据，**不是真实账号数据**。修改前截图与文字量统计固定使用 `assets/mock-api-baseline.mjs` 这份快照（commit `d4f0501` 的 `test/mock-api.js`，24 台云主机版本），这样工作区里后续的 mock 数据改动不会改变对照基线。

1. 在 `mockups/concise` 目录准备 mock 数据并启动本地面板（两个终端需要同一组环境变量）：

   ```powershell
   $tmp = Join-Path $env:TEMP 'lumen-concise-capture'
   New-Item -ItemType Directory -Force $tmp | Out-Null
   Copy-Item ..\..\test\demo-accounts.json "$tmp\tokens.json" -Force
   $env:LINODE_API_URL='http://127.0.0.1:18999'
   $env:DATA_FILE="$tmp\tokens.json"; $env:AUTH_FILE="$tmp\auth.json"
   $env:PORT='18080'
   node assets/mock-api-baseline.mjs   # 终端 A：在 mockups/concise
   cd ..\..                           # 终端 B：进入 linode-lumen 根目录
   node server/index.js
   ```

   若 `$tmp\auth.json` 尚不存在，先在 `http://127.0.0.1:18080/login.html` 初始化本机管理员 `admin` / `ConcisePass#2026`，或向 `POST /api/auth/setup` 提交 `{ "username": "admin", "password": "ConcisePass#2026" }`。也可以按项目根目录 README 用 `PANEL_USER` / `PANEL_PASSWORD` 环境变量启动；只要脚本中的演示登录有效即可。两个终端都要设置同一组 `LINODE_API_URL` / `DATA_FILE` / `AUTH_FILE` / `PORT`，其中 `DATA_FILE`、`AUTH_FILE` 为上面的绝对路径。

2. 在本目录执行：

   ```powershell
   node capture-before.mjs assets/before   # 重新抓 4 张修改前截图（含顶栏，等待完整加载）
   node measure-text.mjs                   # 更新 assets/text-metrics.json
   python build_boards.py                  # 生成 4 张对照板 + 设计总览 HTML
   python render.py                        # 生成全部 1600×1000 原稿与对照板 PNG
   node verify.mjs                         # 交互 / 边界 / 资源检查
   ```

   `capture-before.mjs` 与 `measure-text.mjs` 写死了本机 `127.0.0.1:18080` 和上面的演示登录；换环境时改脚本顶部的 `APP` 与登录体即可。修改前截图中的时间为实际抓取时刻，修改后原稿显示固定示意时间 `01:50`；两者内容取同一份 mock 快照。

## 范围与边界

- 只交付设计稿、对照图、可拖动画廊与静态原稿；没有把 CSS / HTML 写回 `web/`，也没有更改路由、接口、数据或计费口径。
- 画廊的页签切换、拖动对比线、键盘方向键是真实可用的；四张简版原稿本身是**展示用静态页面**。「全部资源」「调整」「更多」等展开 / 点击态用视觉提示表达，交互留给落地阶段实现。
- 简版里使用的资源数、账单、节点池与账号状态均与修改前截图同一份 mock 演示数据；`保留 9 项资源、13 台 K8s 节点可展开、IP 可在悬停 / 详情查看` 是提案中的渐进展示约定，不代表已实现。
- 修改前截图使用当前 LUMEN 的新版导航与上面的 mock 快照数据（不是根目录 `docs/screenshots` 中较早的历史截图）。工作区中其他并行改动过的 mock 数据（例如后来新增的 staging worker）不在本对照范围内。
