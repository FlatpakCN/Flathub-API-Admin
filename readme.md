# Flathub 应用镜像加速 & 本地化增强后台管理系统

> 为 Flathub 官方应用商店提供镜像加速、中文本地化编辑、后台管理系统的一体化解决方案。

---

## 📋 项目概述

本系统定时从 [Flathub 官方 API](https://flathub.org/api/v2) 拉取全量应用数据，存入 MySQL 5.7。管理员通过后台管理界面可以：

- 🔄 **镜像加速** — 缓存 Flathub 全量数据，本地 API 响应更快，避免官方限流
- 🌏 **中文本地化** — 为每个应用编辑中文名称、简介、描述、分类标签
- 🎯 **精选推荐** — 自定义「今日推荐」「本周精选」应用列表
- 📦 **收藏集管理** — 本地化热门/趋势/最新等收藏集的标题与描述
- 🏷️ **元数据本地化** — 为分类、关键词、开发者设置中文名称
- 🔍 **应用搜索** — 按名称、分类、关键词、开发者、许可证等条件搜索
- 🔐 **用户与权限管理** — 多用户、角色、权限的细粒度管理
- 💾 **数据备份/恢复** — 应用数据归档和 COS 存储，支持上传恢复

对外提供两套公共 API：`/api/v2`（站内统一包裹，字段本地化）与 `/api/v2/flathub`（直接对齐 Flathub 官方 OpenAPI 结构，无需改造即可对接官方客户端）。

---

## 🏗️ 技术架构

```
┌─────────────────────────────────────────────────────────┐
│                     用户浏览器                             │
│   Vue 3 + Ant Design Vue 4 + Pinia + Vue Router          │
└────────────────────┬────────────────────────────────────┘
                     │  HTTP
┌────────────────────▼────────────────────────────────────┐
│              Vite 开发代理 (localhost:5173)                │
│    /api/* → localhost:3000                                │
└────────────────────┬────────────────────────────────────┘
                     │
┌────────────────────▼────────────────────────────────────┐
│           Express.js 后端 (localhost:3000)                 │
│   Controllers → Services → Database (mysql2 pool)             │
│   JWT 认证中间层                                            │
│   （不执行数据同步；同步由 CNB 流水线调用 syncNow.js 完成）   │
└────────────────────┬────────────────────────────────────┘
                     │
┌────────────────────▼────────────────────────────────────┐
│            MySQL 5.7 (flathub)                     │
│   apps_original ｜ apps_localized ｜ sync_logs            │
│   users ｜ roles ｜ permissions ｜ collection_cache        │
│   app_picks ｜ meta_localized ｜ api_cache                │
│   system_config ｜ operation_logs ｜ backup                │
└─────────────────────────────────────────────────────────┘
```

### 核心技术栈

| 层级 | 技术 |
|------|------|
| **前端框架** | Vue 3 (Composition API + `<script setup>`) |
| **UI 组件库** | Ant Design Vue 4 |
| **状态管理** | Pinia |
| **路由** | Vue Router 4 |
| **HTTP 客户端** | Axios |
| **构建工具** | Vite 5 |
| **后端框架** | Express.js |
| **数据库** | MySQL 5.7 (mysql2 连接池) |
| **认证** | JWT (jsonwebtoken + bcryptjs) |
| **数据同步** | CNB 流水线（`.cnb.yml` + `backend/scripts/syncNow.js`），见 `PIPELINE_SYNC.md` |
| **文件上传** | multer |
| **线上运行** | EdgeOne Makers Node.js Cloud Functions |

---

## 🚀 快速开始

### 1. 环境与数据库

使用 Node.js 20 或更高版本及 MySQL 5.7。在 MySQL 创建应用库后，复制后端的环境变量模板，并填写连接地址、端口、账号和密码。

```bash
cp backend/.env.example backend/.env
npm --prefix backend ci
npm --prefix backend run migrate
npm --prefix backend start
```

数据库迁移命令建表并写入初始角色、权限和管理员。本地开发可使用 `npm --prefix backend run dev`。现有 PostgreSQL 数据可用导入命令迁至空白 MySQL 数据库。 [部署与数据迁移](EDGEONE_MYSQL_MIGRATION.md#8-当前实施与部署)

### 2. 启动前端

```bash
cd frontend
npm install
npm run dev
```

开发服务器默认运行在 `http://localhost:5173`，Vite 自动代理 `/api/*` 到后端 `localhost:3000`。

### 3. 访问后台

浏览器打开 `http://localhost:5173` → 自动跳转登录页 → 使用管理员账号登录。

---

## 📁 项目结构

```
flathub/
├── backend/                        # Express.js 后端
│   ├── src/
│   │   ├── app.js                  # 应用入口（Express + 数据库初始化）
│   │   ├── config/
│   │   │   ├── index.js            # 环境变量统一导出
│   │   │   └── database.js         # MySQL 连接池
│   │   ├── controllers/
│   │   │   ├── adminController.js  # 仪表盘 / 应用管理 / 本地化 / 收藏集 / 元数据本地化 / 关联应用 / 同步日志
│   │   │   ├── authController.js   # 登录 / 修改密码
│   │   │   ├── backupController.js # 备份创建/列表/恢复/删除/上传
│   │   │   ├── publicController.js # 对外 API（镜像加速）
│   │   │   └── userController.js   # 用户/角色/权限/操作日志 CRUD
│   │   ├── middleware/
│   │   │   └── auth.js             # JWT 认证中间件
│   │   ├── routes/
│   │   │   ├── admin.js            # 管理后台路由（认证保护）
│   │   │   └── public.js           # 公共 API 路由（无需认证）
│   │   ├── services/
│   │   │   ├── appService.js       # 应用数据合并（本地化 > 原始英文）
│   │   │   ├── syncService.js      # 全量/增量同步核心逻辑（仅由流水线脚本调用）
│   │   │   └── syncEmitter.js      # 同步事件发射器（EventEmitter）
│   │   └── utils/
│   │       ├── errorHandler.js     # 全局错误处理
│   │       ├── mediaHelper.js      # 媒体文件下载/管理
│   │       └── response.js         # 统一响应格式
│   ├── scripts/
│   │   └── syncNow.js              # 无头同步脚本（CNB 流水线入口）
│   ├── uploads/                    # 本地媒体文件（LOGO/截图）
│   ├── backups/                    # 备份文件存储
│   ├── migrations/                 # 数据库迁移 SQL
│   ├── Dockerfile
│   ├── .env.example
│   └── package.json
│
├── frontend/                       # Vue 3 前端
│   ├── src/
│   │   ├── api/
│   │   │   ├── admin.js            # 管理后台 API 封装
│   │   │   └── public.js           # 公共 API 封装 + Axios 实例
│   │   ├── components/
│   │   │   └── AppLayout.vue       # 全局布局（侧边栏+头部+内容区）
│   │   ├── views/
│   │   │   ├── Dashboard.vue            # 仪表盘
│   │   │   ├── AppList.vue              # 应用列表（筛选/排序/批量操作）
│   │   │   ├── AppEdit.vue              # 应用编辑（本地化+媒体上传+API预览）
│   │   │   ├── CollectionLocalize.vue   # 收藏集本地化
│   │   │   ├── AppPicksLocalize.vue     # 精选应用本地化
│   │   │   ├── DataView.vue             # 数据浏览（分类/关键词/开发者）
│   │   │   ├── SyncLog.vue              # 同步日志（只读，日志由 CNB 流水线写入）
│   │   │   ├── SystemConfig.vue         # 系统配置（备份+配置展示）
│   │   │   ├── Login.vue                # 登录页
│   │   │   ├── UserAccounts.vue         # 账号管理
│   │   │   ├── UserRoles.vue            # 角色管理
│   │   │   ├── UserPermissions.vue      # 权限管理
│   │   │   ├── UserOperations.vue       # 操作定义管理
│   │   │   └── UserLogs.vue             # 操作日志
│   │   ├── store/
│   │   │   └── app.js              # Pinia 状态（仪表盘+应用列表）
│   │   ├── router/
│   │   │   └── index.js            # 路由配置 + 路由守卫
│   │   ├── App.vue                 # 根组件（Ant Design 中文配置）
│   │   └── main.js                 # 应用入口
│   ├── index.html
│   ├── vite.config.js
│   └── package.json
│
├── DATABASE_SCHEMA.md              # 完整数据库表结构文档
├── DEVELOPMENT_GUIDE.md            # 前后端开发指南
├── openapi.json                    # Flathub 官方 OpenAPI 规范
└── readme.md                       # 本文件
```

---

## 🔑 核心功能

### 双表分离设计

```sql
apps_original  ← 定时同步覆盖（只读镜像数据）
apps_localized ← 管理员手动编辑（同步永不修改）
```

对外 API 优先返回本地化字段（`name_zh` / `summary_zh` / `description_zh`），无自定义时自动 fallback 到官方原始英文。

### 数据同步

| 类型 | 说明 | 同步内容 |
|------|------|----------|
| **全量同步** | 拉取 Flathub 完整应用列表 + 逐应用详情 | 应用数据、图片、收藏集、App Picks、分类、关键词、开发者 |
| **增量同步** | 仅同步本地不存在的应用 | 同上（仅新应用） |
| **筛选同步** | 只同步缺少指定字段的应用 | `logo` / `screenshot` 筛选条件 |
| **范围同步** | 控制同步哪些 Meta 数据 | `contentRange` 指定收藏集/精选/其他，`skipApps` 跳过应用 |

同步日志通过 WebSocket 实时推送到前端，支持并发数调节和中止操作。

### 备份与恢复

- 备份内容：`apps_original` + `apps_localized` 两张表 + 全部媒体文件
- 备份格式：`.tar.gz` 压缩包
- 四种操作：创建备份 / 下载备份 / 从备份恢复 / 上传备份文件并恢复
- 上传校验：自动解压验证 JSON 文件格式 + `uploads/` 目录完整性
- tar 命令执行限时 5 分钟，超大备份不阻塞主进程

### 媒体资源管理

- 同步时自动下载应用 LOGO 和截图到本地
- 管理员可上传自定义 LOGO / 截图覆盖官方资源
- 重置本地化时自动清理本地媒体文件

### 用户与权限系统

- 支持多用户、角色、权限的 RBAC 模型
- 操作日志自动记录所有关键操作
- 超级管理员跳过权限检查

---

## 📡 API 速览

### 公共 API（镜像加速，无需认证）

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/v2/appstream` | 应用 ID 列表 |
| GET | `/api/v2/appstream/:app_id` | 应用详情（含本地化数据） |
| GET | `/api/v2/search` | 搜索应用（名称/分类/关键词/开发者/许可证/移动端等筛选） |
| GET | `/api/v2/collection/:type` | 收藏集数据 |
| GET | `/api/v2/app-picks/:type` | App Picks |

### 官方兼容 API（无需认证，`/api/v2/flathub`）

直接返回 Flathub 官方 OpenAPI 结构（无 `{ code, message, data }` 包裹）：

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/v2/flathub/appstream` | 应用 ID 列表（`filter` / `sort`） |
| GET | `/api/v2/flathub/appstream/:app_id` | 应用详情（`locale`） |
| POST | `/api/v2/flathub/search` | 官方搜索（`query` + `filters` + `hits_per_page`） |
| GET | `/api/v2/flathub/collection/{popular\|trending\|recently-added\|...}` | 收藏集（`page` / `per_page` / `locale`） |
| GET | `/api/v2/flathub/summary/:app_id`、`/runtimes`、`/platforms` 等 | 摘要 / 运行时 / 平台 |
| GET | `/api/v2/flathub/app-picks/app-of-the-day[/:date]` | 每日精选 |

完整端点与数据缺口说明见 `API_PUBLIC.md` 第 9 节，在线文档与调试入口：`/api/v2/flathub/docs`。

### 管理 API（需 JWT 认证）

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/admin/auth/login` | 登录获取 Token |
| GET | `/api/admin/dashboard/stats` | 仪表盘统计 |
| GET/PUT | `/api/admin/apps` / `app/:id/localize` | 应用列表 / 编辑本地化 |
| GET | `/api/admin/sync/logs` | 同步日志分页查询（只读；同步由 CNB 流水线执行） |
| POST | `/api/admin/backup/create` | 创建备份 |
| POST | `/api/admin/backup/upload` | 上传备份 |
| GET | `/api/admin/users` / `roles` / `permissions` | 用户/角色/权限管理 |

完整 API 列表见 `DEVELOPMENT_GUIDE.md`（前后端分离的详细文档）。

---

## EdgeOne 部署

### 云函数入口

运行 `npm --prefix frontend run build:edgeone`，将生成的 `frontend/dist` 部署到 EdgeOne Makers。构建产物中的 `cloud-functions/[[default]].js` 是唯一的 Node.js 云函数入口，负责后台页面（含根路径 `/`）、`/api/v2/*`、`/api/admin/*`、`/health` 和旧媒体链接 `/uploads/*`。EdgeOne 根据入口文件自动注册路由，无需逐条创建函数，也无需填写 HTTP 服务端口 `PORT`。 [EdgeOne Node.js 云函数文档](https://pages.edgeone.ai/zh/document/node-functions)

后台页面的 HTML 只由云函数返回，产物中不保留 `index.html`。EdgeOne 的静态资源优先于函数，保留的话只提供接口的域名访问 `/` 会直接拿到后台页面，函数拦截不到。在只提供接口的域名上（默认 `api.flatpak.cn`，可通过 `API_ONLY_HOSTS` 追加），非接口路径统一返回后端的 404。`/assets/*` 等静态文件由平台直接响应，不受此限制。

### EdgeOne 云函数环境变量

在 **EdgeOne Makers → 项目设置 → 环境管理** 中编辑生产环境的变量。预览环境使用测试库和独立凭据。保存后重新部署，新的部署才会读取这些值。 [EdgeOne 环境变量文档](https://pages.edgeone.ai/zh/document/build-guide)

| 变量 | 何时填写 | 填写说明 |
| --- | --- | --- |
| `DB_HOST` | 必填 | 腾讯云 MySQL 5.7 控制台显示的公网主机名，填写纯主机名。 |
| `DB_PORT` | 按公网连接配置 | 填 MySQL 控制台显示的**公网端口**。与默认端口 `3306` 一致时可省略。 |
| `DB_NAME` | 必填 | 目标数据库名称。 |
| `DB_USER` | 必填 | 云函数运行使用的数据库账号。 |
| `DB_PASSWORD` | 必填 | 数据库账号密码。 |
| `JWT_SECRET` | 必填 | 后台 JWT 签名密钥。首次部署可用 `openssl rand -hex 32` 生成。 |
| `CONFIG_ENCRYPTION_KEY` | 通过后台保存 DeepSeek 或 COS 密钥时 | 通过 `openssl rand -base64 32` 生成。EdgeOne 和读取同一数据库配置的 CNB 作业使用相同的值。 |
| `DEEPSEEK_API_KEY`、`DEEPSEEK_API_BASE` | 由部署环境管理 DeepSeek 凭据时 | 密钥优先于数据库配置。设置环境密钥时，若未提供服务地址，则使用官方默认地址。 |
| `DB_SSL` | 公网连接 | 填 `true` 启用 TLS，生产构建默认开启。 |
| `DB_SSL_CA_BASE64` | 数据库使用专用 CA 时 | 将腾讯云提供的 CA PEM 转成单行 Base64。 |
| `DB_SSL_VERIFY_IDENTITY` | 有特殊证书要求时 | 默认 `true` 校验主机名。确认数据库证书只支持 CA 校验时可填 `false`，证书链仍会校验。 |
| `JUMBOTRON_ISSUER` | 开放社区登录时 | 新账号中心的 HTTPS Issuer，例如 `https://auth.jumbotron.cn`。 |
| `JUMBOTRON_CLIENT_ID`、`JUMBOTRON_CLIENT_SECRET` | 开放社区登录时 | 在 Jumbotron Auth 服务登记的客户端 ID 与密钥。 |
| `JUMBOTRON_CALLBACK_URL`、`JUMBOTRON_WEB_ORIGIN` | 开放社区登录时 | 回调需与登记值一致，网页来源用于校验本站会话写操作。 |
| `COS_SECRET_ID`、`COS_SECRET_KEY`、`COS_BUCKET`、`COS_REGION` | 通过环境变量配置媒体 COS 时 | 四项一起填写。后台已保存完整 COS 配置时可沿用数据库中的配置。 |
| `COS_URL` | 媒体 COS 使用自定义域名时 | 填完整的 HTTPS 基址。用环境变量设置此项时，也要一并填写上面的四项 COS 变量。 |
| `COS_BACKUP_BUCKET`、`COS_BACKUP_REGION` | 启用后台备份和恢复时 | 填私有备份桶。地域默认沿用媒体桶地域。CNB 备份作业也要配置对应桶和访问凭据。 |
| `CORS_ORIGINS` | 增加额外跨域来源时 | 填包含协议的前端来源，多个来源用英文逗号分隔。 |
| `API_ONLY_HOSTS` | 增加只提供接口的域名时 | 默认只有 `api.flatpak.cn`。填完整域名（不含协议和端口），多个用英文逗号分隔；这些域名上不返回后台页面。 |
| `TRUST_PROXY_HOPS` | 核实平台传递客户端 IP 的方式后 | 默认 `0`，按实际可信代理跳数设置。 |
| `JWT_EXPIRES_IN`、`DB_CONNECTION_LIMIT`、`DB_CONNECT_TIMEOUT_MS`、`DB_QUEUE_LIMIT` | 需要调优时 | 默认分别为 `7d`、`3` 条连接、`5000` 毫秒和 `16` 个排队请求。 |

EdgeOne 文档列出的环境变量值上限为 1000 字节。如果 CA 的 Base64 值超出上限，当前单变量读取方式需要适配，例如分段读取后再拼接。公网连接继续保留证书链校验。 [EdgeOne 环境变量限制](https://pages.edgeone.ai/zh/document/build-guide)

#### 云函数环境变量示例

复制前换成实际的 MySQL 公网连接信息，并补上数据库密码和 JWT 签名密钥。使用专用 CA 时，按上表添加 `DB_SSL_CA_BASE64`。媒体 COS 走环境变量时填齐账号、密钥、桶名和地域。后台备份使用 `COS_BACKUP_BUCKET` 指定私有桶。Jumbotron 客户端密钥从账户中心登记配置取得。

```dotenv
DB_HOST=mysql-public.example.com
DB_PORT=3306
DB_NAME=flathub
DB_USER=flathub
DB_PASSWORD=
DB_SSL=true
JWT_SECRET=
COS_SECRET_ID=
COS_SECRET_KEY=
COS_BUCKET=
COS_REGION=
COS_URL=
COS_BACKUP_BUCKET=
COS_BACKUP_REGION=
JUMBOTRON_ISSUER=https://auth.jumbotron.cn
JUMBOTRON_WEB_ORIGIN=https://apps.flatpak.cn
JUMBOTRON_CALLBACK_URL=https://api.flatpak.cn/api/v2/auth/callback
JUMBOTRON_CLIENT_ID=flatpakcn
JUMBOTRON_CLIENT_SECRET=
```

### 启用 Flatpak Apps 登录

1. 在 Jumbotron Auth 的 `cloud-functions` 目录，使用认证库连接配置运行 `go run . client`，登记客户端 `flatpakcn` 和精确回调 `https://api.flatpak.cn/api/v2/auth/callback`。将登记时使用的密钥填入业务 API 的 `JUMBOTRON_CLIENT_SECRET`。
2. 在业务数据库运行 `npm --prefix backend run migrate`。保留 Logto 用户原有的收藏、评论和应用集时，在开放登录前使用账号导入生成的映射文件运行 `npm --prefix backend run bind:jumbotron -- <映射文件>` 预检，再加 `--apply` 写入绑定。首次登录的新用户会自动创建业务记录。同邮箱的旧账号需要使用映射绑定。
3. 先部署支持 `POST /oauth/session-status` 的 Jumbotron Auth，再部署业务 API。从 Flatpak Apps 的「我的」发起登录并验证回跳，然后从账号中心退出并确认业务会话失效。升级前创建的本站会话需要重新登录一次。业务 API 的 `GET /api/v2/auth/session` 响应中，`data.loginAvailable` 表示服务端已配置登录所需的环境变量。

### 其他配置位置

| 配置项 | 配置位置 |
| --- | --- |
| `VITE_API_BASE_URL` | 前端构建环境或 `frontend/.env.production`，当前值为 `https://api.flatpak.cn`。 |
| `PORT` | 可选的本地 Express 监听端口，默认 `3000`。 |
| `SOURCE_DB_*`、`SUPER_ADMIN_PASSWORD` | 数据迁移或首次建库命令的执行环境。 |
| `SYNC_CONCURRENCY`、`FLATHUB_API_BASE`、`FLATHUB_API_KEY`、`EO_SECRET` | CNB 同步或发布流水线的配置与私有密钥。CNB 作业使用的 `DB_*` 和 COS 凭据也在 CNB 单独配置。 |
| DeepSeek 模型及后台管理的服务地址 | 后台「系统配置 → AI 配置」。已有数据库密钥可供升级期间读取，超级管理员重新保存新密钥后以加密形式落库。 |

[数据库迁移与割接步骤](EDGEONE_MYSQL_MIGRATION.md#8-当前实施与部署)

后台角色分配、角色授权和对已有后台账号的管理由超级管理员执行。管理接口使用 `Authorization: Bearer …`，备份文件通过授权后签发的短期 COS 链接下载。

发布前在目标数据库运行 `npm --prefix backend run migrate`。版本化 SQL 位于 `backend/migrations/mysql`，使用三位数字前缀，执行记录存放在 `schema_migrations`。MySQL 5.7 的 DDL 会隐式提交，新增脚本应支持失败后重跑。发布后用 `/health` 确认 HTTP 服务，用 `/ready` 验证数据库就绪。

后台的应用归档覆盖原始应用、本地化、元数据、应用集和精选对应的五张表。恢复会替换归档中的部分数据，正式恢复前应暂停相关同步和人工写入，并先在隔离库验证归档和实际覆盖范围。整站恢复应使用经过演练的 MySQL 备份。演练时抽查用户、评论、收藏、通知及应用数据，并记录恢复时间和可恢复的数据时间点。

## ⏰ 使用 CNB 流水线自动同步元数据

本仓库已配置 [CNB 云原生构建](https://docs.cnb.cool/zh/build/intro.html) 流水线，定时自动从
Flathub 官方 API 同步应用元数据到本地数据库；后端服务进程**不执行同步**（已移除 node-cron
与同步触发 API，仅保留只读的同步日志查询）：

- 定时任务：默认每 6 小时增量同步（`.cnb.yml` 中 `"crontab: 0 */6 * * *"`，时区 Asia/Shanghai）
- 手动触发：分支详情页按钮（增量 / 仅 Meta / 全量 / 全量（不含媒体），见 `.cnb/web_trigger.yml`）
- 独立无头脚本：`backend/scripts/syncNow.js`，可直接
  `node scripts/syncNow.js [full|full-meta|incremental|meta|media]`

**启用步骤与密钥配置详见 [`PIPELINE_SYNC.md`](PIPELINE_SYNC.md)。**

---

## 📄 许可证

MITNC-1.0（MIT + NO CLAUDE License），见 [LICENSE](LICENSE)。

---

## 🙏 致谢

- [Flathub](https://flathub.org/) — Flatpak 应用商店官方平台
- [Ant Design Vue](https://www.antdv.com/) — 企业级 UI 组件库
