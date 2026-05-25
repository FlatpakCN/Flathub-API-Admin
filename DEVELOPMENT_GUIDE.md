# Flathub 镜像加速 & 本地化增强后台管理系统 - 开发文档

> 前后端分离的完整开发指南。包含架构说明、API 参考、数据库设计、开发规范等。

---

## 📋 项目概述

本系统为 Flathub 官方应用商店提供镜像加速与中文本地化编辑能力。后端从 Flathub 官方 API 同步全量应用数据缓存到本地 PostgreSQL，前端提供管理后台进行本地化编辑、同步管理、系统配置、用户权限管理等操作。对外公共 API 100% 兼容 Flathub 原生 OpenAPI 规范。

---

## 🏗️ 整体架构

```
用户浏览器 (Vue 3 + Ant Design Vue)
  │  http://localhost:5173
  │  Vite dev proxy: /api/* → :3000, /socket.io → ws://:3000
  ▼
Express.js 后端 (:3000)
  ├─ Controllers (业务逻辑编排)
  ├─ Services (核心业务 + 数据同步)
  ├─ Middleware (JWT 认证)
  ├─ Utils (响应格式 / 媒体工具 / 错误处理)
  └─ Socket.IO (实时推送同步日志)
  │
  ▼
PostgreSQL 数据库 (flathub)
  ├─ apps_original      (只读镜像数据，同步覆盖)
  ├─ apps_localized     (管理员手动编辑，同步永不修改)
  ├─ sync_logs          (同步历史记录)
  ├─ collection_cache   (收藏集缓存)
  ├─ app_picks          (App Picks 缓存)
  ├─ users / roles / role_permissions / permissions  (RBAC)
  ├─ operation_logs     (操作审计日志)
  ├─ user_operations    (操作定义)
  └─ system_config      (系统配置键值对)
```

---

# 第一部分：后端开发指南

## 后端技术栈

| 技术 | 用途 | 版本 |
|------|------|------|
| Express.js | HTTP 框架 | ^4.21.0 |
| pg | PostgreSQL 连接池 | ^8.13.0 |
| jsonwebtoken | JWT 签发/验证 | ^9.0.3 |
| bcryptjs | 密码哈希 | ^3.0.3 |
| node-cron | 定时任务调度 | ^3.0.3 |
| socket.io | 实时日志推送 | ^4.8.3 |
| multer | 文件上传处理 | ^2.1.1 |
| cron-parser | Cron 表达式解析 | ^5.5.0 |
| dotenv | 环境变量加载 | ^16.4.5 |

## 环境变量说明

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `PORT` | `3000` | 服务监听端口 |
| `DB_HOST` | `localhost` | 数据库主机 |
| `DB_PORT` | `5432` | 数据库端口 |
| `DB_NAME` | `flathub` | 数据库名 |
| `DB_USER` | `postgres` | 数据库用户 |
| `DB_PASSWORD` | `postgres` | 数据库密码 |
| `SYNC_CRON` | `0 */6 * * *` | 同步 Cron 表达式 |
| `SYNC_ENABLED` | `false` | 是否启用定时同步 |
| `SYNC_CONCURRENCY` | `3` | 同步并发数 |
| `FLATHUB_API_BASE` | `https://flathub.org/api/v2` | Flathub API 地址 |
| `FLATHUB_API_KEY` | (空) | Flathub API 密钥 |
| `JWT_SECRET` | `flathub_jwt_secret_change_me` | JWT 签名密钥 |
| `JWT_EXPIRES_IN` | `7d` | Token 有效期 |
| `SUPER_ADMIN_PASSWORD` | `admin123` | 超级管理员初始密码 |

## 后端项目结构

