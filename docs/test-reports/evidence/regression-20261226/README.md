# 2026-12-26 修复轮真实回归证据索引

本目录是 [修复与全量回归报告](../../2026-12-26-linode-lumen-fix-regression-report.md) 的脱敏证据。初测证据仍在上一级目录，见 [初测证据索引](../README.md)。

## 脱敏与来源

- 全部资源 ID、规格、状态来自回归期间对 `https://api.linode.com/v4` 的独立查询，或面板 BFF/Chrome UI 的实际响应；不是 mock 数据。
- 账号邮箱、用户名、真实测试出口 IP 已替换为占位值（`e2e-account@example.invalid`、`e2e-username`、`203.0.113.82`）；`passwordEnc`、私钥、Token、证书链等敏感字段不会出现在证据中。
- 截图来自真实 Chrome（1584×1005）；账号邮箱以 `e2e-account@example.invalid` 替代后捕获。`fix-05` 中防火墙 SSH 来源的测试出口 IP 已替换为 `203.0.113.82/32`。
- 原始运行期目录仍只在测试机系统 TEMP；未把 Token、私钥、PKI、kubeconfig、管理员密码复制进仓库。原始 `06-ssh-verbose.txt`、`ssh-fix-check.sh` 与大型 `source-fix.diff` 未纳入本目录（见 `_COPY_MANIFEST.txt`）。

## 机器可读证据

| 文件 | 内容 |
|---|---|
| `00-accounts.json` | 回归开始时的账号与 scope（已脱敏；含 `vpc:read_write`） |
| `01-credentials-before.json` | 初始凭据视图：SSH 1 host / 1 template；证书引用 2 个外部 HTTPS 监听（D-07 基线） |
| `01-nodebalancer-options-fixed.json` | D-01：options 已解析主主机 `10.42.0.2` / VPC / 子网 |
| `02-instance-detail-fixed.json` | 实例详情：`ipv4` 含 VPC IP，`network` 字段 |
| `02-instance-impact-fixed.json` | destroy impact：含主主机 VPC IP 与 2 条 NB 节点 |
| `03-boot-job-created.json` / `03-boot-preflight.json` | 一次性回归主机 BootJob 创建/预检 |
| `04-vpc-created-readback.json` | D-03：新 VPC `#961403` / 子网 `#1313444` 官方回读 |
| `05-boot-job-completed.json` | BootJob 完成；`privateIPv4=10.42.0.3`、firewallAttached、5 步完成 |
| `06-ssh-verification.txt` | 仅用本地私钥 SSH；`authorized_keys` 1 行；cloud-init done；nginx active；VPC 网卡 |
| `07-host-lifecycle.json` | 关机 → offline、开机 → running、重启 → running 的状态轮询 |
| `08-ssh-after-reboot.txt` | 重启后 SSH 成功；公钥仍 1 行；nginx/cloud-init 正常 |
| `09-nodebalancer-preflight-fixed.json` | D-01/D-02：预检 `ok=true`；`10.42.0.248/30` |
| `10-project-nb-created-official.json` / `10-project-nb-list-readback.json` | 项目 UI 创建的 NB `#2808745`、configs、VPCS、节点；列表回读 |
| `11-project-nb-configs-up.json` | 项目 NB 443/80 最终 UP |
| `12-project-nb-https-v1.json` / `12-project-nb-http-v1.json` | v1 证书真实 HTTPS/HTTP 反代 200；TLS 1.3；XFF/XFP/自定义头 |
| `13-project-nb-manage.json` | 项目 NB label + `client_conn_throttle=7` 回读 |
| `14-cert-replaced-v2.json` / `14-cert-usage-after-replace.json` | 证书替换为 v2；3 个监听均为待切换状态 |
| `15-cert-applied-to-project-nb.json` | 项目 NB 应用 v2；配置指纹、记录版本 v2 |
| `16-project-nb-https-v2.json` | 项目 NB 数据面实际提供 v2；反代仍 200 |
| `17-pvc-created-bound.json` | D-05：UI PVC → Bound；自动 PV 与 Volume `#20033850` |
| `18-pvc-deleted-volume-cleaned.json` | D-06：删除后 PV/Volume 清理后的卷与 PV 列表 |
| `19-service-tls-ui-applied.json` | UI 写入的 Service（端口/注解保留）与安全 Secret 回读 |
| `20-service-tls-secret-verified.json` | 从 K8s Secret 校验 leaf2 指纹/serial 与密钥配对（无秘密输出） |
| `21-ccm-nb-updated-v2.json` | CCM NB `#2808530` 配置指纹更新为 v2，节点 UP |
| `22-ccm-https-serves-v2.json` | CCM NB 真实 HTTPS 已提供 v2 |
| `23-credentials-usage-before-host-delete.json` | 删除回归主机前：SSH hosts=2；证书引用 3；resourceRefs=6 |
| `24-after-host-delete-readback.json` | 删除后：实例 404、防火墙设备 1、SSH hosts=1、resourceRefs=5 |
| `25-k8s-deployment-restart.json` / `25b-k8s-after-restart-https.json` | Deployment 重启、新 Pod、注解、重启后 HTTPS v2 仍 200 |
| `26-fallback-nb-cert-refreshed.json` | 外部 fallback NB（`#2808518`）HTTPS 配置刷新到 v2 的官方回读 |
| `27-ui-page-sweep.json` | 12 个主页面巡检与 console/pageerror/http 失败=0 |
| `28-fallback-nb-https-v2.json` | fallback NB 真实 HTTPS 提供 v2 |
| `29-credentials-final.json` | 最终凭据视图：SSH 1 host + 1 template；证书 3 个 LB 引用且全部 match |
| `30-final-resource-inventory.json` | 最终官方资源台账、VPC 子网、NB 配置、事件/工单审计 |
| `31-final-k8s-state.json` | 最终 K8s 状态：nodes/deployments/services/PVC/PV/Secrets |
| `32-automated-tests-final.txt` | 自动化 **108/108 pass** 完整输出 |
| `39-automated-tests-after-scope-fix.txt` | 生产 Token 无 `vpc` scope 的兼容性修复后，自动化 **108/108 pass** 输出 |
| `33-git-integrity-regression.txt` / `33-source-fix.diff`（未纳入目录） | 当前 diff 哈希、修改文件统计、git status；完整 diff 只在 TEMP |
| `34-k8s-deployment-scale-roundtrip.json` | `lumen-e2e-web` 1→2→1 ready/available 回读 |
| `35-final-health-after-regression.json` | 08:41Z 最终健康汇总、账号未出账/事件/工单 |
| `36-lke-pool-scale-up-3.json` | LKE 节点池 2→3、3 节点 ready |
| `37-lke-pool-scale-down-2.json` | 节点池 3→2、2 节点 ready |
| `38-after-lke-pool-roundtrip-settled.json` | 缩容后：实例回到 3、BFF nodes 2、CCM NB 80/443 无 DOWN |

