# LUMEN · 开机模板 + 快速创建主机（效果图）

这是 `linode-lumen` 的**开机模板管理 + 一次确认的快速创建主机**设计基线。对应功能已实装在主程序中，下面保留的是审批时的静态视觉稿，适合离线对比与重新渲染；实机截图和运行说明见 [项目 README](../../README.md)。

> 完整设计逻辑、数据模型、状态机、API 建议与验收标准见 [设计方案](../../docs/boot-template-quick-create-design.md)；实际实现相对提案的范围与取舍见文档末尾。

> 视觉稿中的 8 套模板（4 套预制 + 4 套自定义）用于展示模板库的密度；实际程序会按每个已添加账号自动生成 4 套预制模板，并允许新建自定义模板。

![总览板](00-overview-board.png)

## 五张效果图

| 编号 | 界面 | 说明 |
|---|---|---|
| 01 | [开机模板库](01-template-library.png) | 8 套模板（4 套预制 + 4 套自定义），4 列卡片展示每套模板的 OS、访问方式、IP / 网络、防火墙、初始化、归属账号与使用量 |
| 02 | [编辑开机模板](02-template-editor.png) | 左侧分段配方编辑器，右侧实时预览；展示 OS、SSH key、密码策略、IP / VPC、防火墙、cloud-init、标签、可用性与检查 |
| 03 | [快速创建主机](03-quick-create.png) | 主界面：左侧选择模板 → 选择配置 → 选择区域；右侧是确认清单，「开机数量」独立一行，用 − / ＋ 在 1–10 台之间调整（默认 5 台），另有命名规则、检查项、估算费用与「创建并开机 5 台」 |
| 04 | [开机队列](04-provisioning.png) | 批量创建进行中：5 台并行，逐台显示 5 个开机阶段与状态（已就绪 / 开机中 / 创建中 / 排队中） |
| 05 | [开机完成](05-ready.png) | 5/5 全部就绪，公网 / 私网 IP、各阶段完成耗时与下一步动作（查看云主机 / 再开一批） |

![快速创建主机](03-quick-create.png)

## 设计要点

- **模板是「怎么开机」的配方，不是硬件规格**：OS 镜像、凭据策略、IP / 网络方案、防火墙与 cloud-init 组合在一起，可反复使用。
- **配置、数量、区域在创建时决定**：同一模板可开 1–10 台，可用于不同区域；数量在右侧确认清单里独立一行用 − / ＋ 调整；不再每开一台都从头选一遍。
- **预制四套**：Web 生产（Debian 12）、Docker 主机（Ubuntu 24.04）、内网服务（Rocky Linux 9）、CI Runner（Ubuntu 22.04）；另有 4 个自定义示例。
- **一次确认，自动开机**：创建 → 注入凭据 → IP 与防火墙 → 自动开机 → 就绪；完成后的主机直接出现在云主机列表，不需要再手动 Boot。
- **失败透明**：每台阶段独立进度；失败可单台重试，任务在页面关闭后继续，幂等提交不重复建机。
- **LUMEN 连续**：沿用同一套雾白玻璃、墨绿中性色、信号橙、Instrument Sans / Noto Sans SC / Geist Mono 与圆角卡；顶栏加入 `开机模板` 与 `快速开机` 主入口。

## 离线查看 / 重新渲染

浏览器打开任意 `.html` 即可，字体在本目录的 `fonts/`，`boot.css` 与 `progress.css` 为共享样式。需要重出 1600×1000 PNG 时：

```powershell
cd C:\Project\Linode\linode-lumen\mockups\boot-templates
& 'C:\Program Files\Google\Chrome\Application\chrome.exe' `
  --headless=new --disable-gpu --hide-scrollbars --no-first-run --disable-extensions `
  --force-device-scale-factor=1 --window-size=1600,1000 --virtual-time-budget=2500 `
  --screenshot="$PWD\03-quick-create.png" `
  "file:///$($PWD.Path.Replace('\','/'))/03-quick-create.html"
```

总览板是 2400 × 1320，用 `--window-size=2400,1320` 渲染 `00-overview-board.html`。

## 文件

```
00-overview-board.html / .png   总览板
01-template-library.html / .png
02-template-editor.html / .png
03-quick-create.html / .png
04-provisioning.html / .png
05-ready.html / .png
boot.css                        共享基础样式
progress.css                    开机队列与完成页样式
fonts.css / fonts/              本地字体与 OFL 许可
```

> 图中主机名、IP、配置价格、延迟、库存、版本号与用量均为设计演示数据，不代表真实报价或配额。所有页面为静态稿，没有接入真实创建接口。