```
backend/
├── src/
│   ├── app.js                    # 应用入口：Express + Socket.IO + 数据库初始化 + 种子数据 + 定时任务
│   ├── config/
│   │   ├── index.js              # 环境变量统一读取
│   │   └── database.js           # pg 连接池（max 20 连接）
│   ├── controllers/
│   │   ├── adminController.js    # 仪表盘、应用列表/编辑/重置、收藏集/精选本地化、媒体上传
│   │   ├── authController.js     # 登录、获取当前用户、修改密码
│   │   ├── backupController.js   # 备份创建/列表/恢复/删除/上传校验
│   │   ├── publicController.js   # 对外公共 API（镜像加速）
│   │   ├── syncController.js     # 同步触发/中止/日志/配置
│   │   └── userController.js     # 用户/角色/权限/操作定义/操作日志 CRUD
│   ├── middleware/
│   │   └── auth.js               # JWT Bearer Token 验证中间件
│   ├── routes/
│   │   ├── admin.js              # 所有管理 API 路由（含 multer 配置）
│   │   └── public.js             # 对外公共 API 路由
│   ├── services/
│   │   ├── appService.js         # 应用数据合并：本地化 > 英文，对外 API 响应构建
│   │   ├── syncService.js        # 全量/增量同步核心逻辑，并发 Worker 池
│   │   └── syncEmitter.js        # EventEmitter 单例，驱动 Socket.IO 日志推送
│   └── utils/
│       ├── errorHandler.js       # Express 全局错误处理中间件
│       ├── mediaHelper.js        # LOGO/截图下载、本地文件管理
│       └── response.js           # success / paginate / fail 统一响应格式
├── uploads/apps/                 # 媒体文件：{app_id}/logo/icon.png, screenshots/screenshot_N.png
├── backups/                      # 备份文件：backup_YYYYMMDD_HHmmss.tar.gz
├── migrations/                   # 增量迁移 SQL 脚本
├── Dockerfile                    # 多阶段构建 (node:20-alpine)
├── .env.example                  # 环境变量模板
└── package.json
```

## 统一响应格式

所有 API 响应统一使用 `utils/response.js` 中的三个函数：

```javascript
// 成功
success(res, data, message = 'ok', status = 200)
// → { code: 0, message: 'ok', data: { ... } }

// 分页
paginate(res, list, total, page, pageSize)
// → { code: 0, message: 'ok', data: { list, total, page, pageSize, totalPages } }

// 失败
fail(res, message = '服务器内部错误', status = 500, code = -1)
// → { code: -1, message: '...', data: null }
```

## 认证机制

### JWT 流程

1. `POST /api/admin/auth/login` — 验证用户名密码 → 返回 `{ token, user }`
2. 前端将 token 存入 `localStorage('admin_token')`，后续请求带 `Authorization: Bearer <token>`
3. `middleware/auth.js` 拦截所有管理路由，验证 Token 并解析用户信息挂载到 `req.user`
4. Token 过期返回 401，前端路由守卫跳转登录页

### 用户对象 (`req.user`)

```javascript
{
  id: Number,
  username: String,
  roleId: Number | null,
  isSuperAdmin: Boolean,   // 超级管理员跳过所有权限检查
}
```

## 数据库自初始化

`app.js` 的 `initDatabase()` 函数在服务启动时自动建表。`seedData()` 插入种子数据（幂等）：

- 超级管理员账号（`admin`）
- 默认角色（`超级管理员`、`管理员`、`编辑者`、`观察者`）
- 全部权限定义
- 系统操作定义
- 默认系统配置

## 同步机制详解

### 同步类型

| 类型 | 触发方式 | 行为 |
|------|----------|------|
| **全量同步** | `POST /api/admin/sync/trigger` | 拉取 Flathub 完整 `appstream` 列表，逐应用获取详情，下载媒体文件 |
| **增量同步** | `POST /api/admin/sync/trigger-incremental` | 仅同步本地 `apps_original` 中不存在的应用 |
| **定时同步** | `SYNC_CRON` 配置 | 全量同步，由 `node-cron` 调度 |
| **筛选同步** | `body: { dataFilter: 'logo'|'screenshot' }` | 查询 DB 中缺少该字段的应用 ID，只同步这些应用 |
| **范围同步** | `body: { contentRange: { collections, picks, other, skipApps } }` | 控制同步哪些 Meta 数据，skipApps 仅同步 Meta 不同步应用 |

### 同步流程 (`syncService.js`)

