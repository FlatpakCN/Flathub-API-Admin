# Flathub API Admin 无服务器迁移方案

基线为 `main` 的 `fd61cada18fbe34b2fe1a0227fb0f5f6a87f6aea`，腾讯云产品资料核对于 2026 年 12 月 6 日。

## 1. 推荐架构

采用 **EdgeOne Makers Node.js Cloud Functions + 腾讯云云数据库 MySQL 5.7 公网地址**。复用现有 Express、Vue 管理后台、CNB 触发器及腾讯云 COS。线上运行由托管服务承担，数据库通过公网 TCP 和 TLS 连接，无需部署 CVM、Nginx 或配置 VPC 内网连通。

```text
管理后台 Vue 静态站 ──┐
主站、Apps 与公共调用方 ─┴─ HTTPS api.flatpak.cn ── EdgeOne Makers Node.js 云函数
                                                        ├─ TLS ── 云数据库 MySQL 5.7 公网地址
                                                        ├─ HTTPS ── COS、Flathub、Logto、DeepSeek
CNB 定时任务和手动按钮 ───── HTTPS 签名请求 ────────────┘

浏览器 ── 短期签名或临时授权 ── COS 上传、下载
```

腾讯云文档明确支持 Node.js 函数直接导出 Express 实例，并提供连接 MySQL 的官方模板。采用 `cloud-functions/` 的 Node.js 运行时承载业务。Makers 文档给出的请求和响应 body 上限均为 6 MB，默认单次执行 30 秒，因此文件与长任务分别采用 COS 直传和可续跑的批处理。 [Node Functions 与 MySQL 示例](https://pages.edgeone.ai/zh/document/node-functions) · [Cloud Functions 使用限制](https://pages.edgeone.ai/zh/document/cloud-functions)

### 公网接入与上线条件

- 取 MySQL 控制台给出的**公网主机名和外网端口**配置 `DB_HOST`、`DB_PORT`。数据库规格确认支持 SSL 后，用腾讯云 CA 校验证书，证书与连接名匹配时开启主机名校验。生产和预览使用分开的凭据与数据，运行账号只授予所需业务表权限，迁移脚本使用单独账号。 [MySQL 外网连接](https://cloud.tencent.com/document/product/236/102006) · [SSL 设置与架构支持](https://intl.cloud.tencent.com/zh/document/product/236/48452)
- 第一个验证在目标地域部署受限测试函数，用 `mysql2/promise` 连接目标公网端口，验证 TLS、`SELECT 1`、测试事务的写入与回滚、空闲后重连和并发冷启动。确认平台能提供可用于安全组的稳定源地址或已公布的范围，并以多实例的实际连接记录核对。Makers 的部署地域与加速区域和套餐相关，广州或新加坡只是默认候选，按实际数据库地域和访问链路测量。公网地址、证书和账号需要在实施时从控制台取得。 [函数部署地域](https://pages.edgeone.ai/zh/document/cloud-functions) · [云数据库安全组与公网接入](https://cloud.tencent.com/document/product/236/102006)
- 连接池按热实例复用，建议从每实例 2～3 条连接起测，依据数据库可用连接数、实例并发、任务峰值与冷启动余量调整。限制获取连接的等待时间和队列长度，为管理任务和迁移预留连接数，分别测量连接建立耗时、查询耗时及失败率。
- **兜底只在直连受阻时启用。** 若目标套餐无法提供可放行的出口范围，或公网端口实测不可达，保留 EdgeOne 的域名和入口，由腾讯云 SCF Web 函数承载同一套 Express，配置固定公网出口 IP，再走同一个 MySQL 公网地址。EdgeOne 到 SCF 使用鉴权的函数 URL，保留请求方法、查询参数、业务身份、Cookie、状态码和响应头。采用 CAM 时，平台签名与业务 Bearer 分开传递。若必须全部运行在 EdgeOne，直连验证就是切流条件。 [SCF 公网与固定出口组合](https://cloud.tencent.com/document/product/583/123457) · [函数 URL 鉴权](https://cloud.tencent.com/document/product/583/96100)

## 2. 项目走查

仓库包含 Express 后端、Vue 3/Vite 管理前端、CNB 部署和定时流水线、数据库初始化及增量 SQL、旧备份检查脚本和接口文档。现有路由注册了 37 条公共或用户侧接口、81 条管理接口，另有 `/health`。数据库初始化脚本定义了 26 张业务表，实际生产表和索引以迁移前的源库盘点为准。

| 模块 | 现有实现与迁移影响 |
| --- | --- |
| HTTP 入口 | `backend/src/app.js` 创建 HTTP Server，挂载 `/api/v2`、`/api/admin`、`/health` 和 `/uploads`。启动时建表、写种子、加载敏感词并回收进程内翻译任务。迁移时拆出函数入口、开发监听和独立数据库迁移。 [入口](backend/src/app.js) |
| 应用目录与运营 | `apps_original` 存 Flathub 原始元数据，`apps_localized` 存汉化和运营覆盖。搜索、分类、精选、收藏集缓存、推荐和仪表盘复用这两层数据，须保持可见性、排序、语言回退与字段类型。 [公共路由](backend/src/routes/public.js) · [应用服务](backend/src/services/appService.js) |
| 账号与社区 | 本地 JWT、Logto/Jumbotron 单点登录、跨子域 Cookie、角色权限、操作日志、评论和一级回复、通知、账户收藏和应用集。登录及停用账号、敏感词和计数都涉及多实例一致性。 [管理路由](backend/src/routes/admin.js) · [Logto 中间件](backend/src/middleware/logtoAuth.js) · [会话控制器](backend/src/controllers/sessionController.js) |
| 同步与翻译 | CNB 已负责定时同步及手动触发。同步包含 `incremental`、`meta`、`full`、`full-meta`、`media`、`update` 六种模式。后台批量翻译用内存队列推进，任务表存进度，流水线还会调用同一翻译服务。 [CNB 配置](.cnb.yml) · [手动触发配置](.cnb/web_trigger.yml) · [翻译任务](backend/src/services/translateTaskService.js) |
| 媒体和备份 | 上游同步和后台上传已有 COS 实现，仍存在本地 `uploads/` 回退。应用备份用本地 `backups/`、系统 `tar` 和后台 Promise，包内包含五张应用相关表和本地媒体。这些在运行时生成的文件须从现网盘点。 [媒体工具](backend/src/utils/mediaHelper.js) · [备份任务](backend/src/services/backupTaskManager.js) |
| 前端和发布 | Vue 前端目前由 CNB 构建 `frontend/dist` 发布到 EdgeOne，生产 API 基址是 `https://api.flatpak.cn`。前端已通过轮询查看任务，可复用。需适配 COS 文件传输并保留现有路由与业务界面。 [前端 API](frontend/src/api/admin.js) · [备份页面](frontend/src/views/ConfigBackup.vue) · [CNB 配置](.cnb.yml) |

历史自建应用按照下架数据处理，公共目录、收藏集、精选和详情沿用各自的下架响应。存量导入跳过废弃的应用构建配置。

## 3. 函数入口与接口兼容

1. 从 `backend/src/app.js` 提取只组装 Express 的入口，沿用路由、中间件、响应格式和错误码。使用 `cloud-functions/api/[[default]].js` 导出 Express 实例，由本地开发入口负责监听。预览环境确认 Makers 传入 Express 的路径是否带挂载前缀，保证 `/api/v2` 和 `/api/admin` 沿用原路径。单独映射 `/health`，检查 SPA 回退不会吞掉 API 的 404。通过控制台注入运行配置，构建阶段只拿前端所需公开配置。 [Node Functions 路由与 Express 接入](https://pages.edgeone.ai/zh/document/node-functions)
2. 用独立、版本化的 SQL 迁移命令完成建表、升级、种子和敏感词初始化。预生产和空库分别演练，显式提供首次管理员凭据。热实例可以复用连接池与 JWKS 等缓存，账号停用、角色变更和敏感词规则更新须通过数据库状态或版本对所有实例生效。
3. 公共和后台调用继续使用现有 API 域名，保持 Logto issuer、audience、用户绑定和 `flathub_session` 的域、路径、过期及清除语义。代理只接受平台可信的客户端 IP，复测带 Cookie 的 CORS、预检请求和写操作来源检查。密钥相同且 ID 与数据完整迁移时，可验证现有 JWT 和会话延续。
4. 将进程内限流改为共享限流。首版以 MySQL 原子计数保留登录、评论、收藏、头像等按用户或客户端 IP 的规则；在实例外按期清理过期窗口。应用和应用集的日访问去重由唯一键与事务保障，使用按既有日界线计算的日期和带密钥的 IP 摘要。评论触发通知、登录审计等必需副作用在返回前提交，或先写入可恢复队列。默认绕过管理 API、登录态接口和有访问计数副作用的路径的边缘缓存。
5. 检查列表详情模式、精选、缓存数据和后台导出等大响应的实际序列化大小。保留现有分页和返回形态；若合法请求会超过平台限制，协调分批或签名下载的兼容交付并测调用方。旧的 20 MB 媒体上传及 2 GB 备份上传在第 6 节处理。

## 4. PostgreSQL 到 MySQL 5.7

这是一次 SQL、数据模型及行为迁移。改动覆盖初始化、独立迁移、控制器、鉴权、同步、翻译、备份和维护脚本。复用现有业务函数，在语句和结果边界完成方言与类型转换。

| PostgreSQL 依赖 | MySQL 5.7 做法 |
| --- | --- |
| `pg`、`$n`、`rows/rowCount` | 使用 `mysql2/promise`、`?` 和绑定参数，明确封装读取与写入结果。重复参数按位置传入，事务内统一使用已获取的连接。动态排序和字段名使用已有业务白名单。 |
| `SERIAL`、`BOOLEAN`、时间与文本 | 用 `AUTO_INCREMENT` 保留旧 ID，写入后校准自增值。将驱动的 0/1 转回接口布尔值，保留可空字段。按源库实际时区转换历史时间，数据库会话统一 UTC，接口和按日统计保持已有语义。按现有长度分布选 `TEXT/LONGTEXT`，验证严格 SQL 模式下的边界数据。 |
| `JSONB`、数组默认值、JSON 提取和合并 | 用原生 `JSON`，应用显式写入 `[]` 或 `{}`，区分 SQL NULL、JSON null、空数组和空对象。改写 `->>`、`jsonb_array_elements_text` 和 JSON 合并。同步更新时保留 `_localLogo`、`_localScreenshots`、`_customLogo` 与历史来源标记。 [MySQL 5.7 JSON 规则](https://docs.oracle.com/cd/E17952_01/mysql-5.7-en/json.html) |
| `ON CONFLICT`、`RETURNING`、删除级联 | 用唯一键和明确的 `ON DUPLICATE KEY UPDATE` 表达幂等，验证重复键、未改变值和未找到行的差别。自增插入使用 `insertId`，更新或删除需要旧数据时在同一事务内锁定读取。显式建 InnoDB 外键，校验角色权限、评论回复、通知、应用集成员和访问记录的删除关系。 |
| `ILIKE`、`pg_trgm`、GIN 和 JSON 数组筛选 | 首版用明确排序规则的 `LIKE` 保留中文、英文和转义行为，保留分类和标签的子串匹配。分类和关键词可维护应用关联表，按同一事务更新，避免全库展开 JSON。使用真实数据检查执行计划和延迟，再决定是否增加全文索引。 |
| `ANY($n)`、`FILTER`、`IS DISTINCT FROM`、`NULLS LAST` | 按元素生成参数化 `IN` 并显式处理空数组，用条件聚合、空值安全比较、排序表达式与稳定的第二排序键保持结果一致。检查 `ONLY_FULL_GROUP_BY`、日期区间、`COUNT` 返回类型和仪表盘的统计边界。 |
| DDL 与数据修复 | 从源表结构和历史迁移合并出 MySQL 5.7 基线，使用 `utf8mb4`，分开选择标识与搜索的排序规则。处理 `system_config.key` 等需引用的列名，盘点大小写冲突、索引字节长度、尾部空格和孤儿引用。在目标实例验证 JSON 小版本行为，并避开 `JSON_TABLE`、CTE、窗口函数及 `SKIP LOCKED` 等 8.0 功能。 [MySQL 5.7 建表规则](https://docs.oracle.com/cd/E17952_01/mysql-5.7-en/create-table.html) |

存量数据库存在时，为 26 张表逐表维护字段映射和校验。优先核对本地化内容、角色与权限、Logto 用户绑定、评论与通知、收藏与用户应用集、敏感词、访问统计和系统配置。官方应用数据和缓存也默认迁移，避免切换时目录不完整。用一致性快照导出，分批导入并记录校验和与断点。按行数、主键与外键、规范化 JSON 摘要和 API 对照验收。腾讯云 DTS 当前的迁移矩阵未列出 PostgreSQL 到 MySQL，方案采用显式转换脚本。 [DTS 支持矩阵](https://cloud.tencent.com/document/product/571/58686)

腾讯云仍列出 MySQL 5.7，最新生命周期计划列出的扩展支持起始时间为 **2028 年 1 月 1 日**，预计 **2030 年 7 月 1 日停止新购**。本次以 5.7 为开发与验收目标，通过独立迁移脚本保留以后升级的路径。 [实例购买说明](https://cloud.tencent.com/document/product/236/46433) · [版本生命周期计划](https://cloud.tencent.com/document/product/236/131236)

## 5. 同步、翻译和任务执行

- 保留 CNB 现有每 6 小时增量同步后翻译、每周一 04:00 刷新版本元数据，以及分支页六种同步模式和独立翻译按钮，时区为 `Asia/Shanghai`。CNB 从密钥管理读取任务调用凭据，经 HTTPS 调用受签名保护的入队和批处理接口，无需配置数据库密码或直接连接 MySQL。Makers 的定时配置文档注明最小间隔为一天，现有频率以 CNB 为准。 [CNB 定时任务](https://docs.cnb.cool/zh/build/crontab.html) · [Makers 定时配置](https://cloud.tencent.com/document/product/1552/127389)
- 管理员新增任务时，先保存任务和幂等键再返回任务 ID。CNB 触发批处理并为遗留任务提供定时补跑。首版可按业务接受度设置五分钟或更长的补跑周期，后台立即显示排队状态。批次调用只处理有限应用数或转换单位，接近执行预算时保存进度并结束。CNB 可持续调用下一批，下一轮也能接续。调度端失败、重试或重复请求均能安全恢复。
- 用 MySQL 持久化任务、分片游标、尝试次数、下一次重试时间、租约及取消标志。通过唯一键与短事务领取任务，多实例只接受有效租约持有者的状态提交。外部 HTTP 访问在事务外执行，结果写入和进度提交放在同一事务。以任务和应用作为写入幂等标识，重试不会重复计数或覆盖最新人工汉化。
- 同步批次按原模式保留官方元数据、版本历史、媒体缺失补齐、刷新收藏集及分类／关键词／开发者／精选的规则。控制 Flathub、DeepSeek 和 COS 的并发及重试速率，保留同步日志、翻译明细及取消状态。前端继续轮询，替代进程内 `setImmediate`、活动任务 Map 和请求返回后的后台工作。

## 6. COS 媒体与备份

| 范围 | 实施方式 |
| --- | --- |
| 图标、截图、头像与历史链接 | 将原服务的本地媒体、现有 COS 对象和数据库引用列成清单，回填可读的 COS URL。已在 COS 的对象优先复用。旧 `/uploads/...` 通过受限路径映射跳转到 COS，直至调用方完成更新。无 COS 或上传失败时，按资源类型保留已有效的引用或原始上游地址，并记录可重试的任务。 |
| 后台上传和下载 | 浏览器直传 COS。函数校验权限后签发仅限指定对象与操作的短期授权，客户端完成后回传对象标识，函数校验对象大小、类型和归属再写业务引用。备份支持分块上传，下载先带 Authorization 请求签名链接。更新前端备份页面，避免把管理 JWT 放入下载 URL。小尺寸头像可兼容当前 dataURL 请求。 [COS 预签名 URL](https://cloud.tencent.com/document/product/436/68284) · [COS 临时密钥](https://cloud.tencent.com/document/product/436/68283) |
| 应用级备份与恢复 | 保留后台任务入口和进度查看。旧 `.tar.gz` 支持经私有 COS 上传后解析，使用流式归档库和受限格式校验。导出 `apps_original`、`apps_localized`、`meta_localized`、`collection_localized`、`app_picks_localized` 及关联媒体清单，按一致快照生成版本化归档并写入 COS。大备份按主键和对象切片检查点推进；跨函数批次的导出使用预先固定的快照数据，避免文件内容随线上更新变化。 |
| 恢复与整库灾备 | 应用备份先导入暂存表和暂存对象前缀，校验格式、清单、记录数及约束。维护窗口内以事务应用变更，避免 `TRUNCATE` 的隐式提交和对用户关联数据的级联影响。历史包缺表与空表分别处理。事务应用超出预算时，使用独立目标库完成恢复、校验和受控切换。整库恢复使用腾讯云的数据与日志备份，选型时确认 MySQL 5.7 对应规格支持所需的指定时间回档。COS 的对象保留周期与回档窗口协调。 [MySQL 自动备份](https://cloud.tencent.com/document/product/236/35172) · [MySQL 回档](https://cloud.tencent.com/document/product/236/7276) |

## 7. 实施顺序与验收

| 阶段 | 交付与验收 |
| --- | --- |
| P0 公网连通性 | 在目标加速区域验证 MySQL 公网和 TLS、来源范围、连接池压力、真实域名／Cookie 传递及 Flathub、Logto、DeepSeek、COS 的网络访问。用最小 Express 函数验证 Node 运行时、包构建和路径前缀，再确定是否启用固定出口兜底。 |
| P1 数据库与只读 API | 建成 MySQL 5.7 完整结构与导入脚本。用脱敏样本对照应用详情、搜索、分类、精选、收藏集和排行，覆盖隐藏、推荐、自建来源过滤、空值、旧 JSON、大小写、中文和分页边界。驱动和查询测试使用真实 MySQL 5.7 实例。 |
| P2 写入、账号与文件 | 验证旧 JWT、Logto 首次登录和既有绑定、Cookie 续期退出、权限拒绝、账号停用、评论回复通知、收藏幂等、应用集上限、限流及访问计数去重。验证 COS 上传校验、旧媒体链接、签名下载及历史归档恢复。 |
| P3 长任务与发布 | 用同一作业模拟重复触发、并发领取、超时、租约失效、途中取消和冷启动，确认可恢复且保留库内进度。CNB 提交包含前端静态资源、函数、运行依赖和 `edgeone.json` 的构建产物，使用独立预览环境验收。配置函数 5xx、上游错误、任务积压、数据库连接和慢查询的监控。 [EdgeOne CLI 与构建产物](https://makers.edgeone.link/document/edgeone-cli) |
| P4 数据割接 | 预演一次完整迁移和回退并测量耗时。正式切换时冻结旧库的写入、旧 CNB 任务及 GET 引起的计数写入，从一致性快照导入并复核。先将生产域名切到新入口并做只读烟测，确认后开放写入及调度。继续保留旧库、旧服务版本和媒体快照至回退窗口结束。 |

**回退以第一次新库写入为界。** 开放写入前，可直接切回旧入口。新库一旦有业务写入，先停新写入和任务、保留新库快照，按演练验证的写入审计或增量导出把新增与修改同步回旧库后再切换。若反向脚本覆盖不到新增功能，保留新库作为数据源并回退到已验证的新库兼容版本，避免丢失评论、收藏、账号或管理编辑。

正式开工以公网直连验证为第一批工作。生产数据量、函数加速区和套餐、CDB 连接上限、现有 COS 存量及可接受的写入冻结时间，均在实施前取实际值。成本以 MySQL 实例、EdgeOne 调用与流量、COS 存储和流量为主，启用兜底时再计 SCF 和公网出口资源。


## 8. 当前实施与部署

实际部署使用 EdgeOne Makers 承载全部现有 HTTP 路由，以及 CNB 托管任务执行 Flathub 同步、翻译与备份。CNB 作业继续使用现有私有密钥导入，从环境变量直接连接 MySQL。此实现复用已有长运行的作业，避免在 EdgeOne 请求期间处理整个备份，同时保留周期和手动同步入口。队列消费默认每五分钟运行。切换前确认两边的公网访问和数据库安全组均已配置。

### 运行时环境变量

EdgeOne 通过函数入口把请求交给 Express，无需设置 HTTP 服务端口。`PORT` 仅用于本地启动，默认值为 `3000`。`DB_PORT` 用于连接 MySQL，请填写数据库控制台显示的公网端口。

| 环境变量 | 用途 |
| --- | --- |
| `DB_HOST`、`DB_PORT` | 云数据库控制台显示的公网主机名和实际端口 |
| `DB_NAME`、`DB_USER`、`DB_PASSWORD` | 数据库名和最小权限账号 |
| `DB_SSL`、`DB_SSL_CA_BASE64` | 公网连接使用 `true`。将腾讯云 CA PEM 转为单行 Base64 后注入 |
| `DB_SSL_VERIFY_IDENTITY` | 默认 `true` 校验主机名。证书经控制台确认仅支持 CA 校验时可设为 `false`，证书链仍需通过校验 |
| `DB_CONNECTION_LIMIT`、`DB_CONNECT_TIMEOUT_MS`、`DB_QUEUE_LIMIT` | 默认 3 条连接、连接超时 5000 毫秒、连接队列 16。CNB 任务执行器至少使用 2 条连接 |
| `JWT_SECRET`、`SUPER_ADMIN_PASSWORD` | 生产签名密钥和首次建库管理员密码。沿用当前有效签名密钥可延续已有会话 |
| `COOKIE_DOMAIN`、`CORS_ORIGINS`、`TRUST_PROXY_HOPS` | 现网 Cookie 域、额外跨域白名单和可信代理跳数。以预览实测的客户端 IP 传递为准 |
| `COS_SECRET_ID`、`COS_SECRET_KEY`、`COS_BUCKET`、`COS_REGION`、`COS_URL` | 媒体 COS 账号、桶和访问域名。为浏览器按现有管理站域名配置 COS PUT CORS，清理过期 `incoming/` 对象 |
| `COS_BACKUP_BUCKET`、`COS_BACKUP_REGION` | 私有备份桶及地域，给作业和函数授予所需对象权限。既有应用级归档可置于桶内 `backups/` 前缀 |

在 EdgeOne 对应项目环境和 CNB 私有密钥中分别配置变量。前端构建只使用原有的 `VITE_API_BASE_URL` 等公开配置。

### 建库、导入与构建

- 空库初始化使用 `npm --prefix backend ci` 后执行 `npm --prefix backend run migrate`。线上迁移作业设置 `NODE_ENV=production` 并提供首次管理员密码。建库结束后，运行账号只保留业务所需权限。
- 存量数据库从空 MySQL 库开始，安装含开发依赖的后端包，并执行 `npm --prefix backend run import:postgres`。配置 `SOURCE_DB_HOST`、`SOURCE_DB_PORT`、`SOURCE_DB_NAME`、`SOURCE_DB_USER`、`SOURCE_DB_PASSWORD`、可选的 `SOURCE_DB_SCHEMA`、`SOURCE_DB_SSL`、`SOURCE_DB_SSL_CA_BASE64`，以及 PostgreSQL 历史无时区时间所用的 `SOURCE_DB_TIMEZONE`。源端使用只读快照，目标端按表校验行数并在同一事务中导入。旧运行中的任务标为中断，需按业务重提。
- 原服务的 `/uploads/...` 文件按相同相对路径迁至媒体桶的 `legacy-uploads/`，已有链接由同路径跳转到 COS。应用级备份归档保存五张应用表和其中的 COS 引用，历史归档内的本地媒体在恢复时上传。COS 数据保留依赖桶策略。
- 运行 `npm --prefix frontend ci` 和 `npm --prefix frontend run build:edgeone` 得到 `frontend/dist`。部署产物包含 Vue 静态文件、Express 云函数入口和运行依赖清单。CI 延续 CNB 中的 EdgeOne 项目绑定。预发布先核对项目依赖安装、函数路由、数据库 TLS、真实客户端 IP、Cookie 与 COS，再绑定或切换 `api.flatpak.cn`。
- 部署产物同时包含公开目录 Edge Function。预览部署后，对同一访问节点连续请求 `/api/v2/catalog?section=collections&limit=8`，确认响应 `X-Catalog-Cache` 从 `MISS` 变为 `HIT`，并核对命中时没有新的 `/api/v2/app-collections` 云函数日志。首次填充与命中之间预留缓存写入时间，并绕过浏览器缓存。精选及分类缓存 5 分钟，排行及应用集缓存 1 分钟。

为保持既有调用方式，小文件继续通过原 multipart 上传。超过 4 MB 的自带后台页面通过同一 API 申请 COS 直传，上传完成后回到原 API 获取原响应结构。单请求超过 EdgeOne 6 MB 上限的第三方 multipart 调用也需采用直传流程。备份下载保留原路径，授权后返回 COS 短期链接，原下载入口可跟随重定向。 [Cloud Functions 上限](https://pages.edgeone.ai/zh/document/cloud-functions)
