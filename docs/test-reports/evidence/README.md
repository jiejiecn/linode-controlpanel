# 2026-12-26 真实环境测试证据索引

该目录是 [真实环境测试报告](../2026-12-26-linode-lumen-real-e2e-test-report.md) 的脱敏证据。

> **修复轮更新（2026-12-26）**：初测的 D-01～D-09 已修复并通过真实环境回归，回归证据在 [`regression-20261226/`](regression-20261226/README.md)，结论与资源变化见 [修复与全量回归报告](../2026-12-26-linode-lumen-fix-regression-report.md)。本目录的初测证据保留为修复前基线。

## 说明

- 所有真实资源 ID、规格、状态来自测试时对 `https://api.linode.com/v4` 的独立查询，或面板 BFF/UI 的实际响应；不是 mock 数据。
- 邮箱、用户名、测试出口 IP、账号公司名已替换为占位值（`e2e-account@example.invalid`、`e2e-account`、`203.0.113.82`、`E2E Test Account`）。原始运行期目录与 Token、私钥、管理员密码仅保存在测试机系统 TEMP，未进入仓库。
- `PASS*` 的含义见报告 §1.3：通过但带夹具补位、仅部分路径或附注缺陷，不等于完整项目路径通过。
- 截图均为真实 Chrome 1584×905（部分裁剪）页面捕获；仅选无敏感凭据的页面。个别截图中列表账号栏的邮箱已用同色背景遮盖。

## 机器可读/关键 JSON

| 文件 | 用途 |
|---|---|
| `live-test-results.json` | 52 条用例状态、摘要、P0/P1 统计、证据引用 |
| `resource-inventory-final.json` | 最终保留资源与关系、官方字段、价格输入 |
| `initial-state.json` | 起始 0 资源状态、认证检查、基础集合 |
| `vpc-probe.json` | D-03 项目无 VPC 创建的 404 探针 + 官方 API 夹具 + 面板回读 |
| `credentials-v1.json` | 平台 SSH 公钥、证书上传/预览、SSH 指纹、证书字段、负向 |
| `credential-negative-and-update.json` | SSH 备注更新、私钥文本拒绝 |
| `credential-usage-after-delete.json` | D-07：删除主机后 SSH usage 仍为 2 |
| `firewall-create-edit.json` / `firewall-edit-rules.json` | 防火墙 v1 创建、仅元数据不改版本、规则 v2 |
| `firewall-block-verification.json` | 临时 8099 公网 DROP、80 可达 |
| `template-preflight-main.json` / `template-edit-v2.json` | 模板 preflight、v2 编辑、重名/命名负向 |
| `host-create-result.json` | BootJob #1287、实例 114853875、privateIPv4=null 的 D-01 证据 |
| `host-shutdown.json` / `host-boot.json` / `host-reboot.json` | 关机/开机/重启状态、NB 健康、SSH/HTTPS 恢复 |
| `delete-host-job-create.json` / `host-delete.json` | 一次性主机 #1288、UI 删除、404、设备释放 |
| `nodebalancer-preflight-blocked.json` / `nodebalancer-create-blocked.json` | 项目路径 preflight 失败与 POST 400；NB 数量不变 |
| `nodebalancer-fallback-create.json` / `-detail.json` / `-manage.json` | 官方 API 补位 NB #2808518、配置/节点/VPC 保留区、改 label/限速 |
| `nodebalancer-served-certs.json` | 两个 NB 实际 TLS 叶证书指纹与上传证书一致 |
| `lke-create.json` / `lke-detail-ready.json` / `lke-manage-readback.json` | 集群 #791334 创建、节点池扩容、标签/ACL/Dashboard |
| `lke-version-discrepancy.json` | D-04：1.37.1 vs 1.37 的派生版本与截图/代码位置 |
| `lke-service-auto-nodebalancer.json` | Service→CCM NB #2808530、External IP、80/tcp 节点 |
| `lke-service-tls-update-request.json` / `-tls-result.json` | BFF 更新 annotation 后 443+证书自动出现 |
| `pvc-block-storage.json` / `pvc-volume-attached.json` | PVC→PV→Volume #20032700→attached 全链 |
| `k8s-deployment-create.json` / `-scale2.json` / `-restart.json` / `-pause-logs.json` | Deployment 创建、扩缩容、重启、暂停恢复、日志 |
| `k8s-pvc-delete-probe.json` | D-06：安全探针（不存在名称）返回 405 |
| `instance-readbacks-and-impact.json` | 实例事件、impact 漏 NB、BootJob、NB stats、账号余额、55 条事件 ticket 审计 |
| `cross-module-readbacks.json` | 面板所有主集合、概览、账单、流量、事件、图片、凭据、模板 |
| `final-external-verification.json` | SSH 登录、authorized_keys 计数、TLS 1.3、HTTP/HTTPS 转发、LKE Service 200 |
| `ui-page-sweep.json` | 15 个真实数据 UI 页面巡检与 console/pageerror/http 失败 = 0 |
| `negative-validation.json` | 重复防火墙/非法端口/重复集群/非法 LKE 参数与资源计数 |
| `api-contract-fallback-notes.json` | v4.215.0 关键契约与补位成功字段 |
| `final-state-check.json` | 07:37Z 最终只读健康检查（实例/NB/LKE/卷状态） |
| `baseline-tests-default.txt` / `baseline-tests-lke.txt` | 59/59 与 1/1 基线 |
| `git-integrity.txt` / `git-status-*.txt` | 代码差异哈希与 git 工作区状态 |
| `panel-requests.jsonl` / `linode-requests.jsonl` | 测试脚本对面板与官方的请求审计（方法/路径/状态/耗时，无响应体/密钥） |

