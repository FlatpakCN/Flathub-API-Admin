# Flathub 应用镜像加速 & 本地化增强后台管理系统

> 为 Flathub 官方应用商店提供镜像加速、中文本地化编辑、后台管理系统的一体化解决方案。

---

## 📋 项目概述

本系统定时从 [Flathub 官方 API](https://flathub.org/api/v2) 拉取全量应用数据，存入本地 PostgreSQL 数据库。管理员通过后台管理界面可以：

- 🔄 **镜像加速** — 缓存 Flathub 全量数据，本地 API 响应更快，避免官方限流
- 🌏 **中文本地化** — 为每个应用编辑中文名称、简介、描述、分类标签
- 🎯 **精选推荐** — 自定义「今日推荐」「本周精选」应用列表
- 📦 **收藏集管理** — 本地化热门/趋势/最新等收藏集的标题与描述
- 🏷️ **元数据本地化** — 为分类、关键词、开发者设置中文名称
- 🔍 **应用搜索** — 按名称、分类、关键词、开发者、许可证等条件搜索
- 🔐 **用户与权限管理** — 多用户、角色、权限的细粒度管理
- 💾 **数据备份/恢复** — 全量数据备份（数据库 + 媒体文件），支持上传恢复

对外提供的公共 API **100% 兼容 Flathub 原生 OpenAPI 规范**，用户只需更换域名即可使用。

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
│   Controllers → Services → Database (pg pool)             │
│   JWT 认证中间层                                            │
│   （不执行数据同步；同步由 CNB 流水线调用 syncNow.js 完成）   │
└────────────────────┬────────────────────────────────────┘
                     │
┌────────────────────▼────────────────────────────────────┐
│            PostgreSQL 数据库 (flathub)                     │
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
| **数据库** | PostgreSQL (pg 连接池) |
| **认证** | JWT (jsonwebtoken + bcryptjs) |
| **数据同步** | CNB 流水线（`.cnb.yml` + `backend/scripts/syncNow.js`），见 `PIPELINE_SYNC.md` |
| **文件上传** | multer |
| **容器化** | Docker (Node 20 Alpine) |

---

## 🚀 快速开始

### 1. 环境准备

- Node.js >= 18
- PostgreSQL >= 14
- npm

### 2. 初始化数据库

```bash
# 创建数据库
psql -U postgres -c "CREATE DATABASE flathub;"
```

### 3. 配置环境变量

```bash
cd backend
cp .env.example .env
# 编辑 .env 根据实际情况修改数据库连接等配置
```

### 4. 启动后端

```bash
cd backend
npm install
npm start         # 或 npm run dev（文件变化自动重启）
```

首次启动会自动执行以下操作：
- 创建数据库表（`system_config`, `users`, `roles`, `permissions`, `apps_original`, `apps_localized` 等 20+ 表）
- 插入超级管理员账号 `admin`（默认密码见 `.env` 中的 `SUPER_ADMIN_PASSWORD`）
- 插入系统初始角色、权限、操作定义

### 5. 启动前端

```bash
cd frontend
npm install
npm run dev
```

开发服务器默认运行在 `http://localhost:5173`，Vite 自动代理 `/api/*` 到后端 `localhost:3000`。

### 6. 访问后台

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
│   │   │   └── database.js         # PostgreSQL 连接池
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

## 🐳 Docker 部署

```bash
# 构建后端镜像
cd backend && docker build -t flathub-backend .

# 使用 docker-compose 一站式部署
docker-compose up -d   # 需自行编写 docker-compose.yml
```

---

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

MIT License

---

## 🙏 致谢

- [Flathub](https://flathub.org/) — Flatpak 应用商店官方平台
- [Ant Design Vue](https://www.antdv.com/) — 企业级 UI 组件库