## 截图

| 文件 | 画面 |
|---|---|
| `screenshots/fix-01-vpc-created.png` | D-03：VPC 列表新增 `lumen-e2e-1226-vpc-ui`，toast 提示成功 |
| `screenshots/fix-02-vpc-detail.png` | 新 VPC 详情：子网 `10.43.0.0/24`、拓扑、允许网段、0 主机 |
| `screenshots/fix-03-lke-access-dashboard-disabled.png` | D-09：Dashboard 禁用与“当前集群未返回 Dashboard 地址”说明 |
| `screenshots/fix-04-lke-version-synced.png` | D-04：节点版本 `v1.37.1` 与控制平面一致，无待回收；Dashboard 禁用 |
| `screenshots/fix-05-firewall-editor-no-mock.png` | D-08：真实页脚说明，无 Mock 文案（测试 IP 已替换为 `203.0.113.82/32`） |
| `screenshots/fix-06-nb-preflight-ready.png` | D-01/D-02：主主机 `10.42.0.2` 被自动选中，VPC 节点可选；READY TO CREATE |
| `screenshots/fix-07-service-tls-modal.png` | D-05：Service TLS 弹窗；v2 证书、`lumen-e2e-tls-v2`、保留 443；Secret 仅服务端写入 |
| `screenshots/fix-08-credentials-ssh-usage.png` | D-07：回归主机删除前 SSH 2 台主机/1 模板；LB 引用 3（此图是删除前快照） |
| `screenshots/fix-09-certificate-usage-detail.png` | D-07 过渡状态：3 个监听，外部 fallback 仍 v1 被标 `外部/CCM v1`；CCM 已更新 |
| `screenshots/fix-09b-certificate-usage-final.png` | D-07 最终：3 个监听全部运行中；外部监听明确标注；旧版本引用只读 |
| `screenshots/fix-10-host-destroy-confirm.png` | 回归主机销毁确认：输入全名、影响说明（随后已销毁） |

## 运行备注

- 回归窗口约 **2026-12-26 08:19Z ～ 08:43Z**；面板 `http://127.0.0.1:18090`、headless Chrome 仅用于本机验证，取证结束后停止，云端保留资源不受影响。
- 本轮未创建/修改工单；`30` 与 `35` 中有事件/工单审计。