```
fullSync(concurrency, dataFilter)
  │
  ├─ 1. 获取 Flathub 应用列表 GET /appstream
  ├─ 2. 如果 dataFilter !== 'all'，查询 DB 筛选应用
  ├─ 3. 创建并发 Worker 池（信号量模式）
  │   └─ 每个 Worker:
  │       ├─ GET /appstream/{app_id} 获取详情
  │       ├─ 插入/更新 apps_original 表（ON CONFLICT DO UPDATE）
  │       ├─ 下载 LOGO → uploads/{app_id}/logo/icon.png
  │       ├─ 下载截图 → uploads/{app_id}/screenshots/screenshot_N.png
  │       └─ 更新 metadata 中本地图片引用路径
  ├─ 4. 同步 Collection Cache（popular / trending / recently-added / recently-updated / mobile）
  ├─ 5. 同步 App Picks（app-of-the-day / apps-of-the-week）
  ├─ 6. 同步 Categories（分类映射）
  ├─ 7. 同步 Keywords（关键词列表）
  └─ 8. 同步 Developers（开发者列表）
```

### 并发控制

- 使用 `SYNC_CONCURRENCY`（1-20）控制同时请求 Flathub 的 Worker 数
- 基于信号量模式：固定 Worker 数，从队列取任务
- 每个 HTTP 请求 30 秒超时
- 支持通过 `POST /api/admin/sync/abort` 发送中止信号

### 实时日志

- `syncService.js` 各步骤通过 `syncEmitter.js` 的 `EventEmitter` 发射事件
- `app.js` 中的 `connection` 事件监听并转发到对应的 Socket.IO 客户端
- 前端 `SyncManage.vue` 通过 `socket.io-client` 接收并追加到日志面板

### 媒体文件

- 同步时调用 `mediaHelper.js` 的 `downloadLogo()` / `downloadScreenshots()` 下载到本地
- 路径格式：`uploads/apps/{app_id}/logo/icon.png`、`uploads/apps/{app_id}/screenshots/screenshot_N.png`
- 本地路径写入 `apps_original.metadata` 的 `_localLogo` / `_localScreenshots` 字段
- 对外 API 优先返回本地媒体文件路径
- 重置本地化时自动删除对应媒体目录（`removeAppMedia()`）

## 备份与恢复

### 备份文件结构

```
backup_20260524_231322.tar.gz
├── apps_original.json    # apps_original 表全量数据
├── apps_localized.json   # apps_localized 表全量数据
└── uploads/              # uploads/apps/ 目录完整复制
```

### 备份操作

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/admin/backup/create` | 创建备份（JSON 导出 + tar.gz 打包） |
| GET | `/api/admin/backup/list` | 列出所有备份文件 |
| POST | `/api/admin/backup/restore` | 恢复指定备份（清空表 + JSON 导入 + 媒体恢复） |
| DELETE | `/api/admin/backup/:filename` | 删除备份文件 |
| POST | `/api/admin/backup/upload` | 上传备份文件并自动校验合规性 |

### 上传校验

上传 `.tar.gz` 后自动解压到临时目录，校验以下内容：

1. ✅ `apps_original.json` 存在
2. ✅ `apps_localized.json` 存在
3. ✅ 两个 JSON 文件可正常解析
4. ✅ `uploads/` 目录存在

校验通过后重命名为标准格式 `backup_YYYYMMDD_HHmmss.tar.gz` 移入备份目录。

### 技术细节

- 使用 `execSync` 调用系统 `tar` 命令（非 Node.js 压缩库），性能更好
- 所有 tar 操作限时 5 分钟（300000ms）
- 备份/恢复均使用临时目录，操作完成后清理
- 单表数据量超过内存时需注意（当前系统约 5000 应用，JSON 文件约 50MB，安全）

## API 完整参考

### 公共 API（无需认证）

| 方法 | 路径 | 说明 | 兼容 Flathub |
|------|------|------|:------------:|
| GET | `/api/v2/appstream` | 应用 ID 列表（支持 `filter` 和 `sort` 参数） | ✅ |
| GET | `/api/v2/appstream/:app_id` | 应用详情（本地化优先） | ✅ |
| GET | `/api/v2/search` | 搜索应用（多条件筛选，返回本地化摘要列表） | — |
| GET | `/api/v2/search` | 搜索应用（多条件筛选，本地化优先） | — |
| GET | `/api/v2/collection/:type` | 收藏集数据（popular/trending/recently-added/recently-updated/mobile） | ✅ |
| GET | `/api/v2/app-picks/:type` | App Picks（day/week） | ✅ |

### 管理 API（需 JWT 认证）

#### 认证

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/admin/auth/login` | 登录，返回 JWT Token |
| GET | `/api/admin/auth/me` | 获取当前用户信息 |
| PUT | `/api/admin/auth/password` | 修改密码 |

