# Linode API 调用盘点与分级缓存设计

> 范围：`linode-lumen` v2.1.0 当前代码。目标：在不牺牲“操作后能看到最新状态”的前提下，把刷新/轮询/切页产生的 Linode API 请求量降下来，并在 429 时仍能拿到数据。
>
> 官方当前默认限额（2026-12 查询）：**分页 GET 默认 200 次/分钟，其它操作默认 1600 次/分钟**，部分端点另有限额；限额按 OAuth Token（或未认证时的 IP）计算，超限返回 429，并带 `X-RateLimit-Limit` / `X-RateLimit-Remaining` / `X-RateLimit-Reset` / `Retry-After`。来源：https://techdocs.akamai.com/linode-api/reference/rate-limits

## 一、结论摘要

1. **现在没有统一的缓存层。** `server/linode.js` 的 `linodeFetch` 每次直接 `fetch`，只有 `server/index.js` 里 6 个特例缓存（meta、公共镜像、LKE 版本、流量单价、账单明细、已结束月份流量），以及 LKE options 60 秒、kubeconfig 凭据 5 分钟。
2. **整页刷新会放大成几十个请求，而不是一个。** `web/app.js` 启动时无条件 `loadAll()`：8 类资源列表 + 工单，每个账号各拉一遍；LKE 每个集群再拉 `/pools`，每个 NodeBalancer 再拉 `/configs`，默认概览页再拉每个账号的 `/account` + `/account/transfer`。3 个账号、5 个 NodeBalancer、2 个 LKE 集群时，热缓存下约 **40 次**（`11A + B + K`，见下）。
3. **真正会立刻撞 429 的不是普通列表，而是扇出型接口：**
   - `GET /api/transfer/history` 冷启动：账号数 × 实例数 × 12 个月（30 台实例 = 360 次月度请求，另加账户/实例/发票请求）。
   - 开机任务 `waitForInstance`：默认 **600ms** 轮询一次，单台等待 60 秒约 100 次 GET，并发 3 台时更高。
   - `GET /api/transfer`：每次请求都为每台实例拉一次本月 `/transfer`，且完全没有缓存。
   - 实例详情（3 次上游调用）被动作状态轮询每 5 秒重复一次；LKE 详情（5 次上游调用）每 8 秒重复一次。
4. **设计原则：把缓存做在 Linode 上游 GET 层（按“账号 + 路径 + 参数 + X-Filter”做 key），所有路由共享；TTL 按数据属性分档；统一 single-flight + stale-while-revalidate + stale-if-error；429 时退避并继续返回旧值；写操作成功后按账号失效；高价值历史数据落盘。** 再加前端按需加载和轮询降频。
5. **优先级：** 先修 `transfer/history` 冷启动扇出、boot 600ms 轮询、`transfer` 本月 N 次请求，再加统一 upstream 缓存；之后再加磁盘持久化、限流队列和可观测性。

---

## 二、当前 API 调用盘点

### 2.1 整页刷新 / 首次打开（默认“概览”页）

符号：`A` 账号数；`I` 实例数；`B` NodeBalancer 数；`K` LKE 集群数；`V` VPC 数；`P` 分页页数。

| 浏览器触发的后端接口 | 上游 Linode 调用（未命中缓存时） | 数量级 |
|---|---|---|
| `GET /api/meta` | `GET /regions` + `GET /linode/types` | 冷 2；1h 内 0 |
| `GET /api/instances` | 每账号 `GET /linode/instances`（`page_size=500`，分页） | `A` + 额外分页 |
| `GET /api/nodebalancers` | 每账号 `GET /nodebalancers`；再对每个 NB `GET /nodebalancers/{id}/configs` | `A + B` |
| `GET /api/volumes` | 每账号 `GET /volumes` | `A` |
| `GET /api/lke` | 每账号 `GET /lke/clusters`；每个集群 `GET /lke/clusters/{id}/pools`；`/lke/versions` 1h 缓存 | `A + K`（版本冷时 +1） |
| `GET /api/images` | 每账号 `GET /images?is_public=false` | `A` |
| `GET /api/vpcs` | 每账号 `GET /vpcs` | `A` |
| `GET /api/firewalls` | 每账号 `GET /networking/firewalls` | `A` |
| `GET /api/placementgroups` | 每账号 `GET /placement/groups` | `A` |
| `GET /api/tickets` | 每账号 `GET /support/tickets` | `A` |
| `GET /api/credentials` | 无（本地文件） | 0 |
| 概览页额外 `GET /api/overview` | 每账号 `GET /account` + `GET /account/transfer` | `2A` |
| **默认概览合计** | **`loadAll` = `9A + B + K`，加 overview = `2A`** | **`11A + B + K`** |

