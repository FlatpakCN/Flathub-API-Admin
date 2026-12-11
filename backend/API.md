# Flathub 镜像加速 & 本地化增强后台管理系统 — API 文档

> 本文档覆盖 `/api/v2`（站内包裹）与 `/api/admin` 接口。
> 新增的 `/api/v2/flathub` Flathub 官方兼容层（官方裸 JSON）见根目录 `API_PUBLIC.md` 第 9 节。

**基础 URL：**
- 公共 API: `/api/v2`
- 官方兼容 API: `/api/v2/flathub`
- 管理后台 API: `/api/admin`

**认证方式：** 管理后台接口除 `POST /auth/login` 外均需携带 JWT Token（Authorization: Bearer `<token>`）

**统一响应格式：**

| 字段 | 类型 | 说明 |
|------|------|------|
| `code` | int | `0` 成功，`-1` 或其他为错误码 |
| `message` | string | 提示信息 |
| `data` | object/null | 响应数据 |

**分页响应格式（使用 `paginate()`）：**

```json
{
  "code": 0,
  "message": "ok",
  "data": {
    "list": [...],
    "total": 100,
    "page": 1,
    "pageSize": 20,
    "totalPages": 5
  }
}
```

---

## 一、公共 API（对外镜像加速接口）

### 1.1 应用列表

**GET** `/api/v2/appstream`

查询参数：

| 参数 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `filter` | string | — | 应用类型筛选：`apps`(桌面应用), `addons`(插件), `console-apps`(命令行) |
| `sort` | string | — | 排序：`created-at`(创建时间), `last-updated-at`(最近更新) |
| `page` | int | 1 | 页码 |
| `pageSize` | int | 100 | 每页数量（最大 500） |

**成功响应 `data`：**

```json
{
  "list": ["org.videolan.VLC", "org.gimp.GIMP", ...],
  "total": 1500,
  "page": 1,
  "pageSize": 100
}
```

---

### 1.2 应用详情

**GET** `/api/v2/appstream/:app_id`

路径参数：

| 参数 | 类型 | 说明 |
|------|------|------|
| `app_id` | string | 应用 ID，如 `org.videolan.VLC` |

**成功响应 `data`：**

```json
{
  "type": "desktop-application",
  "id": "org.videolan.VLC",
  "name": "VLC 媒体播放器",
  "summary": "VLC 是一款自由、开源的跨平台多媒体播放器",
  "description": "完整描述...",
  "developer_name": "VideoLAN",
  "project_license": "GPL-2.0+",
  "icon": "/uploads/apps/org.videolan.VLC/logo/icon.png",
  "icons": [{"url": "...", "width": 128, "height": 128, "scale": 1, "type": "remote"}],
  "screenshots": [...],
  "releases": [...],
  "urls": {...},
  "categories": [...],
  "keywords": [...],
  "is_free_license": true,
  "isMobileFriendly": false,
  "is_eol": false
}
```

---

### 1.3 搜索应用

**GET** `/api/v2/search`

查询参数：

| 参数 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `keyword` | string | — | 名称/摘要关键词（中英文均可） |
| `category` | string | — | 分类筛选（如 `Game`, `Office`） |
| `keyword_tag` | string | — | 关键词标签（如 `player`, `editor`） |
| `developer` | string | — | 开发者名称 |
| `type` | string | — | 应用类型：`desktop-application`, `console-application`, `addon` |
| `license` | string | — | 许可证关键词 |
| `mobile` | string | — | 移动端适配：`true` / `false` |
| `free` | string | — | 自由许可：`true` / `false` |
| `eol` | string | — | 停止维护：`true` / `false` |
| `page` | int | 1 | 页码 |
| `pageSize` | int | 20 | 每页数量 |
| `sort` | string | `name` | 排序：`name`(名称), `created`(创建时间), `updated`(更新时间) |

**成功响应 `data`：**