#### 仪表盘

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/admin/dashboard/stats` | 总应用数、已汉化数、推荐数、最近同步、收藏集统计、今日/本周精选 |

#### 应用管理

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/admin/apps` | 应用分页列表（支持 keyword/localized/recommended/hidden/sort/dataFilter） |
| GET | `/api/admin/app/:app_id` | 单个应用详情（含本地化数据） |
| PUT | `/api/admin/app/:app_id/localize` | 保存本地化（UPSERT） |
| POST | `/api/admin/app/:app_id/reset` | 重置单个应用本地化 |
| POST | `/api/admin/apps/batch-reset` | 批量重置本地化 |
| POST | `/api/admin/apps/batch-toggle-hidden` | 批量切换隐藏状态 |

#### 媒体上传

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/admin/app/:app_id/upload-logo` | 上传自定义 LOGO |
| POST | `/api/admin/app/:app_id/upload-screenshot` | 上传自定义截图 |
| DELETE | `/api/admin/app/:app_id/screenshot` | 删除自定义截图 |

#### 收藏集 / 精选

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/admin/collection/localized` | 获取收藏集本地化数据 |
| PUT | `/api/admin/collection/localized` | 更新收藏集本地化（title/description 中文） |
| GET | `/api/admin/app-picks/localized` | 获取 App Picks 本地化数据 |
| PUT | `/api/admin/app-picks/localized` | 更新 App Picks 本地化 |

#### 缓存数据 / 元数据本地化

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/admin/cache/:key` | 获取缓存数据（categories/keywords/developers，含 name_zh） |
| PUT | `/api/admin/meta/localized` | 更新元数据本地化（type + key + name_zh） |
| DELETE | `/api/admin/meta/localized` | 删除元数据本地化 |
| GET | `/api/admin/meta/associated-apps` | 查询分类/关键词/开发者关联的应用列表 |

#### 同步管理

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/admin/sync/trigger` | 触发全量同步（body: `{ concurrency, dataFilter }`） |
| POST | `/api/admin/sync/trigger-incremental` | 触发增量同步 |
| POST | `/api/admin/sync/abort` | 中止正在执行的同步 |
| GET | `/api/admin/sync/logs` | 同步日志分页查询 |
| GET | `/api/admin/sync/config` | 获取同步配置（cron/enabled/concurrency/nextRun） |
| PUT | `/api/admin/sync/config` | 更新同步配置 |
| GET | `/api/admin/sync/status` | 获取同步运行状态 |

#### 备份

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/admin/backup/create` | 创建全量备份 |
| GET | `/api/admin/backup/list` | 列出所有备份文件 |
| POST | `/api/admin/backup/restore` | 从备份恢复（body: `{ filename }`） |
| DELETE | `/api/admin/backup/:filename` | 删除备份文件 |
| POST | `/api/admin/backup/upload` | 上传备份文件（multipart, field: `backup`） |

#### 用户管理

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/admin/users` | 用户分页列表 |
| POST | `/api/admin/users` | 创建用户 |
| GET | `/api/admin/users/:id` | 获取用户详情 |
| PUT | `/api/admin/users/:id` | 更新用户 |
| DELETE | `/api/admin/users/:id` | 删除用户 |
| GET | `/api/admin/roles` | 角色列表（含用户数） |
| POST | `/api/admin/roles` | 创建角色 |
| PUT | `/api/admin/roles/:id` | 更新角色 |
| DELETE | `/api/admin/roles/:id` | 删除角色 |
| GET | `/api/admin/roles/:roleId/permissions` | 获取角色权限 ID 列表 |
| PUT | `/api/admin/roles/permissions` | 更新角色权限分配 |
| GET | `/api/admin/permissions` | 全部权限列表 |
| GET | `/api/admin/operation-logs` | 操作日志分页查询 |
| GET | `/api/admin/operations` | 操作定义列表 |
| POST | `/api/admin/operations` | 创建操作定义 |
| PUT | `/api/admin/operations/:id` | 更新操作定义 |
| DELETE | `/api/admin/operations/:id` | 删除操作定义 |