- 3 账号 / 5 NB / 2 集群：**40 次上游请求** 一次刷新（还不算分页、LKE 详情、公共镜像）。
- `web/app.js:219-231` 的 `onMounted` 无条件 `loadAll()`；`web/common.js:137` 定义 `loadAll = [...8 类资源, 'tickets']`；这 9 个接口都会真实走到 Linode。
- 当前 `lke.js:287-290` 的视图在每次挂载时**无条件**再 `loadResource('lke')`，所以首次在 LKE 页加载、或从别的页切回来，会再次触发 `A + K` 个请求（与 `loadAll` 并发时甚至重复）。其他列表页大多有 `loaded/loading` 保护。
- 切到其它 tab 时，`ensureLoaded(v)` 只在未加载时调用；但 `loadAll` 已经把 8 类资源预加载好了，切页本身通常不再请求。问题在**整页刷新**。
- 默认概览页“每 60 秒自动刷新”开启时（`web/views/overview.js:139-148`）会再执行 `loadResource('overview') + loadAll()`，即约 **`11A + B + K` 次/分钟**，和整页刷新同量级。
- 若上次记住的 tab 是 `billing`、`events`、`maintenance`、`transfer`，刷新时还会加对应接口（见 2.3）。

### 2.2 其它页面 / 操作的调用

| 场景 | 后端接口 | 上游调用（每次，未命中缓存） |
|---|---|---|
| 操作日志页 | `/api/events?days=…` | 每账号 `GET /account/events`，`maxPages=2`，最多 2 页 |
| 维护日志页 | `/api/maintenance` | 每账号 `GET /account/maintenance` |
| 历史账单列表 | `/api/billing` | 每账号 `GET /account/invoices`（1 页）+ `GET /account` |
| 打开账单明细 | `/api/accounts/:a/invoices/:id` | 首次 `GET /account/invoices/{id}` + `GET /account/invoices/{id}/items`；之后命中内存 Map |
| 流量使用（本月） | `/api/transfer` | 每账号 `GET /account/transfer`、`/linode/instances`、`/nodebalancers`、`/object-storage/transfer`、`/object-storage/buckets`；再对**每台实例** `GET /linode/instances/{id}/transfer`；`/network-transfer/prices` 1h 缓存。约 `5A + I` |
| 流量历史 12 个月 | `/api/transfer/history` | 每账号 `GET /account/transfer`、`/linode/instances`、`/account/invoices`；再对**每个实例 × 12 个已结束月份** `GET /linode/instances/{id}/transfer/{y}/{m}`；涉及账单再取账单明细。约 `3A + 12I + 首次账单明细` |
| 实例详情抽屉 | `/api/accounts/:a/instances/:id` | `GET /linode/instances/{id}` + `/stats` + `/transfer` = 3 次；事件标签另算 `/account/events`（最多 2 页） |
| 实例开机/关机/重启后的轮询 | 浏览器每 5s 调实例详情 | 每 5s × 3 次上游调用，直到状态稳定 |
| 实例“销毁”确认弹窗 | `/api/accounts/:a/instances/:id/impact` | `GET /linode/instances/{id}`、`/linode/instances/{id}/volumes`、`/backups`、`/nodebalancers`，再对同地域每个 NB 拉 `/configs` 以及每个 config 拉 `/nodes` |
| NodeBalancer 详情 | `/api/accounts/:a/nodebalancers/:id` | `GET /nodebalancers/{id}` + `/configs` + `/stats`；每个 config 还拉 `/nodes` |
| LKE 详情 | `/api/accounts/:a/lke/:id` | `GET /lke/clusters/{id}` + `/pools` + `/api-endpoints` + `/linode/instances` + `/control_plane_acl`，共 5 次（meta/versions 另有 1h 缓存） |
| LKE 详情轮询（未就绪时） | 浏览器每 8s 调 LKE 详情 | 每 8s × 5 次上游调用 = 37.5 次/分钟/打开的集群 |
| VPC 详情 | `/api/accounts/:a/vpcs/:id` | `GET /vpcs/{id}` + `/vpcs/{id}/ips` = 2 次 |
| 开机模板选择账号 | `/api/boot-options?accountId=…` | `GET /profile/sshkeys` + `/networking/firewalls` + `/vpcs` + 每个缺少内嵌 subnets 的 VPC 拉 `/vpcs/{id}/subnets`；meta 来自 1h 缓存 |
| 创建 NodeBalancer 选项 | `/api/nodebalancer-options?accountId=…` | `GET /linode/instances`（meta 缓存） |
| 置放群组编辑选项 | `/api/placement-group-options?accountId=…` | `GET /linode/instances` + `/placement/groups` |
| LKE 创建/编辑选项 | `/api/lke-options?accountId=…` | `/lke/versions`、`/lke/types`、`/regions`、`/linode/types`，**当前已缓存 60s/账号** |
| 公共镜像页 | `/api/images/public` | `GET /images?is_public=true`，当前缓存 1h |
| 开机任务（boot job） | 后台 `createJob/runHost` | 每台主机：`getContext`（3 + 子网请求）、`POST /linode/instances`、反复 `GET /linode/instances/{id}`（`waitForInstance`，默认 600ms）、`/ips`、`GET /instances/{id}`、防火墙设备检查、`POST boot`、再次轮询、再取 `/ips` 等 |
| 打开 LKE Explorer | `/api/kube/...` | 走集群 kubeconfig 访问 Kubernetes API（不占 Linode API 限额，但凭据缓存每 5 分钟过期时会再取 `GET /lke/clusters/{id}/kubeconfig`）；Pod 日志 5s 轮询走 Kubernetes API |
| 添加/更新 Token、服务启动 | `verifyToken` / `refreshAllScopes` | 每账号 `GET /profile`，只在添加/更新 token 或进程启动时执行 |

