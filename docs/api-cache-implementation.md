# Linode API 缓存实现说明

对应设计：[api-cache-design.md](api-cache-design.md)、效果测算：[api-cache-impact.md](api-cache-impact.md)。

## 新增与修改

| 文件 | 内容 |
|---|---|
| `server/cache.js` | 新增统一 GET 缓存：策略表、single-flight、SWR、stale-if-error、429 冷却、token epoch 失效、负缓存、磁盘持久化 |
| `server/linode.js` | `linodeFetch` 接入缓存；GET 命中时重放 `onHeaders`（保留 scope 解析）；`cache:false` 跳过缓存；非 GET 自动失效该 token 的动态缓存；新增 `peekCached` |
| `server/index.js` | 以 `DATA_FILE` 同目录的 `cache/` 配置缓存；请求携带 `refresh=1` 时通过 AsyncLocalStorage 强制刷新；`/api/cache-stats` 只读统计；`/api/accounts/:a/instances/:id/status` 轻量状态接口；`transfer/history` 改为部分返回 + 后台预热；invoice 查询走持久缓存 |
| `server/boot.js` | `waitForInstance` 绕过缓存并指数退避（默认 3s 起，最大 12s）；boot 轮询/取 IP 都使用 `cache:false`；`getContext` 等读取由统一缓存自然共享 |
| `web/common.js` | `api()` 支持 force（GET 加 `refresh=1`）；`loadResource` 请求去重、支持 force；`loadMissing` |
| `web/app.js` | 启动不再无条件 `loadAll`，按 tab 依赖按需加载当前页；刷新按钮 force；所有 tab 依赖见 `TAB_DEPS` |
| `web/views/instances.js` | 电源动作状态轮询改调轻量 `/status`（1 次上游 GET，而不是详情 3 次） |
| `web/views/lke.js` | LKE 视图挂载检查 `loaded/loading`，不再重复拉取；详情轮询 8s→30s；手动刷新 force |
| `web/views/transfer.js` | 历史流量 `pending` 自动轮询（2.5s）并在图表上方显示补充进度；离开页面停止计时器 |
| `test/cache*.test.js` | 缓存单元测试、`linodeFetch` 接线测试、HTTP 集成测试 |

## 实际生效的 TTL（fresh，过期后 stale 期间可返回旧值并后台刷新）

- 参考数据（**全局，落盘 `reference.json`**）：`/regions`、`/linode/types` 24h；`/lke/versions`、`/lke/types` 6h；`/network-transfer/prices` 24h；公共 `/images?is_public=true` 6h。
- 不可变历史（**落盘**）：`/account/invoices/{id}` 与 `/items` 永久（`invoices.json`）；`/linode/instances/{id}/transfer/{y}/{m}` 永久（`monthly.json`）。
- 概览/账户相关（5min）：`/account`、`/account/transfer`、8 类资源列表、`/nodebalancers/{id}/configs`、`/lke/clusters/{id}/pools`、`/support/tickets`、当前月实例 `/transfer`、`/stats`；`/account/invoices`、`/account/maintenance` 30min；`/account/events`、工单详情 1min。
- 详情：实例详情 15s；LKE 集群 30s；NodeBalancer 30s；其余详情 1–5min（具体见 `server/cache.js` 的 `policyFor`）。
- 选项类接口不再单独整包缓存，但底层 `/linode/instances`、`/profile/sshkeys`、`/networking/firewalls`、`/vpcs`、`/lke/types` 等全部共享上面的缓存，效果等同。
- 404 负缓存：`/object-storage/transfer`、`/object-storage/buckets`（10min）；ACL 的 404/400（10min）。到期后会重新请求。
- 未知 GET 默认 30s 缓存、24h stale 窗口，防止未来新增接口绕过缓存。

## 失效

- 所有非 GET 请求（POST/PUT/DELETE）都作用于 token：在请求前后 `invalidateToken(token)` 自增 epoch，并删除该 token 的动态（非持久）条目。下一次读取必然回到 Linode。
- 持久缓存（reference/invoices/monthly）不随写 epoch 失效；token 变化会因 key 使用 token 哈希指纹而自然隔离。
- 请求失败不会写缓存；429/5xx/网络错误在 stale 窗口内返回旧值。401/403/404 不参与 stale-if-error（指定的负缓存除外）。

## 环境变量

| 变量 | 默认 | 说明 |
|---|---:|---|
| `HISTORY_WARM_GAP_MS` | 500 | `transfer/history` 后台预热相邻任务的全局最小间隔（1 个请求/间隔，约 120 次/分钟上限） |
| `CACHE_FORCE_MIN_INTERVAL_MS` | 5000 | 手动 force 刷新的同 key 最小间隔 |
| `BOOT_POLL_MS` | 3000 | boot 状态轮询起始间隔（测试可设小） |
| `BOOT_POLL_MAX_MS` | 12000 | boot 轮询指数退避上限 |

调试：登录后访问 `GET /api/cache-stats` 可看到 `hits / staleHits / misses / upstreamCalls / coalesced / negativeHits / staleOnError / rateLimited / forceRequests / entries / groups` 等计数。响应 `console` 日志不打印 token。

## 行为变化

- 手动「刷新」按钮/列表 `refresh` 会带 `refresh=1`，服务端绕过 fresh/stale 缓存（但 5s 内重复点击共用上次结果，并且 single-flight）。
- 自动刷新（列表 30s、概览等 60s）不带 force，受服务端 TTL 合并，因此实际请求 Linode 的频率是 `max(自动刷新间隔, TTL)`；页面仍按界面显示的间隔请求本面板接口（通常直接命中缓存）。
- 整页刷新不再无条件加载 8 类资源；只有概览会加载所有资源与工单，其它 tab 只加载它实际引用的资源（例：实例页会加载 instances + volumes；VPC 页会加载 vpcs + instances + nodebalancers）。
- `/api/transfer/history` 响应新增 `pending` 与 `total`；曲线可能先显示部分月份，`pending` 归零前前端每 2.5s 自动重新获取（服务端会同时后台预热）。已缓存/已落盘的月份不会重新请求。
- 数据文件位置：`<DATA_FILE 所在目录>/cache/{reference,invoices,monthly}.json`（默认 `server/data/cache/`，该目录已被 `.gitignore` 忽略）。文件内不保存 token，只有 token 哈希前缀和响应数据。

## 验证

- `npm test` 的 53 个测试全部通过（含新增的 cache 单元/接线/集成测试）。
- 新集成测试使用 `server/data` 同目录临时缓存验证：同 TTL 内第二次 `/api/instances` 不增加 `upstreamCalls`；`refresh=1` 能强制刷新；写操作后列表重新请求；`transfer/history` 首次返回 `pending>0`，后台预热后 `pending=0` 且历史数据有值。
- `test/lke.integration.test.js` 单独运行也通过。