## 数据库表概览

完整表结构见 `DATABASE_SCHEMA.md`。核心表：

| 表名 | 说明 | 关键字段 |
|------|------|----------|
| `apps_original` | Flathub 原始数据 | `app_id PK`, `name_en`, `summary_en`, `description_en`, `categories JSONB`, `keywords JSONB`, `urls JSONB`, `is_free_license`, `is_mobile_friendly`, `is_eol`, `screenshots JSONB`, `metadata JSONB` |
| `apps_localized` | 本地化数据 | `app_id PK FK`, `name_zh`, `summary_zh`, `description_zh`, `categories_zh`, `is_recommended`, `is_hidden` |
| `sync_logs` | 同步历史 | `id PK`, `status`, `message`, `total_apps`, `success_count`, `fail_count` |
| `collection_cache` | 收藏集缓存 | `collection_type PK`, `raw_data JSONB`, `synced_at` |
| `app_picks` | 精选缓存 | `pick_type PK`, `app_id`, `date_info JSONB` |
| `users` | 用户 | `id PK`, `username`, `password_hash`, `role_id FK`, `is_super_admin` |
| `roles` | 角色 | `id PK`, `name`, `is_system` |
| `role_permissions` | 角色-权限关联 | `role_id FK, permission_id FK` |
| `permissions` | 权限定义 | `id PK`, `code`, `name`, `group_name` |
| `operation_logs` | 操作审计日志 | `id PK`, `user_id`, `username`, `action`, `target_type`, `target_id`, `detail`, `ip` |
| `system_config` | 系统配置 KV | `key PK`, `value`, `remark` |

---

# 第二部分：前端开发指南

## 前端技术栈

| 技术 | 用途 | 版本 |
|------|------|------|
| Vue 3 | 前端框架 | ^3.5.12 |
| Ant Design Vue | UI 组件库 | ^4.2.3 |
| Pinia | 状态管理 | ^2.2.4 |
| Vue Router | 路由 | ^4.4.5 |
| Axios | HTTP 客户端 | ^1.7.7 |
| Socket.IO Client | 实时通信 | ^4.8.3 |
| Vite | 构建工具 | ^5.4.10 |
| @ant-design/icons-vue | 图标库 | ^7.0.1 |

## 前端项目结构

```
frontend/
├── src/
│   ├── api/
│   │   ├── admin.js           # 管理后台所有 API 调用封装
│   │   └── public.js          # Axios 实例 + 请求/响应拦截器 + 公共 API
│   ├── components/
│   │   └── AppLayout.vue      # 全局布局：侧边栏 + 头部 + 面包屑 + 内容区
│   ├── views/
│   │   ├── Login.vue                 # 登录页
│   │   ├── Dashboard.vue             # 仪表盘（统计卡片、收藏集、精选）
│   │   ├── AppList.vue               # 应用列表（筛选、排序、批量操作）
│   │   ├── AppEdit.vue               # 应用编辑（本地化表单 + 媒体上传 + API 预览）
│   │   ├── CollectionLocalize.vue    # 收藏集本地化编辑
│   │   ├── AppPicksLocalize.vue      # 精选应用本地化编辑
│   │   ├── DataView.vue              # 数据浏览（分类/关键词/开发者 + 本地化 + 关联 APP）
│   │   ├── SyncManage.vue            # 同步管理（触发中止、同步范围筛选、实时日志）
│   │   ├── SyncLog.vue               # 同步日志查看
│   │   ├── SystemConfig.vue          # 系统配置展示 + 备份管理（含下载）
│   │   ├── UserAccounts.vue          # 账号管理 CRUD
│   │   ├── UserRoles.vue             # 角色管理 CRUD + 权限分配
│   │   ├── UserPermissions.vue       # 权限定义查看
│   │   ├── UserOperations.vue        # 操作定义 CRUD
│   │   └── UserLogs.vue              # 操作日志筛选查看
│   ├── store/
│   │   └── app.js              # Pinia store：仪表盘数据、应用列表、同步配置
│   ├── router/
│   │   └── index.js            # 路由定义 + 路由守卫（未登录跳转）
│   ├── App.vue                 # 根组件：ant-design-vue 中文语言包
│   └── main.js                 # 入口：挂载 App + Pinia + Router + Antd
├── index.html
├── vite.config.js              # Vite 配置：代理到 :3000，含 WebSocket
└── package.json
```