更详细的上游读取接口全集（按资源分组）：

- 全局/元数据：`GET /regions`、`GET /linode/types`、`GET /lke/versions`、`GET /lke/types`、`GET /network-transfer/prices`、`GET /images?is_public=true`。
- 账号/费用：`GET /profile`、`GET /profile/sshkeys`、`GET /account`、`GET /account/transfer`、`GET /account/invoices`、`GET /account/invoices/{id}`、`GET /account/invoices/{id}/items`、`GET /account/events`（可按 X-Filter 过滤）、`GET /account/maintenance`、`GET /support/tickets`、`GET /support/tickets/{id}`、`GET /support/tickets/{id}/replies`、`GET /object-storage/transfer`、`GET /object-storage/buckets`。
- 计算：`GET /linode/instances`、`GET /linode/instances/{id}`、`GET /linode/instances/{id}/stats`、`GET /linode/instances/{id}/transfer`、`GET /linode/instances/{id}/transfer/{year}/{month}`、`GET /linode/instances/{id}/ips`、`GET /linode/instances/{id}/volumes`、`GET /linode/instances/{id}/backups`、`GET /networking/firewalls/{id}/devices`。
- NodeBalancer：`GET /nodebalancers`、`GET /nodebalancers/{id}`、`GET /nodebalancers/{id}/configs`、`GET /nodebalancers/{id}/configs/{configId}/nodes`、`GET /nodebalancers/{id}/stats`。
- 存储/镜像/网络：`GET /volumes`、`GET /volumes/{id}`、`GET /images?is_public=false`、`GET /images/{id}`、`GET /vpcs`、`GET /vpcs/{id}`、`GET /vpcs/{id}/ips`、`GET /vpcs/{id}/subnets`、`GET /networking/firewalls`、`GET /placement/groups`、`GET /placement/groups/{id}`。
- LKE：`GET /lke/clusters`、`GET /lke/clusters/{id}`、`GET /lke/clusters/{id}/pools`、`GET /lke/clusters/{id}/api-endpoints`、`GET /lke/clusters/{id}/control_plane_acl`、`GET /lke/clusters/{id}/kubeconfig`、`GET /lke/clusters/{id}/dashboard`。

写入接口（**都不缓存**，一律直连；成功后失效缓存）：`POST/ PUT / DELETE` 云主机及 boot/shutdown/reboot；NodeBalancer 及其 config、node；Volume attach/detach/resize/delete；LKE cluster/pool/recycle/ACL/regenerate；image 修改与复制；placement group create/assign/unassign/update；firewall device 绑定；ticket 创建/回复等。

### 2.3 冷启动/重复访问时的放大倍数（重点）

1. **流量历史冷启动**（`server/index.js:675-710`）
   - 每个账号：`/account/transfer`、`/linode/instances`、`/account/invoices` 各 1 次，随后 `instances × 12 个月` 的 `fetchAll`。
   - 例：3 个账号共 30 台实例 → **360 次月度 GET + 9 次账户/实例/发票 GET**（另加首次账单明细约 2 次/张）。
   - 现在 `monthOutCache` 在内存中永久保存并且没有请求限速；`mapLimit(..., 6)` 只限并发、不限速率。360 次请求会在很短时间内全部发出，很容易在一分钟内就撞 200 次/分钟的分页 GET 限额。而且**进程重启后缓存清空**，下次打开流量页会再来一次。
   - `hist` 是模块级状态，SPA 内切页不丢；但整页刷新会重新 `loadHistory()`。
2. **开机任务轮询**（`server/boot.js:116, 538-547`）
   - `BOOT_POLL_MS` 默认 600ms；`waitForInstance` 在 `await sleep(pollMs)` 前每次 `GET /linode/instances/{id}`。
   - 单台等待 60 秒 ≈ 100 次 GET；`concurrency` 默认 3、一次模板可创建多台，极大可能到 429。
   - 此外每台创建前 `getContext` 会重新拉 `/profile/sshkeys`、`/networking/firewalls`、`/vpcs`（没有缓存），一台一个副本。
3. **流量使用本月**（`server/index.js:647-673`）
   - 每次请求：`5A + I` 次上游调用。30 台实例 = 每次刷新约 30 次 `/transfer`，没有缓存。流量页刷新/整页刷新都会触发。
   - `/object-storage/transfer` 在未开通对象存储时返回 404；当前每次刷新都重试 2 次对象存储端点（没有 404 负缓存）。
4. **普通列表加料**（`server/index.js:728-737, 171-178, 718-727`）
   - 每次 `GET /api/nodebalancers`：每个 NB 多 1 次 `/configs`；20 个 NB → 20 次额外 GET。
   - 每次 `GET /api/lke`：每个集群多 1 次 `/pools`；列表和详情都会重复拉同一个池列表。
5. **实例动作轮询**（`web/views/instances.js:215-218`、`web/common.js:149-158`）
   - `pollUntil` 默认 5s 一次，轮询的是完整实例详情（3 次上游调用：实例 + stats + transfer）。重启/开机 1 分钟 = 12 次 × 3 = 36 次 GET；同时用户还会点刷新。