## 截图

| 文件 | 画面 |
|---|---|
| `screenshots/01-boot-template-platform-key-vpc-firewall.png` | 开机模板：平台 SSH 公钥、VPC、防火墙、nginx-ready |
| `screenshots/02-host-provisioning.png` | BootJob 正在创建主机 |
| `screenshots/03-lke-false-recycle-warning.png` | D-04：节点池 2/2 Ready 却被标“待回收” |
| `screenshots/04-lke-explorer-overview.png` | LKE Explorer 真实集群概览 |
| `screenshots/05-lke-service-create-form.png` | Explorer 创建 LoadBalancer Service 表单 |
| `screenshots/06-delete-disposable-host-confirm.png` | 一次性主机删除确认（输入全名） |
| `screenshots/07-nodebalancer-fallback-detail.png` | 补位 NB 详情：443/80 节点 UP、私网地址 |
| `screenshots/08-vpc-topology-host-nodebalancer.png` | VPC 拓扑：主机 10.42.0.2 + NB 10.42.0.240/30 |
| `screenshots/09-lke-pvc-bound.png` | LKE PVC Bound（页面无创建按钮） |
| `screenshots/10-lke-service-external-ip.png` | LoadBalancer Service 外部 IP 与 80/443 端口 |
| `screenshots/11-credentials-usage-stale-after-delete.png` | D-07：删除后凭据仍显示“2 台主机” |
| `screenshots/12-nodebalancer-preflight-blocked-no-private-ip.png` | D-01：主主机“无私网 IP”，UI 自动选 K8s 节点 |
| `screenshots/13-lke-create-confirm.png` | LKE 创建确认页 |
| `screenshots/14-delete-host-done.png` | 删除一次性主机完成后的列表与 Toast |
| `screenshots/15-firewall-create-editor.png` | 新建防火墙编辑器 |
| `screenshots/16-firewall-rule-editor.png` | 规则编辑器空地址草稿 |

## 未进入仓库的原始材料

系统 TEMP 的 `linode-lumen-e2e-20261226` 运行期目录保存有原始 Token 文件、私钥、测试 CA、kubeconfig、面板数据、原始截图与原始请求/响应；按用户安全与交付要求未复制到仓库。证据中只保留脱敏值。
