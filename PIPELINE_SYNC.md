# 使用 CNB 流水线自动同步 Flathub 元数据

本仓库已配置 [CNB 云原生构建](https://docs.cnb.cool/zh/build/intro.html) 流水线，定时自动从
Flathub 官方 API 同步应用元数据（应用信息、收藏集、分类、关键词、开发者、App Picks）到本地
PostgreSQL，无需依赖后端进程内的 node-cron 或人工点击。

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
│    └─ node scripts/syncNow.js     无头同步脚本（不启动 HTTP 服务）             │
│        │                                                                     │
│        ├─ initDatabase()          确保数据库表存在（幂等）                    │
│        ├─ fullSync / incrementalSync（backend/src/services/syncService.js）  │
│        │    └─ 拉取 Flathub 官方 API → UPSERT 写入 PostgreSQL                 │
│        └─ 退出码 0/1              成功/失败直接反映在流水线结果中              │
└───────────────────────────────────┬──────────────────────────────────────────┘
                                    ▼
                        PostgreSQL（DB_HOST/DB_PORT/DB_NAME/...）
```

- 同步逻辑复用后端已有的 `fullSync` / `incrementalSync`（`backend/src/services/syncService.js`），
  与后端 HTTP 服务完全同源，行为一致。
- 数据库凭据等敏感变量通过 `imports` 从**私有密钥仓库**注入，不写入本仓库。

## 二、三种同步模式

| 模式 | 命令 | 说明 |
|------|------|------|
| 增量（默认） | `node scripts/syncNow.js incremental` | 只拉取 Flathub 上**新增**的应用详情，同时始终刷新 Meta 缓存（收藏集/分类/关键词/开发者/App Picks）。对 Flathub 压力小，适合周期自动化 |
| 仅 Meta | `node scripts/syncNow.js meta` | 只刷新收藏集/分类/关键词/开发者/App Picks，完全不碰应用列表与媒体 |
| 全量 | `node scripts/syncNow.js full` | 全量拉取所有应用详情（数千个应用，耗时长），建议仅在需要时手动触发 |

> 增量/全量同步写入 `apps_original` 表（UPSERT），**永不修改** `apps_localized`（管理员本地化数据）。

## 三、涉及文件

| 文件 | 说明 |
|------|------|
| `backend/scripts/syncNow.js` | 无头同步脚本（新增） |
| `backend/src/config/dbInit.js` | 数据库建表/种子数据，抽自 app.js 供脚本复用（新增） |
| `backend/src/app.js` | 改为引用 `dbInit`，行为不变 |
| `backend/src/services/syncService.js` | 新增 `skipMedia` 选项，默认行为不变 |
| `.cnb.yml` | 新增定时同步 + 手动触发流水线 |
| `.cnb/web_trigger.yml` | 分支详情页手动同步按钮 |

## 四、启用步骤

### 1. 创建密钥仓库文件

数据库密码等敏感信息不能写进本仓库。请在私有密钥仓库中（沿用现有 `FlatpakCN/EO-Token`
的既有做法）新建一个文件，例如 `Flathub-Sync.yml`，内容如下：

```yaml
# Flathub-Sync.yml — 流水线同步密钥（存放在私有密钥仓库）
# 以下 allow_* 字段是 CNB 文件引用权限控制（可选，见 https://docs.cnb.cool/zh/build/file-reference.html）
allow_slugs: "FlatpakCN/**"     # 允许哪些仓库的流水线读取本文件
allow_events:                   # 允许哪些事件读取（crontab 定时任务 / web_trigger 手动按钮 / push）
  - crontab
  - web_trigger
  - push
allow_branches:
  - main

# ---------- 数据库连接 ----------
DB_HOST: your-db-host.example.com
DB_PORT: 5432
DB_NAME: flathub
DB_USER: postgres
DB_PASSWORD: 你的数据库密码

# ---------- Flathub API（可选） ----------
FLATHUB_API_BASE: https://flathub.org/api/v2
FLATHUB_API_KEY:

# ---------- 同步参数（可选） ----------
SYNC_CONCURRENCY: 4
# SYNC_MEDIA: 1   # 1=强制下载媒体；0=强制跳过；不设置=自动（配置了 COS 才下载）
```

> 注意：`allow_events` 中 `crontab` 对应定时任务事件；定时任务事件属于可信事件，密钥文件
> 若不声明 `allow_*` 字段，则要求流水线触发者对密钥仓库具备开发者及以上角色。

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
- 也可在**代码 → 分支详情页**点击「增量同步 / 同步 Meta 数据 / 全量同步」按钮手动触发。

### 4. 验证

- 首次执行后，在后端管理后台「同步管理」页可看到 `sync_logs` 中新增的流水线同步记录；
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

默认周期 `0 */6 * * *` 与后端默认 `SYNC_CRON` 一致（每 6 小时整点）。建议保留增量模式；
如应用量大或需降低对 Flathub 的压力，可改为每天一次，如 `"crontab: 0 3 * * *"`（每天 03:00）。

## 六、媒体文件与 SYNC_MEDIA

流水线容器是**临时**的：下载到容器本地的 LOGO/截图会随任务结束销毁。因此：

- 默认（`SYNC_MEDIA` 不设置，自动模式）：仅当数据库 `system_config` 中配置了腾讯云 COS
  （后台「系统配置」页设置 SecretId/SecretKey/Bucket/Region）时才下载媒体，媒体会上传到
  COS 持久化；
- 未配置 COS 时自动跳过媒体下载，只同步文本元数据与 Meta 缓存（避免在 `apps_original.metadata`
  中写入失效的 `/uploads/...` 路径）；
- 如需强制行为，设置 `SYNC_MEDIA: 1`（强制下载）或 `SYNC_MEDIA: 0`（强制跳过）；
- 后端自己的同步（前端按钮 / 后端 cron）不受此影响，行为保持原样。

## 七、备选方案：流水线调用后端管理 API 触发同步

若数据库不便对 CNB 构建节点开放，可改用 API 触发：流水线登录管理后台
（`POST /api/admin/auth/login`）拿 JWT 后调用 `POST /api/admin/sync/trigger`，同步仍在后端
进程内执行（媒体、WebSocket 日志均正常）。需要管理 API 公网可达，并在密钥文件中增加：

```yaml
ADMIN_API_BASE: https://your-admin-api.example.com   # 管理后台 API 地址
ADMIN_USERNAME: admin
ADMIN_PASSWORD: 管理员密码
```

把 `.cnb.yml` 中 `.sync_common` 的 stages 替换为（示意）：

```yaml
  stages:
    - name: 触发后端同步
      script: |
        cd backend
        TOKEN=$(curl -s -X POST "$ADMIN_API_BASE/api/admin/auth/login" \
          -H 'Content-Type: application/json' \
          -d "{\"username\":\"$ADMIN_USERNAME\",\"password\":\"$ADMIN_PASSWORD\"}" \
          | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s).data?.token||''))")
        curl -s -X POST "$ADMIN_API_BASE/api/admin/sync/trigger" \
          -H "Authorization: Bearer $TOKEN" \
          -H 'Content-Type: application/json' \
          -d '{"concurrency":4}'