```json
{
  "list": [
    {
      "id": "org.videolan.VLC",
      "name": "VLC 媒体播放器",
      "summary": "VLC 是一款自由、开源的跨平台多媒体播放器",
      "developer_name": "VideoLAN",
      "type": "desktop-application",
      "project_license": "GPL-2.0+",
      "categories": ["AudioVideo", "Player"],
      "keywords": ["media", "player", "video"],
      "is_free_license": true,
      "isMobileFriendly": false,
      "is_eol": false,
      "is_recommended": true
    }
  ],
  "total": 42,
  "page": 1,
  "pageSize": 20
}
```

---

### 1.4 分类列表

**GET** `/api/v2/collection/category`

**成功响应 `data`：**

```json
["audiovideo", "development", "game", "graphics", "network", "office", "science", "system", "utility"]
```

---

### 1.5 分类下应用

**GET** `/api/v2/collection/category/:category`

路径参数：

| 参数 | 类型 | 说明 |
|------|------|------|
| `category` | string | 分类名（大小写不敏感） |

查询参数：

| 参数 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `page` | int | 1 | 页码 |
| `hitsPerPage` | int | 25 | 每页数量 |

**成功响应 `data`：**

```json
{
  "hits": [
    {
      "name": "VLC 媒体播放器",
      "keywords": ["media", "player"],
      "summary": "VLC 是一款自由、开源的跨平台多媒体播放器",
      "description": "...",
      "id": "org.videolan.VLC",
      "type": "desktop-application",
      "project_license": "GPL-2.0+",
      "is_free_license": true,
      "app_id": "org.videolan.VLC",
      "icon": "/uploads/.../icon.png",
      "main_categories": "AudioVideo",
      "developer_name": "VideoLAN",
      "isMobileFriendly": false,
      "_localized": true
    }
  ],
  "query": "Game",
  "processingTimeMs": 0,
  "hitsPerPage": 25,
  "page": 1,
  "totalPages": 5,
  "totalHits": 120
}
```

---

### 1.6 收藏集数据

**GET** `/api/v2/collection/:type`

路径参数：

| 参数 | 类型 | 说明 |
|------|------|------|
| `type` | string | 收藏集类型：`popular`, `trending`, `recently-added`, `recently-updated`, `mobile` |

查询参数：

| 参数 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `page` | int | 1 | 页码 |
| `pageSize` | int | 20 | 每页数量（最大 500） |

**成功响应 `data`：**

返回注入本地化字段后的原始 Flathub 收藏集数据结构，每项新增：
- `name` — 本地化名称（优先中文）
- `summary` — 本地化摘要（优先中文）
- `description` — 本地化描述（优先中文）
- `main_categories` — 本地化分类
- `screenshots` — 本地化截图
- `icon` — 本地图标路径
- `_localized: true`

---

### 1.7 每日精选

**GET** `/api/v2/app-picks/app-of-the-day[/:date]`

路径参数（可选）：

| 参数 | 类型 | 说明 |
|------|------|------|
| `date` | string | 日期（当前版本忽略，始终返回最新） |

**成功响应 `data`：**

注入本地化字段的每日精选数据结构。包含：
- `name` — 本地化名称
- `summary` — 本地化摘要
- `description` — 本地化描述
- `icon` — 本地图标路径
- `screenshots` — 本地化/自定义截图数组
- `_localized: true`

---

### 1.8 每周精选

**GET** `/api/v2/app-picks/apps-of-the-week[/:date]`

别名：`/api/v2/app-picks/app-of-the-week[/:date]`

**成功响应 `data`：**

注入本地化数据的每周精选结构。每项 app 包含：
- `app_id`
- `name` — 优先中文名称
- `summary` — 优先中文摘要
- `icon` — 本地图标路径
- `screenshots` — 本地化截图

---

## 二、认证接口

### 2.1 登录

**POST** `/api/admin/auth/login`