6. **LKE 详情自动轮询**（`web/views/lke.js:289`）
   - 集群未 ready 时每 8s 拉一次 `/api/accounts/:a/lke/:id`；服务端每次 5 次上游 GET = 37.5 次/分钟/打开详情。
7. **实例销毁影响分析**（`server/index.js:774-801`）
   - 除实例本身外，拉所有同地域 NodeBalancer 的 configs 以及每个 config 的 nodes；NB 多的账号一次可上百个请求。
8. **整页刷新 `loadAll`**
   - 默认概览：`11A + B + K`（3 账号/5 NB/2 LKE ≈ 40 次）每一次刷新；若上次 tab 是 transfer，再加 `5A + I` 和 `3A + 12I` 级联。

### 2.4 当前已有缓存（供复用/迁移）

| 数据 | 位置 | 当前策略 |
|---|---|---|
| `/regions`、`/linode/types` | `server/index.js:98-120` `metaCache` | 1h，内存，全局 |
| `/images?is_public=true` | `server/index.js:862-868` | 1h，全局 |
| `/lke/versions` | `server/index.js:168` | 1h，全局 |
| `/network-transfer/prices` | `server/index.js:148-154` | 1h，全局 |
| 发票详情（发票 + items） | `server/index.js:131-147` `invoiceCache` | 永久，内存 Map，最多 200 条 |
| 已结束月份单机流量 | `server/index.js:155-167` `monthOutCache` | 永久，内存 Map，最多 20000 条 |
| LKE 创建/编辑选项 | `server/lke.js:166-203` `optionCache` | 60s，按账号 |
| LKE Explorer kubeconfig 凭据 | `server/kube.js:188-206` | 5min，按账号+集群 |

缺口：没有统一封装、没有 single-flight、没有 stale-if-error、没有落盘、没有 429 退避/队列、没有写后失效、没有监控；失败响应不缓存（正确，但目前 429 直接把错误抛给页面）。

---

## 三、统一缓存设计

### 3.1 分层与原则

**核心：在 `linodeFetch` 的 GET 路径上做一层“上游 GET 缓存”**，所有现成路由无需各自复制缓存逻辑。key 建议：

```
hash(accountId | tokenFingerprint | "GET" | path | canonicalQuery | canonicalXFilter)
```

- `tokenFingerprint`：token 的哈希前 8 位（不要把 token 写进 key 或日志）；换 token 自动失效。
- 列表分页也走同一层：key 包含 `page`/`page_size`，`fetchAll` 的每一页各自缓存；或缓存完整集合，但必须把 `X-Filter`、`days`、`entity` 纳入 key。
- 不能只按 URL：`/linode/instances` 不同账号结果不同；`/account/events` 不同 `X-Filter` 不同。
- 缓存值为 `{ data, fetchedAt, meta?, scopesHeader? }`，不要缓存函数闭包、token、Promise 之外的敏感对象；`linodeFetch` 已解析的 JSON 可以安全复用（路由不要原地修改，必要时 clone）。

**统一读取流程（建议实现为 `server/cache.js`）：**

1. 命中且 `age < freshTTL`：直接返回，**0 上游请求**。
2. `freshTTL ≤ age < maxStale`：**先返回旧数据**，后台触发一次刷新（stale-while-revalidate）。刷新进行中不再发第二个请求（single-flight）。
3. 完全过期（冷缓存）：等待真实请求；并发同 key 请求共享同一个 Promise。
4. 上游报 **429 / 5xx / 网络超时**：有旧数据就返回旧数据（stale-if-error），绝不覆盖缓存；无旧数据才向调用方抛错。401/403/404 不参与 stale-if-error（避免把失效 token 当“可用”）。
5. 写操作后：删除/失效对应 key，下一次读取等真实请求，避免读到写前旧值。
6. 错误不缓存；仅对明确表示“资源不存在/未开通”的 404 做短负缓存（例如对象存储未开通、从未采用 ACL 的集群）。

**策略类别（TTL 是建议起点，可按实际账户规模调小/调大）：**

| 类别 | 新鲜 TTL | 失败回退 | 存储 | 适用 |
|---|---|---|---|---|
| R 参考元数据 | 6–24h | 7 天 | **磁盘 + 内存** | regions、types、LKE versions/types、价格、公共镜像 |
| I 不可变历史 | 永久 | 永久 | **磁盘 + 内存** | 已出账发票明细、已结束月份单机流量 |
| A 账户/费用慢数据 | 60s–10min | 24h | 内存（可落盘） | `/account`、`/account/transfer`、`/account/invoices`、maintenance |
| L 动态列表 | 30–60s | 24h | 内存 | 8 类资源列表、tickets |
| M 监控/详情 | 10–120s | 24h | 内存 | stats、transfer、实例/NB/LKE 详情 |
| O 选项聚合 | 60s | 24h | 内存（或路由结果缓存） | boot-options、lke-options、nodebalancer-options、placement-group-options |
| N 负缓存 | 10–60min | — | 内存 | 未开通对象存储的 404、未采用 ACL 的 404/400 |
| X 不缓存 | — | — | — | 所有写操作、`/profile` 验证、登录等 |

