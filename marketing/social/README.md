# Linode Console · LUMEN 社交媒体功能图

7 张可直接发布的竖版功能图，统一为 **1080 × 1350 px（4:5）PNG**，适合 Instagram、LinkedIn、微博等图文轮播；发布顺序按 `01` → `07`。

| 顺序 | 文件 | 功能 | 画面重点 |
|---|---|---|---|
| 01 | `export/01-overview.png` | 概览 | 多账号资源、待付账单、流量与工单状态汇总 |
| 02 | `export/02-lke.png` | LKE | 集群拓扑、节点池、版本与运行状态 |
| 03 | `export/03-billing.png` | 账单 | 12 个月趋势、分账号对比、费用构成 |
| 04 | `export/04-transfer.png` | 流量 | 多账号流量池、月底预测、超额费用 |
| 05 | `export/05-tickets.png` | 工单 | 多账号工单聚合、会话与站内回复 |
| 06 | `export/06-accounts.png` | 多账户管理 | 账号与 Token 尾号、逐项接口权限、添加与更新 |
| 07 | `export/07-events.png` | 操作日志 | 跨账号事件时间线、7 / 30 / 90 天筛选、类别筛选 |

`series-preview.png` 是七张图的总览，仅供预览，不用于发布。

## 设计说明

- 沿用 LUMEN 的雾白玻璃、墨绿文字、信号橙强调色，以及 Instrument Sans + Noto Sans SC + Geist Mono 字体组合。
- 每张图包含：统一品牌栏、功能编号、主标题、两行功能说明、三个能力标签、真实界面截图、轮播进度。
- 截图来自 `linode-lumen` 真实前端与项目自带 Mock API，图中没有真实账号数据；页脚也标注了“界面数据来自演示环境”。

## 配文参考

**短版**

> 一个界面，管好多个 Linode 账号。
> 概览、LKE、账单、流量、工单、多账户管理、操作日志，7 张图看懂 LUMEN 控制台。
> #Linode #云原生 #Kubernetes #FinOps #运维工具

**长版**

> 多账号的云上状态，不该散落在不同页面里。
>
> 01 概览：账单、流量、资源和工单状态，一屏对齐。
> 02 LKE：从控制平面、节点池到工作负载，集群状态一眼看清。
> 03 账单：12 个月费用趋势、分账号对比与费用构成。
> 04 流量：流量池水位、月底预测与超额费用。
> 05 工单：多账号工单聚合，会话与回复留在同一个地方。
> 06 多账户管理：账号、Token 尾号与接口权限集中管理。
> 07 操作日志：谁做了什么，按账号、时间与类别一查便知。
>
> Linode Console · LUMEN，一个界面，管好多个 Linode 账号。

配文可按实际发布账号补充官网、GitHub 或体验入口；图片本身没有放置未经提供的链接或二维码。

## 重新生成

环境要求：Node.js 22+、Google Chrome。默认读取 `C:/Program Files/Google/Chrome/Application/chrome.exe`，其他安装位置可用 `CHROME_PATH` 指定。

在 `linode-lumen` 目录执行：

```powershell
node marketing/social/build.mjs
```

脚本会自动：

1. 启动内置 Mock API 与面板（使用临时数据目录，不读取真实 Token）；
2. 通过 Chrome CDP 截取概览、LKE 详情、账单、流量、工单、账号管理弹窗、操作日志七个画面；
3. 用 `cards.html` 渲染七张 1080 × 1350 成图到 `export/`，并校验版式边界；
4. 关闭临时服务并清理临时数据。

只重排现有截图时运行 `node marketing/social/render.mjs`。

## 目录

- `build.mjs`：一键重新截图 + 排版
- `capture.mjs`：启动 Chrome CDP 抓取真实页面截图
- `render.mjs`：渲染并校验七张成图，输出到 `export/`
- `cards.html`：成套图的版式、文案与配色
- `screens/`：界面原始截图（1600 × 1000）
- `export/`：发布用成图（1080 × 1350）
- `assets/fonts/`：本地字体与 SIL OFL 许可文件