请求体：

```json
{
  "username": "admin",
  "password": "admin123"
}
```

**成功响应 `data`：**

```json
{
  "token": "eyJhbGciOiJIUzI1NiIs...",
  "user": {
    "id": 1,
    "username": "admin",
    "displayName": "管理员",
    "isSuperAdmin": true,
    "roleId": 1
  }
}
```

---

### 2.2 获取当前用户信息

**GET** `/api/admin/auth/me`

**请求头：** `Authorization: Bearer <token>`

**成功响应 `data`：**

```json
{
  "id": 1,
  "username": "admin",
  "display_name": "管理员",
  "email": "admin@example.com",
  "is_super_admin": true,
  "status": "active",
  "role_id": 1,
  "role_name": "超级管理员",
  "last_login_at": "2025-01-01T00:00:00.000Z",
  "last_login_ip": "127.0.0.1",
  "created_at": "2025-01-01T00:00:00.000Z"
}
```

---

### 2.3 修改密码

**PUT** `/api/admin/auth/password`

**请求头：** `Authorization: Bearer <token>`

请求体：

```json
{
  "oldPassword": "old123",
  "newPassword": "new123456"
}
```

**成功响应 `data`：** `null`

---

## 三、敏感词管理（评论内容过滤）

评论发表接口（POST /api/v2/comments）在保存前用 DFA 引擎（Trie 字典树，NFKC 归一化 + 抗干扰字符跳过）检测内容，命中敏感词返回 `422`：

```json
{ "code": 422, "message": "评论包含敏感内容，请修改后再发表", "data": null }
```

词库数据存于 `sensitive_words` 表：预设词库来自 [konsheng/Sensitive-lexicon](https://github.com/konsheng/Sensitive-lexicon)（`backend/data/sensitive-lexicon/*.txt`，首次启动自动导入），管理员可通过以下接口增删改查，变更即时生效（内存 Trie 重建，无需重启）。

### 3.1 词库列表

**GET** `/api/admin/sensitive-words`

查询参数：`page`、`pageSize`、`category`（分类）、`source`（preset/custom）、`enabled`（true/false）、`keyword`（词模糊搜索）

### 3.2 新增敏感词（支持批量）

**POST** `/api/admin/sensitive-words`

```json
{ "words": "词1\n词2,词3", "category": "自定义" }
```

### 3.3 编辑敏感词

**PUT** `/api/admin/sensitive-words/:id`

```json
{ "word": "新词", "category": "广告", "enabled": false }
```

### 3.4 删除敏感词

**DELETE** `/api/admin/sensitive-words/:id`

### 3.5 重新导入预设词库

**POST** `/api/admin/sensitive-words/import` — 只补齐缺失词（ON CONFLICT DO NOTHING），不影响已有词的启停状态

### 3.6 清空词库

**POST** `/api/admin/sensitive-words/clear` — 删除全部预设与自定义敏感词，并清除首次导入标记（词库文件仍在位时，重启服务会自动重新导入）

### 3.7 词库统计

**GET** `/api/admin/sensitive-words/stats` — 总数/启停/来源分布、分类分布、匹配引擎状态

### 3.8 匹配测试

**POST** `/api/admin/sensitive-words/test`

```json
{ "text": "待检测文本" }
```

**成功响应 `data`：** `{ "hit": true, "category": "分类" }`（命中词不回传）


## 错误码说明

| HTTP 状态码 | 业务 code | 说明 |
|------------|-----------|------|
| 200 | 0 | 成功 |
| 400 | -1 / 400 | 请求参数错误 |
| 401 | 401 | 未认证（需要登录） |
| 403 | 403 | 无权限 / 账号禁用 |
| 404 | 404 | 资源不存在 |
| 500 | -1 | 服务器内部错误 |

## 通用错误响应示例

```json
{
  "code": -1,
  "message": "获取应用列表失败",
  "data": null
}
```