> 所有 HTTP GET 都建议带 **single-flight**：并发 10 个 F5/自动刷新/多个用户同时打开页面，只允许 1 个上游请求在飞。这是防“缓存击穿”和多标签页放大最便宜的一招。
>
> **效果测算后的 TTL 校准**：按 [api-cache-impact.md](api-cache-impact.md)，动态列表的 30–60s 对 ≥1 分钟的手动刷新几乎不省请求。建议把 8 类资源列表、`/account`、`/account/transfer`、`/nodebalancers/{id}/configs`、`/lke/clusters/{id}/pools`、`tickets` 的 fresh TTL 统一调到 **5 分钟**（详情仍 15–60s，轮询 3–5s），其余按本表；自动刷新请求也受同一 TTL 合并。

### 3.2 逐接口建议

**全局参考数据（R，落盘）**

| 上游接口 | 使用处 | 新鲜 TTL | 备注 |
|---|---|---|---|
| `GET /regions` | meta、LKE options、boot options | 24h | 全局共享，所有账号同一份 |
| `GET /linode/types` | meta、LKE options、boot options | 24h | 同上 |
| `GET /lke/versions` | LKE 列表/详情、LKE options、更新校验 | 6h | 现有 1h 可放宽；共享 |
| `GET /lke/types` | LKE options | 6h | 与 `/lke/versions` 同一缓存组 |
| `GET /network-transfer/prices` | transfer、transfer/history | 24h | 现有 1h |
| `GET /images?is_public=true` | 公共镜像页 | 6h | 现有 1h |
| `GET /profile` | token 添加/更新、启动 scope 刷新 | 不缓存 | 只在写/进程启动发生，无需缓存 |

**账户 / 费用**

| 上游接口 | 使用处 | 新鲜 TTL | 保存/备注 |
|---|---|---|---|
| `GET /account` | overview、billing | 60s | 两个页面共享同一 key；避免各拉一遍 |
| `GET /account/transfer` | overview、transfer、transfer/history | 60s | 三个页面共享 |
| `GET /account/invoices` | billing、transfer/history | 10min | 列表变化很慢；首次加载后共享 |
| `GET /account/invoices/{id}` + `/items` | 账单明细、history 超额 | **永久（磁盘）** | 已出账发票不变；把现有内存 `invoiceCache` 换成磁盘 + LRU；key 含账号与发票 id |
| `GET /account/events` | 操作日志、实例详情事件 | 30–60s | key 必须含 `X-Filter`（days/entity）与分页；写操作后可失效 |
| `GET /account/maintenance` | 维护日志 | 5min | 计划变化很慢 |
| `GET /support/tickets` | 工单列表、概览 | 60s | 回复后由写操作失效 |
| `GET /support/tickets/{id}` + `/replies` | 工单详情 | 30s | 回复后失效 |
| `GET /object-storage/transfer`、`/object-storage/buckets` | `transfer` | 60s | 未开通时 404 做 **10min 负缓存**，避免每次刷新都白打两次 |
| `GET /profile/sshkeys` | boot-options | 60s | 与 boot options 一起缓存/失效 |

**计算 / 存储 / 网络资源（L / M）**

| 上游接口 | 使用处 | 新鲜 TTL | 备注 |
|---|---|---|---|
| `GET /linode/instances` | 实例列表、transfer、history、LKE 详情、boot 选项/预检、LB/PG 选项 | **30s** | 全项目最高频；统一缓存后各页面共享，命中时 0 请求 |
| `GET /linode/instances/{id}` | 实例详情、impact、动作轮询、boot 轮询 | **10s**（轮询可 3–5s） | 写操作失效；轮询应改用轻量状态读取（见 3.6） |
| `GET /linode/instances/{id}/stats` | 实例详情 | 60s | 监控数据不用实时 |
| `GET /linode/instances/{id}/transfer` | 实例详情、transfer 构成 | 60s | 当前月用量；与 transfer 页共享 |
| `GET /linode/instances/{id}/transfer/{y}/{m}`（已结束月） | transfer/history | **永久（磁盘）** | 现有 `monthOutCache` 落盘；按月增量填充 |
| `GET /linode/instances/{id}/ips`、`/volumes`、`/backups` | boot job、impact | 30–60s | 可由缓存拼装，避免 impact 重复拉 |
| `GET /nodebalancers` | 列表、transfer、history、impact | 30s | 列表用于多个页面 |
| `GET /nodebalancers/{id}` | 详情 | 15s | 写操作失效 |
| `GET /nodebalancers/{id}/configs` | 列表加料、详情、impact、证书 | **30s** | 列表加料和详情共享；列表可改成懒加载 ports，进一步减请求 |
| `GET /nodebalancers/{id}/configs/{cid}/nodes` | 详情、impact | 30s | |
| `GET /nodebalancers/{id}/stats` | 详情 | 60s | |
| `GET /volumes` / `GET /volumes/{id}` | 列表 / 详情 | 60s / 30s | |
| `GET /lke/clusters` | 列表、创建重名检查 | 30s | |
| `GET /lke/clusters/{id}` | 详情、更新 | 15s | |
| `GET /lke/clusters/{id}/pools` | 列表加料、详情、pool 更新/删除前读取 | **20s** | 列表与详情共用同一 key |
| `GET /lke/clusters/{id}/api-endpoints` | LKE 详情 | 2min | |
| `GET /lke/clusters/{id}/control_plane_acl` | LKE 详情/ACL | 60s | 未采用 ACL 的 404/400 做 10min 负缓存 |
| `GET /lke/clusters/{id}/kubeconfig` | 下载、LKE Explorer | 5min（保持） | 重新生成/删除集群时失效 |
| `GET /lke/clusters/{id}/dashboard` | 打开 Dashboard | 60s | |
| `GET /images?is_public=false` / `GET /images/{id}` | 私有镜像列表 / 详情 | 60s / 60s | 复制/删除后失效 |
| `GET /vpcs`、`/vpcs/{id}`、`/vpcs/{id}/ips`、`/vpcs/{id}/subnets` | VPC 列表/详情、boot | 60s | 静态网络拓扑，变化很少 |
| `GET /networking/firewalls`、`/networking/firewalls/{id}/devices` | 防火墙列表、boot | 60s / 30s | |
| `GET /placement/groups`、`/placement/groups/{id}` | 列表、编辑、选项 | 30s | |