## 路由配置

| 路径 | 视图 | 菜单名称 | 图标 |
|------|------|----------|------|
| `/login` | `Login.vue` | — | — |
| `/dashboard` | `Dashboard.vue` | 仪表盘 | DashboardOutlined |
| `/apps` | `AppList.vue` | 应用管理 | AppstoreOutlined |
| `/apps/:appId` | `AppEdit.vue` | 编辑 | — |
| `/collection` | `CollectionLocalize.vue` | 收藏集 | TagsOutlined |
| `/app-picks` | `AppPicksLocalize.vue` | 精选应用 | StarOutlined |
| `/data-view` | `DataView.vue` | 数据浏览 | DatabaseOutlined |
| `/sync` | `SyncManage.vue` | 同步管理 | SyncOutlined |
| `/sync-logs` | `SyncLog.vue` | 同步日志 | FileTextOutlined |
| `/config` | `SystemConfig.vue` | 系统配置 | SettingOutlined |
| `/users/accounts` | `UserAccounts.vue` | 账号管理 | UserOutlined |
| `/users/roles` | `UserRoles.vue` | 角色管理 | TeamOutlined |
| `/users/logs` | `UserLogs.vue` | 操作日志 | FileTextOutlined |
| `/users/permissions` | `UserPermissions.vue` | 权限管理 | SafetyOutlined |
| `/users/operations` | `UserOperations.vue` | 操作管理 | ToolOutlined |

侧边栏分组结构：

```
- 仪表盘
- 数据管理
  ├─ 应用管理
  ├─ 收藏集
  ├─ 精选应用
  └─ 数据浏览
- 数据同步
  ├─ 同步管理
  └─ 同步日志
- 系统配置
- 用户管理
  ├─ 账号管理
  ├─ 角色管理
  ├─ 操作日志
  ├─ 权限管理
  └─ 操作管理
```

## API 封装

### Axios 实例 (`api/public.js`)

- 基础路径：`/api`
- 请求拦截器：自动从 `localStorage` 读取 `admin_token` 并设置 `Authorization` 头
- 响应拦截器：
  - 业务码 (`res.code`) 非 0 → 自动 reject
  - HTTP 401 → 清除 token + 跳转登录
  - 通用错误提示

### 管理 API (`api/admin.js`)