```

## 八、本地手动运行（调试）

```bash
cd backend
cp .env.example .env   # 按需修改数据库连接
npm i
node scripts/syncNow.js incremental 4   # 增量
node scripts/syncNow.js meta            # 仅 Meta
node scripts/syncNow.js full            # 全量
echo $?                                 # 0=成功 1=失败
```

## 九、常见问题

| 问题 | 处理 |
|------|------|
| 流水线报 `connect ECONNREFUSED` / `timeout` | 数据库未对 CNB 构建节点开放，检查 DB_HOST 公网可达性、防火墙/安全组、`pg_hba.conf` |
| 密钥导入为空（`$DB_HOST` 无值） | 检查密钥仓库文件路径、`allow_slugs`/`allow_events`/`allow_branches` 是否允许本仓库的 `crontab`/`web_trigger` 事件读取 |
| 定时任务未出现 | 确认 cron 表达式符合 POSIX、分支为单一明确分支（`main`），并已推送触发同步注册 |
| 公开仓库无法引用私有密钥文件 | CNB 规定公开仓库流水线不能访问私有仓库资源；需将密钥仓库设为公开（不推荐）或改用仓库级变量 |
| 全量同步很久 | 属正常现象（数千个应用 × 详情请求）；建议把全量留给手动按钮，定时任务保持增量 |