**选项聚合接口（O，按账号整包缓存 60s）**

- `GET /api/boot-options?accountId=`：3 + V 个上游调用合并；缓存 60s（key：账号）。失效：SSH key/防火墙/VPC/实例变化后。
- `GET /api/nodebalancer-options?accountId=`：`/linode/instances` + meta；缓存 60s。
- `GET /api/placement-group-options?accountId=`：`/linode/instances` + `/placement/groups`；缓存 60s。
- `GET /api/lke-options?accountId=`：**已有 60s** 缓存，保留；可让上游级缓存替代（共享 `/regions`、types 等）。

**高扇出/高成本聚合接口（建议加结果缓存 + 单飞 + 限速）**

| 后端接口 | 建议新鲜 TTL | 说明 |
|---|---|---|
| `GET /api/overview` | 30–60s | 底层 `/account` + `/account/transfer` 已缓存即可复用；结果缓存省拼装 |
| `GET /api/billing` | 5min | 底层 invoices 10min；结果 5min |
| `GET /api/transfer` | 60s | 底层 `5A + I` 调用；结果缓存避免每次重算，同时共用的 `/account/transfer`/`/linode/instances`/当前月 transfer 命中缓存 |
| `GET /api/transfer/history` | 10min | **必须**：月度结果永久落盘；首次填充限速并增量；结果 10min |
| `GET /api/events` | 30–60s | 受 `/account/events` 缓存覆盖 |
| `GET /api/maintenance` | 5min | |
| `GET /api/tickets` | 60s | 写回复后失效 |
| `GET /api/lke` | 20–30s | 底层 clusters + pools 已缓存；结果缓存可选 |
| `GET /api/nodebalancers` | 30s | 底层 NB + configs 已缓存；结果缓存可选 |

> 结果缓存不是第一优先：只要 upstream GET 层做好，`/api/overview` 等重复调用不再产生 Linode 请求；结果缓存主要省后端 CPU 和延迟。**上游缓存必须共享**，否则 `/api/transfer/history` 的 `/linode/instances`、`/api/lke` 的 `/pools` 等仍会各拉各的。

### 3.3 各 GET 的 429 / 失败兜底

- 每个缓存项建议保留 `freshTTL` 与 `maxStale` 两个时间：默认 `maxStale` 可为 24 小时（R/I 更长，I 永久）。超过 `freshTTL` 不立即删，而是在有旧值时后台刷新（SWR）；这样即使上游 429，页面仍有数据可见。
- 429 处理：读取 `Retry-After` 与 `X-RateLimit-Reset`，对**该账号 token** 设置冷却期 `cooldownUntil`；冷却期内所有请求不发上游、直接返回 stale（没有 stale 才向页面返回“请求过于频繁，请在 N 秒后重试”）。不要在同一分钟内反复重试。
- 5xx/网络错误：同样先回 stale；对无缓存的请求指数退避（如 1s → 2s → 4s → … 上限 60s，带抖动）。
- `Retry-After` / `X-RateLimit-Limit` 等响应头应记录到日志/指标，用于调 TTL 和并发预算。

### 3.4 失效：写操作之后

- 最小可用方案：**按账号 epoch**。每个账号维护一个自增 `epoch`（内存即可），缓存 key 带 epoch；任何 POST/PUT/DELETE 成功后对 `accountId` 自增，等价于清空该账号所有非永久缓存。跨账号/全局参考缓存不动。
- 更细：按资源 tag 失效（如修改实例只失效 `instances`, `instances:{id}`, `nodebalancers:{id}/configs`, `volumes`, `overview` 等），减少写后的缓存冷启动。
- 一定要在写成功后失效；若写请求超时/结果不确定，也建议失效（宁可下次多一次请求，也不要显示写前状态）。
- 重新生成 kubeconfig / 删除集群：清掉 `kubeSvc` 凭据缓存与 kubeconfig 缓存。
- 外部（Linode Cloud Manager）修改无法主动失效，只能靠 TTL 收敛；接受这一滞后。