```javascript
import request from './public';

export default {
  // 仪表盘
  getDashboardStats()                    → GET /dashboard/stats
  
  // 应用管理
  listApps(params)                        → GET /apps
  getApp(appId)                           → GET /app/:appId
  localizeApp(appId, data)                → PUT /app/:appId/localize
  resetApp(appId)                         → POST /app/:appId/reset
  batchResetApps(appIds)                  → POST /apps/batch-reset
  batchToggleHidden(ids, hidden)          → POST /apps/batch-toggle-hidden
  uploadLogo(appId, formData)             → POST /app/:appId/upload-logo
  uploadScreenshot(appId, formData)       → POST /app/:appId/upload-screenshot
  deleteCustomScreenshot(appId, index)    → DELETE /app/:appId/screenshot
  
  // 收藏集 / 精选
  getCollectionLocalized()                → GET /collection/localized
  updateCollectionLocalized(data)         → PUT /collection/localized
  getAppPicksLocalized()                  → GET /app-picks/localized
  updateAppPicksLocalized(data)           → PUT /app-picks/localized
  
  // 缓存数据 / 元数据本地化
  getApiCache(key)                         → GET /cache/:key
  updateMetaLocalized(data)                → PUT /meta/localized
  deleteMetaLocalized(data)                → DELETE /meta/localized
  getMetaAssociatedApps(params)           → GET /meta/associated-apps
  
  // 同步
  triggerSync(data)                       → POST /sync/trigger
  triggerIncrementalSync(data)            → POST /sync/trigger-incremental
  abortSync()                             → POST /sync/abort
  getSyncLogs(params)                     → GET /sync/logs
  getSyncConfig()                         → GET /sync/config
  updateSyncConfig(data)                  → PUT /sync/config
  getSyncRunningStatus()                  → GET /sync/status
  
  // 备份
  createBackup()                          → POST /backup/create
  listBackups()                           → GET /backup/list
  restoreBackup(filename)                 → POST /backup/restore
  deleteBackup(filename)                  → DELETE /backup/:filename
  uploadBackup(formData, onProgress)      → POST /backup/upload (multipart, 600s timeout)
  
  // 用户
  listUsers(params)                       → GET /users
  createUser(data)                        → POST /users
  updateUser(id, data)                    → PUT /users/:id
  deleteUser(id)                          → DELETE /users/:id
  getUser(id)                             → GET /users/:id
  listRoles()                             → GET /roles
  createRole(data)                        → POST /roles
  updateRole(id, data)                    → PUT /roles/:id
  deleteRole(id)                          → DELETE /roles/:id
  listPermissions()                       → GET /permissions
  getRolePermissions(roleId)              → GET /roles/:roleId/permissions
  updateRolePermissions(data)             → PUT /roles/permissions
  listOperationLogs(params)               → GET /operation-logs
  listOperations()                        → GET /operations
  createOperation(data)                   → POST /operations
  updateOperation(id, data)               → PUT /operations/:id
  deleteOperation(id)                     → DELETE /operations/:id
}
```

## Pinia Store

```javascript
// store/app.js
export const useAppStore = defineStore('app', {
  state: () => ({
    stats: { totalApps, localizedApps, recommendedApps, lastSync, collections, todayPick, weekPicks },
    apps: [],
    total: 0,
    loading: false,
    syncConfig: { cron, enabled, nextRun },
  }),
  actions: {
    fetchStats(),       // 获取仪表盘统计
    fetchApps(params),  // 获取应用分页列表
    fetchSyncConfig(),  // 获取同步配置
  },
});
```

## 关键页面功能说明

### Dashboard.vue（仪表盘）
- 统计卡片：总应用数、已汉化数、推荐数、推荐率
- 最近同步时间/状态
- 收藏集各类型应用数量卡片
- 今日推荐 / 本周推荐应用展示

### AppList.vue（应用管理）
- 分页表格（支持 keyword 搜索、汉化/推荐/隐藏筛选、字段排序）
- 批量操作：重置、切换隐藏
- 点击应用进入编辑页
- `dataFilter` 参数查询缺少 logo/screenshot 的应用

### AppEdit.vue（应用编辑）
- 基本信息编辑：中文名称/简介/描述
- 自定义标签、分类（JSON 编辑）
- 推荐/隐藏开关、管理员备注
- LOGO 上传、截图上传/删除/排序、截图中文描述
- 官方原始英文数据预览（含关键词、链接、自由许可、移动端、停止维护等）
- API 输出预览（调用公共 API 查看本地化后的输出）
- 重置本地化按钮

### DataView.vue（数据浏览）
- 三个标签页：分类列表、关键词列表、开发者列表
- 每项可设置中文名称（本地化）
- 每项可查看关联 APP（通过数据库关联查询）
- 支持搜索筛选

### SyncManage.vue（同步管理）
- 全量同步 / 增量同步按钮
- 同步设置模态框：自动同步开关、Cron 表达式、并发数
- 同步范围筛选：收藏集（多选）、精选（多选）、其他（分类/关键词/开发者）
- "同步应用"开关：关闭时仅同步 Meta 数据
- 筛选条件下拉：所有应用 / 缺少 LOGO / 缺少截图
- 实时日志面板（Socket.IO 连接）
- 中止按钮

