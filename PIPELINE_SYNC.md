# 使用 CNB 流水线自动同步 Flathub 元数据

本仓库已配置 [CNB 云原生构建](https://docs.cnb.cool/zh/build/intro.html) 流水线，定时自动从
Flathub 官方 API 同步应用元数据（应用信息、收藏集、分类、关键词、开发者、App Picks）到本地
MySQL 5.7，无需依赖后端进程内的 node-cron 或人工点击。

## 一、工作原理

```
┌─────────────────────────── CNB 流水线（.cnb.yml） ───────────────────────────┐
│                                                                              │
│  定时任务 "crontab: 0 */6 * * *"（Asia/Shanghai，可改）                        │
│  手动按钮 web_trigger_sync_*（分支详情页，见 .cnb/web_trigger.yml）            │
│        │                                                                     │
│        ▼                                                                     │
│   Docker 容器（node22）                                                       │
│    ├─ cd backend && npm i         安装后端依赖                                │
│    ├─ node scripts/syncNow.js     无头同步脚本（不启动 HTTP 服务）             │
│    │    ├─ initDatabase()          确保数据库表存在（幂等）                    │
│    │    ├─ fullSync / incrementalSync（backend/src/services/syncService.js）  │
│    │    │    └─ 拉取 Flathub 官方 API → UPSERT 写入 MySQL 5.7                 │
│    │    └─ 退出码 0/1              成功/失败直接反映在流水线结果中              │
│    └─ node scripts/translateNow.js AI 翻译未汉化应用（增量同步流水线自动执行）  │
│         ├─ DeepSeek 配置：直接读数据库 system_config（后台「AI 配置」页面）    │
│         ├─ 任务进度写入 translation_jobs 表（后台「翻译日志」页面实时查看）    │
│         └─ --max-minutes 330      到时优雅停止，未完成应用下次继续             │
└──────────────────────────┬───────────────────────────────────────────────────┘
                           ▼
               MySQL 5.7（DB_HOST/DB_PORT/DB_NAME/...）
```

- 同步逻辑复用后端已有的 `fullSync` / `incrementalSync`（`backend/src/services/syncService.js`），
  与后端 HTTP 服务完全同源，行为一致。
- 数据库凭据等敏感变量通过 `imports` 从**私有密钥仓库**注入，不写入本仓库。

## 二、同步模式与自动翻译

| 模式 | 命令 | 说明 |
|------|------|------|
| 增量（默认） | `node scripts/syncNow.js incremental` | 只拉取 Flathub 上**新增**的应用详情，同时始终刷新 Meta 缓存（收藏集/分类/关键词/开发者/App Picks）。对 Flathub 压力小，适合周期自动化 |
| 仅 Meta | `node scripts/syncNow.js meta` | 只刷新收藏集/分类/关键词/开发者/App Picks，**完全不碰应用列表与媒体**（不会向 COS 传任何文件） |
| 全量 | `node scripts/syncNow.js full` | 全量拉取所有应用详情（数千个应用，耗时长），媒体重新下载并上传 COS |
| 全量（不含媒体） | `node scripts/syncNow.js full-meta` | 全量重新拉取所有应用的**文本元数据**，但**跳过 LOGO/截图**（不下载、不上传 COS，也不产生 `/uploads` 路径）。UPSERT 会保留库中已有的 `_localLogo` / `_localScreenshots`，适合只想刷新名称/描述/版本等信息时使用。别名：`full-nomedia` / `full-no-media` / `fullmeta` |
| 媒体补齐 | `node scripts/syncNow.js media` | **只**对 LOGO/截图「缺失」或「仍停留在 `/uploads/` 本地路径」的应用重新下载媒体并上传 COS，不重新拉取全部应用。要求 COS 配置可用，否则直接失败 |
| 更新元数据 | `node scripts/syncNow.js update` | 刷新已入库 Flathub 应用的文本元数据（版本历史、摘要、描述、许可证等）。每周一 04:00 自动执行，也可手动触发 |
| FlatPark 补充源 | `node scripts/syncNow.js flatpark` | 根据 FlatPark 签名仓库的 stable 应用和 AppStream 补齐目录，复用中文本地化，图标、截图上传站点 COS，原始 `.flatpakref` 上传独立 COS 桶（`https://dl.flatpak.cn`）。Flathub 同 ID 应用优先 |
| AI 翻译 | `node scripts/translateNow.js [--max-minutes N]` | 对所有未汉化应用执行 AI 翻译（5条/批，失败自动单条重试）。**增量同步流水线（定时任务与手动增量按钮）在同步完成后自动执行此步骤**；也可通过分支详情页「AI 翻译未汉化应用」按钮单独触发。任务进度写入 `translation_jobs` 表，后台「翻译日志」页面可实时查看 |

> 增量/全量同步写入 `apps_original` 表（UPSERT），**永不修改** `apps_localized`（管理员本地化数据）；
> 翻译任务通过 UPSERT 只写入 `summary_zh` / `description_zh`，不影响管理员手工编辑的其他字段。
> `full-meta` 模式固定跳过媒体（即使设置 `SYNC_MEDIA=1` 也会被忽略），因此不会触碰 COS。
>
> **DeepSeek 配置**：流水线直接读取数据库 `system_config` 中的 `deepseek_*` 配置（`backend/src/services/aiService.js`），
> 与后台「系统配置 → AI 配置」页面是同一份，**无需在密钥仓库中重复配置**——在后台保存一次即可，
> HTTP 服务与流水线共用。若流水线报"DeepSeek API Key 未配置"，去后台 AI 配置页保存后重试即可。
> 翻译任务全局互斥：同一时刻只允许一个翻译任务运行（后台提交或流水线触发），避免重复翻译与相互覆盖。

### FlatPark 预检与试跑

执行环境需要 `flatpak` 命令。现有增量流水线在 Flathub 同步与 AI 翻译之间运行 FlatPark 任务。主分支的同步配置或 FlatPark 同步实现变更时，CNB 也会单独运行一次 FlatPark 同步。FlatPark 的同步结果记在 `sync_logs`，上游读取失败时保留最后成功的数据，后续翻译可以继续。

```bash
# 1. 预检：只对比两边线上目录，不写库、不上传任何文件
node backend/scripts/syncNow.js flatpark --dry-run --upstream-only

# 2. 预览新增、重合、待转为 Flathub 和下架条目（仍不写库、不上传）
node backend/scripts/syncNow.js flatpark --dry-run

# 3. 小批量验证：最多处理 5 个应用，包含 .flatpakref 补传
node backend/scripts/syncNow.js flatpark --limit=5

# 4. 抽查新桶对象（路径中的 SHA256 应与文件内容一致）
curl -I "https://dl.flatpak.cn/apps/<app_id>/flatpakref/<sha256>/<app_id>.flatpakref"
```

完整的 FlatPark 同步会标记已下架应用，保留原有记录、人工本地化和关联数据。站内搜索与列表移除这些应用，详情仍可查询，安装链接随下架状态撤下。后续 Flathub 增量同步发现同 ID 应用时会接管原记录。

### FlatPark `.flatpakref` 独立 COS 桶

图标、截图等站点媒体继续使用原有 `COS_BUCKET / COS_REGION / COS_URL` 配置；`.flatpakref` 单独上传到 `FLATPAKREF_COS_BUCKET`，下载域名为 `FLATPAKREF_COS_URL`（生产为 `https://dl.flatpak.cn`）。

- 对象路径固定为 `apps/<app_id>/flatpakref/<sha256>/<app_id>.flatpakref`，MIME 为 `application/vnd.flatpak.ref`；
- 文件原样上传，保留上游 `GPGKey` 与 `RuntimeRepo`（运行时仓库仍指向 Flathub）；
- 只有上传成功后才把地址写入 `apps_original.metadata._localFlatpakRef`；旧桶对象不删除，便于回滚；
- 即使 SHA256 与库中记录相同，只要现有链接仍指向旧桶（或链接缺失），也会补传到新桶；已在新桶的文件跳过；
- 配置缺失或上传失败时清空下载链接，API 回退 `https://dl.flatpark.org/<app_id>.flatpakref`，后续同步继续重试；
- `SYNC_MEDIA=0` 会同时跳过 LOGO/截图与 `.flatpakref` 上传，只同步文本元数据。

沿用现有 `COS_SECRET_ID / COS_SECRET_KEY`，不新增密钥项。这组凭据需要对**新桶**的 `apps/*/flatpakref/*` 目标路径有写入权限（`PutObject`）。桶权限保持**公有读、私有写**即可：匿名请求只能下载，上传由同步任务用 SecretId/SecretKey 签名完成，不需要开启公有写。API 生产环境只配置 `FLATPAKREF_COS_URL`，不需要 COS 写入凭据。

域名绑定：在腾讯云 COS 控制台为 `FLATPAKREF_COS_BUCKET` 绑定自定义 CDN 加速域名 `dl.flatpak.cn`，开启 HTTPS（上传或续期证书）。`FLATPAKREF_COS_URL` 必须与绑定域名一致（含 `https://`，末尾斜杠可有可无）。

## 三、涉及文件

| 文件 | 说明 |
|------|------|
| `backend/scripts/syncNow.js` | 无头同步脚本（流水线入口），支持 `incremental` / `meta` / `full` / `full-meta` / `media` / `update` / `flatpark` |
| `backend/scripts/translateNow.js` | 无头 AI 翻译脚本（流水线入口），支持 `--max-minutes` 超时优雅停止 |
| `backend/src/config/dbInit.js` | 数据库建表/种子数据，供脚本复用 |
| `backend/src/services/syncService.js` | 同步内核（`fullSync` / `incrementalSync`，含 `skipMedia` 选项），仅由流水线脚本调用 |
| `backend/src/services/translateTaskService.js` | AI 翻译任务内核（后台/流水线共用）：分批翻译、失败重试、进度落库 `translation_jobs` |
| `backend/src/app.js` | Express 服务入口：**不再**包含 node-cron 定时同步与 Socket.IO 实时日志，只提供 Web API 与同步日志查询 |
| `.cnb.yml` | 定时同步（含自动翻译）+ 手动触发流水线 |
| `.cnb/web_trigger.yml` | 分支详情页手动同步/翻译按钮 |

## 四、启用步骤

### 1. 创建密钥仓库文件

数据库密码等敏感信息不能写进本仓库。请在私有密钥仓库中（沿用现有 `FlatpakCN/EO-Token`
的既有做法）新建一个文件，例如 `Flathub-Sync.yml`，内容如下：

```yaml
# Flathub-Sync.yml — 流水线同步密钥（存放在私有密钥仓库）
# 以下 allow_* 字段是 CNB 文件引用权限控制（可选，见 https://docs.cnb.cool/zh/build/file-reference.html）
allow_slugs: "FlatpakCN/**"     # 允许哪些仓库的流水线读取本文件
allow_events:                   # 允许哪些事件读取（crontab 定时任务 / web_trigger 手动按钮 / push）
  - crontab                     # 定时任务事件族（必须显式声明，否则定时任务必失败）
  - "crontab**"                 # 兜底：兼容按完整事件键 "crontab: 0 */6 * * *" 匹配（`**` 可跨 `/`）
  - web_trigger                 # 手动按钮事件族（web_trigger_sync_incr/meta/full/media）
  - "web_trigger**"             # 兜底：兼容按具体事件名 web_trigger_sync_* 匹配
  - push
allow_branches:
  - main

# ---------- 数据库连接 ----------
DB_HOST: your-db-host.example.com
DB_PORT: 3306 # 改为腾讯云控制台显示的公网端口
DB_NAME: flathub
DB_USER: flathub
DB_PASSWORD: 你的数据库密码
DB_SSL: "true"
DB_SSL_CA_BASE64: 腾讯云 MySQL CA 的 Base64
# COS_BACKUP_BUCKET: 私有备份桶名称
# COS_BACKUP_REGION: 私有备份桶所在地域

# ---------- Flathub API（可选） ----------
FLATHUB_API_BASE: https://flathub.org/api/v2
FLATHUB_API_KEY:

# ---------- 腾讯云 COS 对象存储（可选，推荐配置） ----------
# 配置后流水线会把应用 LOGO/截图上传到 COS 持久化（容器销毁不影响媒体文件）
# 注意：四项必填（SECRET_ID/SECRET_KEY/BUCKET/REGION），COS_URL 为可选的自定义域名/CDN
COS_SECRET_ID: your-cos-secret-id
COS_SECRET_KEY: your-cos-secret-key
COS_BUCKET: your-bucket-1250000000
COS_REGION: ap-guangzhou
# COS_URL: https://media.example.com

# ---------- FlatPark .flatpakref 独立 COS 桶 ----------
# 只新增以下三项；SecretId/SecretKey 复用上面的 COS_SECRET_ID / COS_SECRET_KEY。
# 注意：这组凭据需要对下列新桶的 apps/*/flatpakref/* 目标路径有写入权限（PutObject）。
FLATPAKREF_COS_BUCKET=
FLATPAKREF_COS_REGION=
FLATPAKREF_COS_URL=https://dl.flatpak.cn

# ---------- 同步参数（可选） ----------
SYNC_CONCURRENCY: 4
# SYNC_MEDIA: 1   # 1=强制下载媒体；0=强制跳过；不设置=自动（COS 配置齐备才下载）
# TRANSLATE_MAX_MINUTES: 330   # 翻译任务最长运行分钟数（--max-minutes 未指定时的默认值）

# 使用部署密钥时，DEEPSEEK_API_KEY 和可选的 DEEPSEEK_API_BASE 可在此设置。
# 如读取在后台加密保存的凭据，需配置与 EdgeOne 相同的 CONFIG_ENCRYPTION_KEY。
```

> 注意：一旦密钥文件声明了任意 `allow_*` 字段，CNB 会**忽略触发者角色**，完全按 `allow_*`
> 规则校验（见[文件引用](https://docs.cnb.cool/zh/build/file-reference.html#权限检查)）。
> 所以 `crontab` 必须显式出现在 `allow_events` 中；只写 `push`/`web_trigger` 时，定时任务会在
> Pipeline init 阶段直接失败：
>
> ```
> Pipeline init error: event: crontab: 0 */6 * * * does not conform to allow_events of
> https://cnb.cool/FlatpakCN/EO-Token/-/blob/main/Flathub-Sync.yml
> ```
>
> 另外，CNB 是按**完整事件键**（`crontab: 0 */6 * * *`）做 glob 匹配的，这一点已实测确认：
> 写 `crontab*` 会失败——单个 `*` **不匹配 `/`**，而 `*/6` 里正好有 `/`；必须写 `crontab**`
> （`**` 可匹配含 `/` 的任意字符）。`web_trigger*` 因为事件名 `web_trigger_sync_*` 里没有 `/`
> 所以一直能匹配，这正是「手动按钮正常、定时任务必挂」的原因。
>
> 示例中同时写了 `crontab` 和 `"crontab**"`：前者对应事件族写法，后者保证按完整事件键也能命中，
> 且以后修改 cron 表达式（如改成 `crontab: 0 3 * * *`）无需再动密钥文件。

#### 1.1 修复：定时任务报 `does not conform to allow_events`

密钥仓库（EO-Token）**禁止本地 clone / push**，只能在 CNB Web 界面编辑，所以这一步无法在
本仓库代码里完成：

1. 打开 `https://cnb.cool/FlatpakCN/EO-Token/-/blob/main/Flathub-Sync.yml`；
2. 把 `allow_events` 改成至少包含上例中的 `crontab` + `"crontab**"`（以及本仓库用到的
   `web_trigger` / `"web_trigger**"` / `push`）。**注意最常见的坑**：只写 `crontab*` 是无效的
   ——单个 `*` 不匹配 `/`，而事件键 `crontab: 0 */6 * * *` 中的 `*/6` 含 `/`，必须用 `crontab**`；
3. 保存（密钥仓库的改动即提交，无需 PR）；
4. 回到 `FlatpakCN/Flathub-API-Admin`，在「云原生构建 → 定时任务」里重新触发一次，
   或在分支详情页点「增量同步」验证手动事件也通过；
5. 若仍报同样的错，说明是**另一处** `imports`/`include` 引用了别的密钥文件，按报错里的
   文件地址重复上述操作。

> 该报错发生在 **Pipeline init** 阶段（`Pipeline imports:` 之后），与数据库、COS、同步脚本
> 无关——此时容器还没启动，所以不要从同步逻辑上排查。

### 2. 指向密钥文件地址

编辑仓库根目录 `.cnb.yml`，把 `imports` 中的地址换成你的密钥文件地址：

```yaml
imports:
  - >-
    https://cnb.cool/FlatpakCN/EO-Token/-/blob/main/Flathub-Sync.yml
```

推荐固定 commit（更安全）：`https://cnb.cool/FlatpakCN/EO-Token/-/blob/<commit>/Flathub-Sync.yml`。

### 3. 推送代码，等待定时任务注册

把改动推送到 `main` 分支后：

- CNB 会解析 `.cnb.yml`，自动注册 `"crontab: 0 */6 * * *"` 定时任务（仓库 → 云原生构建 → 定时任务可见）；
- 定时任务每次执行身份为「最后修改该配置并推送的用户」；
- 也可在**代码 → 分支详情页**点击「增量同步 / 同步 Meta 数据 / 全量同步 / 全量同步（不含媒体）」按钮手动触发。

### 4. 验证

- 首次执行后，在后端管理后台「同步日志」页可看到 `sync_logs` 中新增的流水线同步记录（后台只读日志，不再提供触发入口）；
- 流水线日志中可见 `Flathub 元数据同步（流水线模式）` 及同步统计；
- 失败时流水线标红（`syncNow.js` 退出码 1），可在日志中定位原因。

## 五、定时任务说明（CNB 平台规则）

| 规则 | 说明 |
|------|------|
| 时区 | Asia/Shanghai |
| 最小间隔 | 5 分钟（`* * * * *` 无法提交） |
| 分支 | 定时任务必须指定单一明确分支（不支持 glob），本项目为 `main` |
| 修改周期 | 修改 `.cnb.yml` 中 `"crontab: ..."` 的 cron 表达式并推送即可 |
| 删除任务 | 从配置中移除该键值对并推送 |

默认周期 `0 */6 * * *`（每 6 小时整点）。建议保留增量模式；
如应用量大或需降低对 Flathub 的压力，可改为每天一次，如 `"crontab: 0 3 * * *"`（每天 03:00）。

后台提交的翻译和备份任务由同一套 CNB 密钥配置下的 `*/5 * * * *` 流水线消费。状态和进度保存在 MySQL，函数可立即返回任务 ID。部署前先运行 `npm --prefix backend run migrate` 或存量导入。所有任务和网站需指向同一个目标库。 [部署与变量](EDGEONE_MYSQL_MIGRATION.md#8-当前实施与部署)

## 超时策略（CNB 平台规则，参考[超时策略文档](https://docs.cnb.cool/zh/build/timeout.html)）

| 范围 | 限制 |
|------|------|
| Job 默认 | 最长 2 小时；连续 10 分钟无输出触发超时 |
| 声明 `timeout` | 按声明值执行，**最大 12 小时**；此时无输出超时时长与 `timeout` 一致。**注意单位是毫秒**（schema 原文：`单位毫秒，默认为 2 小时，最大不能超过 12 小时`） |
| 流水线整体 | 最长 20 小时 |

本项目配置（`.cnb.yml`）：

- **全量同步 / 全量（不含媒体） / 媒体补齐**（`web_trigger_sync_full` / `web_trigger_sync_full_meta` /
  `web_trigger_sync_media`）：同步 Job 声明 `timeout: 43200000`（12 小时 = 43200000 毫秒），
  应对 Flathub 全量拉取与媒体补传的耗时，超时自动销毁容器；
- **增量 / 仅 Meta**（定时任务与手动按钮）：同步 Job 保持平台默认（最长 2 小时 + 10 分钟无输出保护），
  正常情况下分钟级完成；
- **AI 翻译 Job**（增量同步流水线的第三阶段，以及手动「AI 翻译未汉化应用」按钮）：
  声明 `timeout: 43200000`（12 小时），脚本内 `--max-minutes` 兜底（增量后自动翻译为 330 分钟，
  手动单独翻译为 660 分钟），到时优雅停止，未完成的应用在下次任务继续；
  翻译 Job 持续输出进度日志（每批一条），不会触发"10 分钟无输出"保护。

> ⚠️ 踩坑记录：Job `timeout` 的单位是**毫秒**，不是秒。曾误配 `timeout: 43200` 导致任务在
> 43.2 秒即被强制关闭（43200 毫秒 = 43.2 秒）。12 小时请写 `43200000`。

## 六、媒体文件与 COS 对象存储

流水线容器是**临时**的：下载到容器本地的 LOGO/截图会随任务结束销毁。因此媒体必须落到
**对象存储**（腾讯云 COS）才能持久化。COS 配置支持两种来源（`backend/src/utils/cosHelper.js`
按「环境变量 → 数据库」顺序读取）：

| 来源 | 配置方式 | 适用场景 |
|------|----------|----------|
| 环境变量（推荐用于流水线） | 在密钥文件 `Flathub-Sync.yml` 中声明 `COS_SECRET_ID / COS_SECRET_KEY / COS_BUCKET / COS_REGION`（可选 `COS_URL` 自定义域名） | 流水线同步自动上传媒体到 COS，后台无需预先配置 |
| 数据库 `system_config.cos_config` | 后台「系统配置」页设置 SecretId/SecretKey/Bucket/Region | 流水线脚本也会读取数据库里的 COS 配置（环境变量优先） |

> FlatPark 的 `.flatpakref` **不走**上面的站点媒体桶，而是上传到 `FLATPAKREF_COS_BUCKET`，
> 下载域名为 `FLATPAKREF_COS_URL`。详见「二、同步模式与自动翻译 → FlatPark `.flatpakref` 独立 COS 桶」。

媒体判定规则（`SYNC_MEDIA` 不设置时自动）：

- COS 配置四项齐备（无论来自密钥文件还是数据库）→ 下载媒体并上传 COS，持久化；
- 未配置或配置不完整 → 自动**跳过**媒体下载，只同步文本元数据与 Meta 缓存
  （避免在 `apps_original.metadata` 中写入失效的 `/uploads/...` 路径）；
- 如需强制行为，设置 `SYNC_MEDIA: 1`（强制下载，未配 COS 时降级到容器本地、
  文件随容器销毁，不推荐）或 `SYNC_MEDIA: 0`（强制跳过）；
- 上传失败的单个媒体会自动降级到本地下载（`mediaHelper` 的既有容错逻辑），不影响同步结果。

### 为什么 COS 里没有文件？（排查清单）

| 场景 | 说明 |
|------|------|
| 跑的是「同步 Meta 数据」 | meta 模式**不下载任何媒体**，COS 为空是正常的。媒体只会在 full / incremental / media 模式下载 |
| 跑的是增量且库中没有新应用 | incremental 只处理**新增**应用；库里应用都已存在时不会下载任何媒体。需要跑一次 full 或 media 把已有应用媒体补进 COS |
| COS 凭据/桶/权限问题 | 上传失败会**静默降级到本地**（容器销毁后丢失）。看流水线日志：应有「COS 连通性: ✔ OK」、无「媒体下载失败」警告 |
| 日志里显示「媒体下载: 跳过」 | COS 四项未齐备或连通性探测失败，检查密钥文件 |
| SecretId 格式错误 | 腾讯云 SecretId 固定以 **`AKID`** 开头（如 `AKIDyMnH...`）。脚本会做格式校验，发现异常会明确报错 `SecretId 格式异常` 并中止 media 模式。常见事故：手误多写一个字符（如 `yAKID...`）导致全部上传 403/Invalid |
| 重新同步把已有媒体清掉了 | 已修复：`syncService` 的 UPSERT 会保留旧 `_localLogo`/`_localScreenshots`，仅在本次下载成功时覆盖，失败/跳过时保留原值 |

每次同步结束后脚本会输出**媒体统计**，一眼看出结果：
`[Sync] 媒体统计: LOGO→COS: X | LOGO→本地(/uploads): Y | LOGO缺失: Z | 有截图: N`
（`Y > 0` 说明有媒体落到了本地路径，即 COS 上传失败或未配置；`X` 是已成功上传 COS 的数量。）

**COS 探测失败时的行为**（`probeCos`，headBucket 校验 + SecretId 格式校验）：

- **media 模式**：直接失败（退出码 1），避免产生失效的 `/uploads` 路径；
- **full / incremental（自动模式）**：跳过媒体下载、只同步文本与 Meta（旧媒体引用保留）；
- `SYNC_MEDIA=1` 强制模式：仅告警不阻断（用户明确要求下载）。

### 把已有应用媒体补齐到 COS

后台库里已有应用但媒体未进 COS 时，无需全量重拉：点分支详情页的
**「补齐媒体到 COS」** 按钮（或 `node scripts/syncNow.js media`），脚本会分两轮只处理
LOGO/截图缺失或仍指向 `/uploads/` 本地路径的应用，重新下载并上传 COS（12 小时超时上限）。

## 七、服务端不再触发同步

为避免双份实现与重复同步，服务进程内的同步能力已移除：

- 不再注册 node-cron 定时任务（周期统一在 `.cnb.yml` 的 `"crontab: ..."` 配置）；
- 不再提供 `POST /api/admin/sync/trigger` / `trigger-incremental` / `abort` 与
  `GET|PUT /api/admin/sync/config`、`GET /api/admin/sync/status`；
- 不再通过 Socket.IO 推送同步日志，后台「同步管理」页已下线；
- 后台仅保留**只读**的「同步日志」页（`GET /api/admin/sync/logs`），日志由流水线同步时写入。

`backend/src/services/syncService.js` 作为同步内核保留，只由流水线脚本 `syncNow.js` 调用。
需要手动同步时用分支详情页按钮，或在服务器上直接执行第八节的命令。
元数据子项全部失败时，流水线退出码为 `1`。部分失败会记录受影响的缓存项，失败项保留上次成功数据。
五分钟队列有独立的备份和翻译执行单元。

## 八、本地手动运行（调试）

```bash
cd backend
cp .env.example .env   # 按需修改数据库连接
npm i
node scripts/syncNow.js incremental 4   # 增量
node scripts/syncNow.js meta            # 仅 Meta
node scripts/syncNow.js full            # 全量（含媒体）
node scripts/syncNow.js full-meta       # 全量但跳过 LOGO/截图
echo $?                                 # 0=成功 1=失败
```

## 九、常见问题

| 问题 | 处理 |
|------|------|
| 流水线报 `connect ECONNREFUSED` / `timeout` | 数据库未对 CNB 构建节点开放，检查 DB_HOST 公网可达性、数据库安全组和 TLS 证书 |
| `Pipeline init error: event: crontab: 0 */6 * * * does not conform to allow_events of .../Flathub-Sync.yml` | 定时任务被密钥文件的 `allow_events` 拒绝。密钥仓库禁止本地克隆/推送，需在 CNB Web 界面编辑 `Flathub-Sync.yml`。**最高频原因：写了 `crontab*`——单个 `*` 不匹配 `/`，而 `*/6` 含 `/`，必须写 `crontab**`**（完整事件键才匹配得上）。详见「四、启用步骤 → 1.1」 |
| 密钥导入为空（`$DB_HOST` 无值） | 检查密钥仓库文件路径、`allow_slugs`/`allow_events`/`allow_branches` 是否允许本仓库的 `crontab`/`web_trigger` 事件读取 |
| 定时任务未出现 | 确认 cron 表达式符合 POSIX、分支为单一明确分支（`main`），并已推送触发同步注册 |
| 公开仓库无法引用私有密钥文件 | CNB 规定公开仓库流水线不能访问私有仓库资源；需将密钥仓库设为公开（不推荐）或改用仓库级变量 |
| 全量同步很久 | 属正常现象（数千个应用 × 详情请求）；建议把全量留给手动按钮，定时任务保持增量 |