### 3.5 持久化

- 目录：`server/data/cache/`（权限控制，不存 token；key 用 token 指纹）。
- 建议文件：
  - `reference.json`：regions、linode/lke types、lke versions、prices、public images（版本号 + 每条 `fetchedAt`）。
  - `invoices.json`：发票详情 + items（永久，带 LRU 上限 200）。
  - `transfer-monthly.json`：已结束月份实例流量（永久，LRU 上限可提高到 50000/按账号分区）。
  - 可选 `last-good-<accountId>.json`：核心列表（instances/nodebalancers/volumes/lke/vpcs/firewalls）的最近一次成功结果，用于重启后上游 429 时兜底展示；要标 `maxStale` 与“数据可能过期”。
- 写入使用临时文件 + rename（项目已有类似做法）；启动时加载后直接可用，不再 `refreshAllScopes` 时清空。schema 版本不匹配或 token 指纹变化则丢弃对应条目。
- **永久缓存只放真正不可变数据**（已出账发票、已结束月份流量），避免“永久”缓存下过期状态。

### 3.6 限速与轮询：和缓存配套的“必须改”

只加 TTL 不能阻止“第一次冷启动瞬间发 360 个请求”或 boot 轮询风暴，建议同时做：

1. **每账号请求调度器**（`server/rateLimit.js` 或 cache 统一入口）：
   - 每 token 独立令牌桶 + 并发上限（例如交互请求并发 4–6，后台刷新并发 1–2）。
   - 读取响应头 `X-RateLimit-Remaining` / `Reset`：余量低时暂停后台刷新；排队中的交互请求优先。
   - 默认保守预算，例如分页 GET 预算不超过限额的 50%，其余留给交互；限值以响应头为准，不写死 200/1600。
2. **`transfer/history` 冷启动改增量**：
   - 先返回已缓存部分 + `pending` 数量（或逐账号返回），后台按月份/实例顺序用低优先级队列填充；每月成功即落盘，下次重启复用。
   - 对单次请求限制最多新发 N 个（如 10–20 个）月度查询，其余排下一次刷新继续；避免一个请求内 `12I` 并发。
3. **boot 轮询**：`pollMs` 从 600ms 改 3–5s 起步，连续未就绪指数退避到 10–15s；单实例轮询去重；`getContext` 走 60s 缓存。
4. **实例动作轮询**：拆一个轻量 `GET /api/accounts/:a/instances/:id/status`（只调上游 `GET /linode/instances/{id}`，返回 `status`），TTL 3–5s；不要轮询整个 3 次调用的详情接口。或让详情轮询接受 `?fields=status`。
5. **LKE 详情轮询**：8s → 15–30s（配合详情上游缓存 15s）；集群就绪或用户主动操作后再立即刷新。
6. **列表加料懒化**：NodeBalancer 列表的 ports/health、LKE 列表的 pool 摘要等可先返回基础列表，打开详情再拉；若保留加料，至少让它走共享 `/configs`、`/pools` 缓存。
7. **`/api/transfer`**：当前月每实例 `/transfer` 已走共享缓存（60s）；对象存储 404 负缓存；`prices` 参考缓存。

### 3.7 前端侧（减少“无意义”请求）

- **不要启动即 `loadAll()`**：改为按当前页懒加载；概览需要所有计数时再加载，或先渲染已有/骨架、按空闲帧分批请求。`requestIdleCallback` 预取其它 tab 时走低优先级队列，不要与首屏抢。
- **修 LKE**：`onMounted` 里的 `loadResource('lke')` 加 `if (!res.loaded && !res.loading)`；或统一由 `app.js` 的 `ensureLoaded` 调度，避免每次切回 LKE 都重新拉 `A+K`。
- **整页刷新复用内存快照**：把 `store.res` 的最近结果与时间戳写入 `sessionStorage`（非敏感摘要），刷新后先渲染（标记“可能过期”），再在后台按 TTL 校验；`api()` 仍走服务端缓存。这样 F5 不闪、不打上游；但注意不要缓存凭据/密码等敏感内容。
- **前端请求去重**：同一资源同时只允许一个请求在飞（`loading` 已有雏形）；`loadAll` 与视图挂载重复调用要共用同一个 Promise；自动刷新跳过 `loading`/隐藏 tab 已有，再加 `document.visibilityState` 与“最近刷新时间 < 阈值则跳过”。
- **自动刷新策略**：概览自动刷新不要每次 `loadAll()`；至少依赖服务端 TTL 跳过新鲜缓存，或把各类资源分档（实例 30s、流量/账单 60s、维护 5min）。给每次自动刷新设“最小真实刷新间隔”，不要把用户手动刷新也变成全量。
- **手动刷新按钮**：可传 `force=1` 但服务端对同一 key 设最小强制间隔（如 5–10s）且走 single-flight；写操作后的读取必须 bypass stale/等刷新。
- **前端明细/瞬时缓存**：`billing.js` 的 invoice Map、`lke-explorer` 的 listCache 继续保留（省 SPA 内重复请求），但不要指望它们跨刷新。

### 3.8 可观测性与测试