### SystemConfig.vue（系统配置）
- 数据库连接信息展示（只读）
- API 地址、端口展示
- 同步配置展示
- 备份管理：
  - 创建备份（带 loading）
  - 备份列表（文件名、大小、创建时间）
  - 下载备份（浏览器原生下载，支持大文件）
  - 恢复备份（确认弹窗）
  - 删除备份
  - 上传备份（文件选择 + 进度条 + 合规校验）

### 用户管理（UserAccounts / UserRoles / UserPermissions / UserOperations / UserLogs）
- 账号 CRUD、角色 CRUD（含系统角色保护）、权限查看、操作定义 CRUD
- 操作日志：关键词/动作/日期范围筛选，分页查看
- 角色权限分配：勾选权限树

## 路由守卫

```javascript
// 未登录（无 admin_token）→ 自动跳转 /login?redirect=原路径
// 登录页不验证
```

## 前端开发规范

- 使用 Vue 3 Composition API + `<script setup>` 语法
- 视图组件放在 `views/`，公共组件放在 `components/`
- API 调用统一通过 `api/admin.js` 封装，不直接调用 Axios
- 全局状态使用 Pinia，组件内状态使用 `ref` / `reactive`
- 管理后台表单统一使用 Ant Design Vue 的 `a-form` + `a-table`
- 错误处理：API 层统一拦截，页面层 `try-catch` 显示 `message.error()`

---

# 第三部分：运维与部署

## Docker 部署

### 后端镜像

```bash
cd backend
docker build -t flathub-backend .
# 使用 node:20-alpine 多阶段构建，减少镜像体积
```

### docker-compose.yml 示例

```yaml
version: '3.8'
services:
  db:
    image: postgres:15
    environment:
      POSTGRES_USER: postgres
      POSTGRES_PASSWORD: postgres
      POSTGRES_DB: flathub
    volumes:
      - flathub-data:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U postgres"]
      interval: 10s
      timeout: 5s
      retries: 5

  backend:
    image: flathub-backend
    ports:
      - "3000:3000"
    environment:
      DB_HOST: db
      DB_USER: postgres
      DB_PASSWORD: postgres
      DB_NAME: flathub
      JWT_SECRET: <替换为随机密钥>
      SUPER_ADMIN_PASSWORD: <替换为强密码>
    volumes:
      - flathub-uploads:/app/uploads
      - flathub-backups:/app/backups
    depends_on:
      db:
        condition: service_healthy

volumes:
  flathub-data:
  flathub-uploads:
  flathub-backups:
```

## 常见问题

### Q: 数据库连接失败
确保 PostgreSQL 服务已启动。使用 Docker：
```bash
docker run -d --name flathub-db -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=flathub -p 5432:5432 postgres:15
```

### Q: 同步任务失败
- 检查网络是否能访问 Flathub API (`https://flathub.org/api/v2/appstream`)
- 检查 `.env` 中的 `FLATHUB_API_BASE` 是否被正确重写
- 查看后端日志中的错误详情

### Q: 前端无法连接后端
- 确认后端在 3000 端口运行：`curl http://localhost:3000/api/admin/dashboard/stats`
- Vite 代理已配置 `/api/*` → `localhost:3000`
- 检查浏览器控制台网络请求

### Q: 备份文件过大
- 备份包含所有媒体文件（LOGO/截图），总大小约 1GB+
- 上传大文件时确保后端有足够超时时间（默认 600s）
- 媒体文件过多时可手动清理 `uploads/` 下不需要的应用媒体

---

# 第四部分：贡献指南

## 开发流程

1. Fork 项目
2. 创建功能分支：`git checkout -b feat/your-feature`
3. 编写代码，遵循现有代码风格
4. 验证前后端均通过构建
5. 提交 PR

## 代码风格

- JavaScript：标准 ES2020+，使用 `const` / `let`，`async/await`
- Vue：Composition API + `<script setup>`，组件名 PascalCase
- 后端控制器：函数式导出，`try-catch` 包装，使用 `response.js` 工具
- 注释：JSDoc 风格说明函数用途

---

## 📄 许可证

MIT License