- 给每个上游 GET 计数器：`requests_total`, `cache_hits`, `cache_stale`, `cache_misses`, `upstream_calls`, `upstream_429`, `stale_served`；暴露在受保护的路由或日志摘要中（不要暴露 token）。
- 响应可加 `X-Cache: hit|stale|miss`（以及 `X-Cache-Age`），便于浏览器 DevTools/测试验证。
- 用 `test/mock-api.js` 计数验证：
  - 同 key 并发 10 次 → 上游只 1 次；
  - `age < freshTTL` 重复请求 → 上游 0 次；
  - 过期后第一次返回 stale、后台只刷新 1 次；
  - 上游 429 + 有 stale → 返回 200 stale、无额外请求；无 stale → 429 与冷却生效；
  - 写成功 → 对应账号旧缓存不再返回，下一次读取拿到新值；
  - 换 token → 不复用旧 token 缓存；
  - 不同 `X-Filter`/days/分页 → key 不串；
  - 重启后 `reference`/`invoices`/`transfer-monthly` 仍可用。
- 验收目标（可按实际规模调）：热缓存下 30 秒内 F5 的 Linode 请求为 0；正常浏览每账号稳态 < 30 次/分钟；`transfer/history` 冷启动绝不在一分钟内突破限流；出现 429 时页面仍有数据（stale）而不是整块空白。

---

## 四、实施顺序建议

**Phase 0（先止血，低成本，优先做）**
1. `transfer/history`：现有 `monthOutCache`/`invoiceCache` 落盘；限制首次扇出（单次最多新发 N 个，用队列增量填充，不阻塞已缓存部分展示）。
2. boot 轮询 600ms → 3–5s 起步 + 指数退避；`getContext` 缓存 60s。
3. 实例动作轮询改用轻量状态接口（或暂时对详情接口使用 5s 缓存）。
4. 修 LKE `onMounted` 重复加载；移除/延迟启动时 `loadAll()`，或至少让自动刷新不重复全量。
5. 给 `/api/transfer` 的每实例本月 `/transfer`、对象存储 404 做短缓存/负缓存。

**Phase 1（核心，收益最大）**
6. 新增 `server/cache.js`：GET policy 表 + TTL + single-flight + SWR + stale-if-error + 429 cooldown + account epoch 失效；接入 `linodeFetch`（仅 GET）和 `listAll/fetchAll`。
7. 把现有 6 个特例缓存接入统一层：meta、public images、lke versions、prices、invoice、finished-month；补齐 `/linode/instances`、`/account`、`/account/transfer`、`/account/invoices`、`/lke/pools`、`/nodebalancers/configs` 等共享 key。
8. 选项接口（boot/lb/pg/lke）60s 结果缓存；聚合接口 overview/billing/transfer/history 结果缓存。
9. 前端：懒加载、sessionStorage 快照、去重、自动刷新分档。

**Phase 2（稳定性与可持续）**
10. 响应头驱动的每账号限流队列、优先级和并发上限（背景刷新让位于交互和写后刷新）。
11. 启动加载持久缓存、last-good 兜底、缓存指标/告警与测试补齐。
12. 逐步检查实际调用计数，调整 TTL/预算；处理限流恢复（`Retry-After`、`X-RateLimit-Reset`）。

---

## 五、附：建议的“最省事收益排序”

| 改动 | 预计省掉的请求 | 风险/说明 |
|---|---|---|
| 在 `linodeFetch` 做统一 GET 缓存（含 single-flight） | 重复 F5、切页、多组件共用同一上游数据（`/linode/instances` 被 6+ 处使用，`/account`、`/invoices` 各被 2 处使用） | 需正确 key、失效、429 兜底 |
| `transfer/history` 记录持久化 + 增量限速 | 冷启动 `12I` 月度请求 → 重启后 0；首次不再瞬间 360+ | 永久缓存只放已结束月份 |
| boot 轮询降频/退避 | 单主机 100 次/分钟的轮询 → 十几次/分钟 | 主机就绪延迟最多增加几秒 |
| `/api/transfer` 本月 per-instance `transfer` 缓存 + 404 负缓存 | 每次刷新 `I` 个请求 + 对象存储 2A 个 404 请求 | TTL 60s 足够；用量不是秒级 |
| 启动 `loadAll` 改懒加载/快照 + 修 LKE 切页 | 每次 F5 的 `9A+B+K`；每次切 LKE `A+K` | 首屏可先渲染骨架 |
| 实例动作轮询改轻量状态接口 | 轮询期间 3 次/5s → 1 次/3–5s | 新增只读路由/缓存 |
| 列表加料（NB configs、LKE pools）走共享缓存/懒化 | 每次列表刷新 B+K | 细节可能延迟到打开详情时 |
| 选项接口 60s 结果缓存 | 每次打开创建页 3–4+V；同时共享 `/regions` 等 | 写操作后失效 |

> 注：Kubernetes API（LKE Explorer）请求走集群 kubeconfig，不占 Linode API 的限额，但同样应有自己的超时/缓存/并发上限；本设计只把 `GET /lke/clusters/{id}/kubeconfig`（5 分钟凭据缓存）计入 Linode 侧。
