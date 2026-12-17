# Flathub 镜像加速 — 公共 API 文档

> 对外公共 API 路径前缀：`/api/v2`（站内统一包裹：`{ code, message, data }`）
>
> **官方兼容层**：`/api/v2/flathub` 直接返回 Flathub 官方 OpenAPI 结构（无包裹），适合直接对接官方 v2 的客户端，详见第 9 节。
> **数据策略**：优先返回本地化字段（`name_zh` / `summary_zh` / `description_zh`），无自定义时自动 fallback 到官方原始英文。
> **隐藏策略**：管理后台标记为「隐藏」的应用在公共 API 中**完全不可见**。

---

## 目录

1. [应用列表](#1-获取应用id列表-get-apiv2appstream)
2. [应用详情](#2-获取应用详情-get-apiv2appstreamapp_id)
3. [搜索应用](#3-搜索应用-get-apiv2search)
4. [收藏集数据](#4-获取收藏集数据-get-apiv2collectiontype)
5. [分类列表](#5-获取分类列表-get-apiv2collectioncategory)
6. [分类下应用](#6-获取分类下应用列表-get-apiv2collectioncategorycategory)
7. [每日精选](#7-获取每日精选-get-apiv2app-picksapp-of-the-daydate)
8. [每周精选](#8-获取每周精选-get-apiv2app-picksapps-of-the-weekdate)
9. [官方兼容 API](#9-官方兼容-api-apiv2flathub)

---

## 1. 获取应用 ID 列表 `GET /api/v2/appstream`

兼容 Flathub 原生格式，返回应用 ID 字符串数组。

### 请求参数（Query）

| 参数 | 类型 | 必填 | 默认值 | 说明 |
|------|------|------|--------|------|
| `filter` | string | 否 | `apps` | 应用类型筛选。可选值：`apps`（桌面应用）、`addons`（插件）等。Flathub 官方支持的类型值 |
| `source` | string | 否 | — | 来源筛选，支持 `flathub` 与 `flatpark` |
| `detail` | 0/1 | 否 | 0 | 传 `1` 返回应用详情，包含来源与安装字段及 `download_count` |
| `sort` | string | 否 | `app_id` | 排序方式。可选值：`created-at`（按创建时间倒序）、`last-updated-at`（按最后同步时间倒序）。不传则按 `app_id` 升序 |
| `page` | number | 否 | 1 | 页码 |
| `pageSize` | number | 否 | 100 | 每页返回的应用 ID 数量（上限 500） |

### 响应格式

```json
{
  "code": 0,
  "message": "ok",
  "data": {
    "list": [
      "app.grayjay.Grayjay",
      "app.gummi.gummi",
      "app.katvan.Katvan",
      "app.kreya.Kreya"
    ],
    "total": 2456,
    "page": 1,
    "pageSize": 100
  }
}
```

> **注意**：响应格式与 `GET /api/v2/search` 一致，均返回 `{ list, total, page, pageSize }` 结构。兼容 Flathub 原生格式（直接返回数组）已变更为分页格式，按需传递分页参数即可控制输出量。

---

## 2. 获取应用详情 `GET /api/v2/appstream/:app_id`

返回单个应用的完整详情，**本地化优先**。兼容 Flathub 原生 `appstream` 响应格式。

### 路径参数

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `app_id` | string | 是 | 应用唯一标识，如 `org.gimp.GIMP` |

### 查询参数

| 参数 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `locale` | string | - | 语言偏好 |
| `countView` | 0/1 | 1 | 是否计入应用访问统计（热门/趋势应用数据来源）。程序性批量拉取请传 `countView=0`，保证计数只反映真实的详情页访问 |

### 响应字段说明

| 字段 | 类型 | 说明 |
|------|------|------|
| `type` | string | 应用类型 |
| `id` | string | 应用 ID |
| `source` | string | 主来源，取值 `flathub` 或 `flatpark` |
| `source_available` | boolean | 该来源是否仍提供安装 |
| `arches` | array \| null | 发布架构列表，未知时返回 `null` |
| `branch` | string \| null | Flatpak 分支，未知时返回 `null` |
| `flatpakref_url` | string \| null | 主来源的 `.flatpakref` 安装地址。FlatPark 优先使用新镜像域名（`FLATPAKREF_COS_URL`，生产为 `https://dl.flatpak.cn`）的当前版本，尚未同步时返回 FlatPark 官方地址。应用下架时返回 `null` |
| `download_count` | number | 本站累计的安装按钮点击和安装命令复制次数，初始值为 0 |
| `name` | string | 中文名称（`name_zh`）或英文名称（`name_en`） |
| `summary` | string | 中文摘要或英文摘要 |
| `description` | string | 中文描述或英文描述（支持 HTML） |
| `developer_name` | string | 开发者名称 |
| `project_license` | string | 项目许可证 |
| `icon` | string \| null | 本地 LOGO 路径（仅当有本地资源时返回） |
| `icons` | array | 图标数组（当前始终返回空数组，不暴露远程图标） |
| `screenshots` | array | 本地截图列表（仅当有本地截图时返回） |
| `releases` | array | 版本发布信息 |
| `urls` | object | 应用相关链接 |
| `categories` | array | 分类（中文分类优先，无则返回原始英文分类） |
| `keywords` | array | 关键词 |
| `is_free_license` | boolean | 是否为自由许可 |
| `is_mobile_friendly` | boolean | 是否移动端适配 |
| `is_eol` | boolean | 是否停止维护 |
| `is_recommended` | boolean | 管理员是否标记为推荐应用（本站扩展字段，非 Flathub 原生） |

`GET /api/v2/install/:app_id.flatpakref` 下载当前主来源的安装文件，MIME 类型为 `application/vnd.flatpak.ref`。可传 `source=flatpark` 或 `source=flathub` 锁定本次安装的来源。应用隐藏、下架或主来源已经切换时，接口返回 `404`。该接口不会增加详情访问次数。

> **FlatPark 镜像校验**：API 只信任 `FLATPAKREF_COS_URL`（如 `https://dl.flatpak.cn`）指向的域名，
> 并校验 App ID、对象路径 `apps/<app_id>/flatpakref/<sha256>/<app_id>.flatpakref` 与文件 SHA256。
> 其他镜像域名、路径不匹配或哈希不一致时，接口回退到 FlatPark 官方地址；镜像不可用时同样回退。
> 生产 API 只需配置 `FLATPAKREF_COS_URL` 下载域名，COS 写入凭据仅由 CNB 同步任务使用。
> 该域名需在腾讯云 COS 绑定并启用 HTTPS，桶权限保持公有读、私有写即可。

> **字段命名规范（AppStream 对齐）**：应用元数据的布尔标记统一使用
> AppStream/Flathub 风格的 `snake_case`（`is_free_license` / `is_mobile_friendly` /
> `is_eol` / `is_recommended`）。历史字段 `isMobileFriendly` 仍同时返回（兼容别名），
> 新接入方请使用 `snake_case` 字段。
| `_local` | object | 本地化图片信息（`logo` + `screenshots`） |
| `_raw` | object | 原始英文数据，方便调试对比 |

### 响应示例

```json
{
  "code": 0,
  "message": "ok",
  "data": {
    "type": "desktop-application",
    "id": "org.gimp.GIMP",
    "download_count": 0,
    "name": "GIMP  GNU 图像处理程序",
    "summary": "图像编辑与绘图软件",
    "description": "<p>GIMP 是一款跨平台的图像编辑软件...</p>",
    "developer_name": "GIMP 团队",
    "project_license": "GPL-3.0+",
    "icon": "/uploads/apps/org.gimp.GIMP/logo/icon.png",
    "icons": [],
    "screenshots": [
      {
        "sizes": [
          {
            "src": "/uploads/apps/org.gimp.GIMP/screenshots/screenshot_0.png",
            "scale": "1x",
            "width": "1280",
            "height": "720"
          }
        ],
        "caption": "",
        "default": false
      }
    ],
    "releases": [],
    "urls": {
      "homepage": "https://www.gimp.org/"
    },
    "categories": ["Graphics", "Photography"],
    "keywords": ["gimp", "image", "editor"],
    "is_free_license": true,
    "isMobileFriendly": false,
    "is_eol": false,
    "_local": {
      "logo": "/uploads/apps/org.gimp.GIMP/logo/icon.png",
      "screenshots": ["/uploads/apps/org.gimp.GIMP/screenshots/screenshot_0.png"]
    },
    "_raw": {
      "name_en": "GIMP  GNU Image Manipulation Program",
      "summary_en": "Image Editing and Drawing Software",
      "description_en": "<p>GIMP is a cross-platform image editor...</p>",
      "categories_en": ["Graphics", "Photography"]
    }
  }
}
```

### 错误响应

```json
// 404 - 应用不存在或被隐藏
{ "code": 404, "message": "应用不存在", "data": null }
```

### 记录下载量 `POST /api/v2/appstream/:app_id/downloads`

无需登录，使用 `application/json` 请求。点击「安装」时传 `{"action":"install"}`，成功复制完整安装命令时传 `{"action":"copy_command"}`。每次有效请求计一次，成功响应中的 `data.download_count` 为更新后的累计值。

无效请求返回 `400`。应用不存在、隐藏或已下架时返回 `404`。每个 IP 每分钟最多提交 60 次，超限返回 `429`。

### 批量获取应用摘要 `GET /api/v2/appstream/batch/summary`

使用重复的 `id` 参数，每次最多 25 个应用，例如 `?id=org.gimp.GIMP&id=org.videolan.VLC`。`data` 是由 `{ id, name, summary, icon }` 组成的数组，优先返回本地化内容，按请求顺序去重，并省略不存在、已隐藏或已下线的自建应用。调用此接口不会增加详情访问计数。

---

## 3. 搜索应用 `GET /api/v2/search`

支持多条件筛选，返回本地化后的应用摘要列表。
搜索结果也提供应用详情中的来源与安装字段。Flathub 兼容接口 `/api/v2/flathub/*` 按 Flathub 来源筛选。

### 请求参数（Query）

| 参数 | 类型 | 必填 | 默认值 | 说明 |
|------|------|------|--------|------|
| `keyword` | string | 否 | — | 搜索关键词，匹配中文/英文名称和摘要（ILIKE 模糊匹配） |
| `category` | string | 否 | — | 分类筛选，按分类名 ILIKE 匹配 |
| `source` | string | 否 | — | 来源筛选，支持 `flathub` 与 `flatpark` |
| `keyword_tag` | string | 否 | — | 关键词标签筛选（独立于 `keyword`，避免冲突） |
| `developer` | string | 否 | — | 开发者名称 ILIKE 匹配 |
| `type` | string | 否 | — | 应用类型精确匹配（如 `desktop-application`、`console-application`、`addon`） |
| `license` | string | 否 | — | 许可证 ILIKE 匹配 |
| `mobile` | string | 否 | — | 移动端适配筛选：`"true"` 仅适配 / `"false"` 非适配 |
| `free` | string | 否 | — | 自由许可筛选：`"true"` 仅自由 / `"false"` 非自由 |
| `eol` | string | 否 | — | 停止维护筛选：`"true"` 仅 EOL / `"false"` 非 EOL |
| `page` | number | 否 | 1 | 页码 |
| `pageSize` | number | 否 | 20 | 每页条数 |
| `sort` | string | 否 | `name` | 排序方式：`name`（按名称升序）、`created`（按创建时间）、`updated`（按同步时间） |

### 响应示例

```json
{
  "code": 0,
  "message": "ok",
  "data": {
    "list": [
      {
        "id": "org.gimp.GIMP",
        "name": "GIMP  GNU 图像处理程序",
        "summary": "图像编辑与绘图软件",
        "developer_name": "GIMP 团队",
        "type": "desktop-application",
        "project_license": "GPL-3.0+",
        "categories": ["Graphics", "Photography"],
        "keywords": ["gimp", "image", "editor"],
        "is_free_license": true,
        "isMobileFriendly": false,
        "is_eol": false,
        "is_recommended": true
      }
    ],
    "total": 1,
    "page": 1,
    "pageSize": 20
  }
}
```

---
## 4. 获取收藏集数据 `GET /api/v2/collection/:type`

从本地缓存中读取 Flathub 收藏集数据，并自动注入本地化字段（中文名称、摘要、描述、分类、本地截图/图标）。

### 数据来源

从 `collection_cache` 表读取同步时的原始 JSON 数据，然后实时注入本地化信息。数据通过后端定时任务从 Flathub 官方同步。

### 路径参数

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `type` | string | 是 | 收藏集类型，可选值见下表 |

### 请求参数（Query）

| 参数 | 类型 | 必填 | 默认值 | 说明 |
|------|------|------|--------|------|
| `page` | number | 否 | 1 | 页码，最小值为 1 |
| `pageSize` | number | 否 | 20 | 每页返回的应用数量，最大值 500 |

### 支持的收藏集类型

| type 值 | 说明 | Flathub 原始路径 |
|---------|------|-----------------|
| `popular` | 热门应用 | `/collection/popular` |
| `trending` | 趋势应用 | `/collection/trending` |
| `recently-added` | 最新添加 | `/collection/recently-added` |
| `recently-updated` | 最近更新 | `/collection/recently-updated` |
| `mobile` | 移动端适配应用 | `/collection/mobile` |

### 响应格式

响应体直接返回 Flathub 原始数据格式，仅替换其中的应用条目为本地化版本：

- 纯数组格式（`popular`、`recently-added` 等）→ 直接返回数组
- `{ hits: [...] }` 格式（`trending`）→ 保持 `{ hits, query, processingTimeMs, hitsPerPage, page, totalPages, totalHits, ... }` 结构，仅替换 `hits` 数组
- `{ apps: [...] }` 格式 → 保持 `{ apps, ... }` 结构，仅替换 `apps` 数组

> **注意**：每个应用条目中的其他原始字段（`app_id`、`id`、`type`、`developer_name`、`project_license`、`installs_last_month`、`favorites_count` 等）**保持不变**，仅在找到本地化数据时覆盖 `name`、`summary`、`description` 等字段。

### 注入的本地化字段（data 中的每个应用条目）

| 注入字段 | 类型 | 说明 |
|---------|------|------|
| `name` | string | 中文名称（`name_zh`）→ 英文名称（原始 `name`） |
| `summary` | string | 中文摘要（`summary_zh`）→ 英文摘要（原始 `summary`） |
| `description` | string | 中文描述（`description_zh`）→ 英文描述（原始 `description`） |
| `main_categories` | array | 中文分类列表（`categories_zh`），有本地化数据时替换原始 `main_categories` |
| `screenshots` | array | 中文截图列表/本地截图（`screenshots_zh`），有本地化数据时替换原始 `screenshots` |
| `icon` | string \| null | 本地 LOGO 路径（替换远程图标 URL），如 `/uploads/apps/{app_id}/logo/icon.png` |
| `_localized` | boolean | 固定为 `true`，标记该条目已执行本地化注入 |

> **说明**：原始条目中的其他字段（如 `app_id`、`id`、`type`、`developer_name` 等）保持不变，不做任何覆盖。

### 本地化字段优先级

```
name        : name_zh (本地化) > item.name (原始英文)
summary     : summary_zh    > item.summary
description : description_zh > item.description
main_categories: categories_zh 解析为数组 > item.main_categories
screenshots : screenshots_zh 解析为数组 > item.screenshots
icon        : metadata._localLogo (本地路径) > item.icon (远程 URL)
```

### 本地化查询机制

1. 从 `collection_cache` 取到原始 JSON 数据
2. 提取所有 `app_id`（或 `id`）字段，去重
3. 批量查询 `apps_localized` 表（每批 500 个）获取本地化文本
4. 批量查询 `apps_original.metadata` 列（每批 500 个）获取本地图片路径
5. 逐条注入，未找到本地化数据的条目保留原始字段

### 响应示例

#### type=popular（原始为数组格式）

```json
[
  {
    "app_id": "org.gimp.GIMP",
    "name": "GIMP — GNU 图像处理程序",
    "summary": "图像编辑与绘图软件",
    "description": "<p>GIMP 是一款跨平台的图像编辑软件...</p>",
    "icon": "/uploads/apps/org.gimp.GIMP/logo/icon.png",
    "main_categories": ["图形", "摄影"],
    "screenshots": [
      "/uploads/apps/org.gimp.GIMP/screenshots/screenshot_0.png"
    ],
    "developer_name": "GIMP 团队",
    "type": "desktop-application",
    "project_license": "GPL-3.0+",
    "is_free_license": true,
    "_localized": true
  }
]
```

#### type=trending（原始为 `{ hits: [...] }` 格式）

```json
{
  "hits": [
    {
      "app_id": "org.gimp.GIMP",
      "name": "GIMP — GNU 图像处理程序",
      "summary": "图像编辑与绘图软件",
      "icon": "/uploads/apps/org.gimp.GIMP/logo/icon.png",
      "_localized": true
    }
  ],
  "query": "",
  "processingTimeMs": 1,
  "hitsPerPage": 1,
  "page": 1,
  "totalPages": 1000,
  "totalHits": 1000,
  "facetDistribution": null,
  "facetStats": null
}
```

### 错误响应

```json
// 400 - 收藏集类型无效，不在 validTypes 中
{ "code": 400, "message": "无效的收藏集类型: unknown_type", "data": null }

// 404 - 该类型的缓存数据尚未同步（首次部署或同步任务未执行）
{ "code": 404, "message": "收藏集数据尚未同步", "data": null }

// 500 - 查询/注入过程出错
{ "code": 500, "message": "获取收藏集数据失败", "data": null }
```

### 使用注意

- 数据**不是实时**的，取决于后端同步任务频率（默认每 30 分钟同步一次）
- 隐藏应用（`is_hidden = true`）**不会**从收藏集中移除——收藏集数据来源于 Flathub 原始缓存，本地化注入时会正常显示，但该应用在详情页等接口会返回 404
- 如果某个应用尚未同步本地化数据，该条目会保持原始英文内容，且 `_localized` 仍为 `true`
- `page` / `pageSize` 为**服务端分页参数**，用于控制读取缓存时的切分范围，避免一次性拉取全部数据（`pageSize` 最大 500）。响应体直接返回 Flathub 原生格式，**不追加自定义分页元数据**

### 分页请求示例

```bash
# 第 1 页，每页 10 条
GET /api/v2/collection/popular?page=1&pageSize=10

# 第 3 页，每页 50 条
GET /api/v2/collection/recently-added?page=3&pageSize=50

# 最后一页超出范围 → hits 为空数组
GET /api/v2/collection/trending?page=999&pageSize=20
```

---

## 5. 获取分类列表 `GET /api/v2/collection/category`

返回 Flathub 应用分类的英文 slug 数组。数据来源于 `api_cache` 表，键名为 `categories`，通过后端定时同步任务从 Flathub 官方拉取。

### 请求参数

无。

### 响应格式

直接返回分类名称字符串数组（扁平数组，非对象包裹）。

### 数据来源

| 数据表 | 缓存键 | 说明 |
|--------|--------|------|
| `api_cache` | `categories` | 定期从 Flathub 同步的原始分类数据 |

支持两种原始格式：纯字符串数组 `["AudioVideo", "Development", ...]` 或 `{ categories: [...] }` 对象格式，统一解析为平铺数组返回。

### 响应示例

```json
{
  "code": 0,
  "message": "ok",
  "data": [
    "AudioVideo",
    "Development",
    "Education",
    "Game",
    "Graphics",
    "Network",
    "Office",
    "Science",
    "System",
    "Utility"
  ]
}
```

> **注意**：返回的分类名为**英文 slug** 格式（首字母大写驼峰），如 `"AudioVideo"`、`"Graphics"`。如需中文分类名，可在获取分类下应用列表时通过 `apps_localized.categories_zh` 获取。

### 可用分类说明

| 英文 slug | 说明 | 常见中文 |
|-----------|------|---------|
| `AudioVideo` | 音频与视频 | 影音 |
| `Development` | 开发工具 | 开发 |
| `Education` | 教育 | 教育 |
| `Game` | 游戏 | 游戏 |
| `Graphics` | 图形图像 | 图形 |
| `Network` | 网络 | 网络 |
| `Office` | 办公 | 办公 |
| `Science` | 科学与工程 | 科学 |
| `System` | 系统工具 | 系统 |
| `Utility` | 实用工具 | 工具 |

### 错误响应

```json
// 404 - 分类数据尚未同步
{ "code": 404, "message": "分类数据尚未同步", "data": null }
```

### 使用注意

- 分类列表是**静态缓存**，更新频率由后端同步任务决定
- 分类名区分大小写（首字母大写），在 `GET /api/v2/collection/category/:category` 中使用时走 ILIKE 匹配，不区分大小写

---

## 6. 获取分类下应用列表 `GET /api/v2/collection/category/:category`

按分类查询应用列表，从 `apps_original` 表中实时查询，返回兼容 Flathub `{ hits, totalHits, ... }` 的分页格式。

### 与 GET /api/v2/collection/:type 的区别

| 维度 | `/:type` | `/category/:category` |
|------|----------|----------------------|
| 数据来源 | `collection_cache` 表（Flathub 预计算缓存） | `apps_original` 表（实时 SQL 查询） |
| 内容 | 热门/趋势等预计算集合 | 按分类筛选全部应用 |
| 分页 | 无（保持 Flathub 原始结构） | 支持 `page` / `hitsPerPage` |
| 实时性 | 缓存更新周期（~30min） | 实时查询，数据即时反映 |
| 隐藏应用 | 保留（仅在详情页屏蔽） | **SQL 层直接排除** `is_hidden = true` |

### 路径参数

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `category` | string | 是 | 分类名称，如 `Graphics`、`Game`。不区分大小写（ILIKE 匹配），支持部分匹配 |

### 请求参数（Query）

| 参数 | 类型 | 必填 | 默认值 | 说明 |
|------|------|------|--------|------|
| `page` | number | 否 | 1 | 页码，最小值为 1 |
| `hitsPerPage` | number | 否 | 25 | 每页返回的应用数量 |

### 查询逻辑说明

1. 通过 `jsonb_array_elements_text(o.categories)` 将应用的分类 JSONB 数组展开为行
2. 对每个分类元素与 `:category` 参数做 `ILIKE` 模糊匹配（`%category%`）
3. `LEFT JOIN apps_localized` 获取本地化文本
4. 排除 `is_hidden = true` 的隐藏应用
5. 按 `o.name_en` 升序排列
6. 分页后组装兼容 Flathub 的响应格式

### 响应格式

```json
{
  "code": 0,
  "message": "ok",
  "data": {
    "hits": [ ... ],
    "query": "Graphics",
    "processingTimeMs": 0,
    "hitsPerPage": 25,
    "page": 1,
    "totalPages": 3,
    "totalHits": 72
  }
}
```

### 响应顶层字段

| 字段 | 类型 | 说明 |
|------|------|------|
| `hits` | array | 当前页的应用列表，每个条目字段见下方 |
| `query` | string | 请求的 `category` 参数原值回显 |
| `processingTimeMs` | number | 固定 `0`（Flathub 兼容字段，当前未测量耗时） |
| `hitsPerPage` | number | 每页条数（与请求参数一致） |
| `page` | number | 当前页码 |
| `totalPages` | number | 总页数 |
| `totalHits` | number | 该分类下的应用总数 |

### hits 条目字段说明

| 字段 | 类型 | 说明 |
|------|------|------|
| `name` | string | 中文名称（`name_zh`）→ 英文名称（`name_en`） |
| `summary` | string | 中文摘要（`summary_zh`）→ 英文摘要（`summary_en`） |
| `description` | string | 中文描述（`description_zh`）→ 英文描述（`description_en`），支持 HTML |
| `id` | string | 应用 ID，与 `app_id` 相同 |
| `app_id` | string | 应用 ID，与 `id` 相同（Flathub 兼容冗余） |
| `type` | string | 应用类型，如 `desktop-application`、`console-application`、`addon` |
| `project_license` | string | 项目许可证，如 `GPL-3.0+`、`MIT` |
| `is_free_license` | boolean | 是否为 OSI 认证的自由许可证 |
| `icon` | string \| null | 本地 LOGO 路径（`metadata->_localLogo` 优先），如 `/uploads/apps/{app_id}/logo/icon.png`。无本地图片时为 `null` |
| `main_categories` | string | 主分类：中文分类列表第一项（有本地化时）→ 英文分类列表第一项（默认）→ `:category` 参数值（兜底） |
| `developer_name` | string | 开发者名称 |
| `isMobileFriendly` | boolean | 是否适配移动端 |
| `keywords` | array | 关键词列表（来自 `apps_original.keywords` JSONB 列） |
| `_localized` | boolean | 固定为 `true` |

### 响应示例

```json
{
  "code": 0,
  "message": "ok",
  "data": {
    "hits": [
      {
        "name": "Blender — 3D 建模与动画",
        "keywords": ["blender", "3d", "modeling", "animation"],
        "summary": "专业的 3D 建模、动画与渲染工具",
        "description": "<p>Blender 是一款开源的 3D 创作套件...</p>",
        "id": "org.blender.Blender",
        "app_id": "org.blender.Blender",
        "type": "desktop-application",
        "project_license": "GPL-3.0-or-later",
        "is_free_license": true,
        "icon": "/uploads/apps/org.blender.Blender/logo/icon.png",
        "main_categories": "Graphics",
        "developer_name": "Blender Foundation",
        "isMobileFriendly": false,
        "_localized": true
      },
      {
        "name": "GIMP — GNU 图像处理程序",
        "keywords": ["gimp", "image", "editor"],
        "summary": "图像编辑与绘图软件",
        "description": "<p>GIMP 是一款跨平台的图像编辑软件...</p>",
        "id": "org.gimp.GIMP",
        "app_id": "org.gimp.GIMP",
        "type": "desktop-application",
        "project_license": "GPL-3.0+",
        "is_free_license": true,
        "icon": "/uploads/apps/org.gimp.GIMP/logo/icon.png",
        "main_categories": "Graphics",
        "developer_name": "GIMP 团队",
        "isMobileFriendly": false,
        "_localized": true
      }
    ],
    "query": "Graphics",
    "processingTimeMs": 0,
    "hitsPerPage": 25,
    "page": 1,
    "totalPages": 3,
    "totalHits": 72
  }
}
```

### 分页示例

```bash
# 第 1 页，每页 10 条
GET /api/v2/collection/category/Game?page=1&hitsPerPage=10

# 第 3 页，每页 20 条
GET /api/v2/collection/category/Game?page=3&hitsPerPage=20
```

### 分类匹配行为

- `GET /api/v2/collection/category/Graphics` — 匹配分类包含 `Graphics` 的应用
- `GET /api/v2/collection/category/graphics` — 同上，ILIKE 不区分大小写
- `GET /api/v2/collection/category/Graph` — 模糊匹配，会匹配到 `Graphics`、`Graph` 等包含子串的分类
- `GET /api/v2/collection/category/游戏` — 匹配中文分类名（如果原始数据中有中文分类 `categories_zh` 的话）

### 错误响应

```json
// 空结果（无匹配任何应用时 hits 为空数组）
{
  "code": 0,
  "message": "ok",
  "data": {
    "hits": [],
    "query": "NonExistent",
    "processingTimeMs": 0,
    "hitsPerPage": 25,
    "page": 1,
    "totalPages": 0,
    "totalHits": 0
  }
}

// 500 - 数据库查询错误
{ "code": 500, "message": "获取分类应用失败", "data": null }
```

---

## 7. 获取每日精选 `GET /api/v2/app-picks/app-of-the-day[/:date]`

返回每日精选应用，兼容 Flathub 原生格式，优先本地化。`:date` 参数当前保留但忽略（仅返回最近一条缓存）。

### 路径参数

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `date` | string | 否 | 日期字符串（当前未使用，保留兼容） |

### 响应示例

```json
{
  "code": 0,
  "message": "ok",
  "data": {
    "app_id": "org.gimp.GIMP",
    "name": "GIMP  GNU 图像处理程序",
    "summary": "图像编辑与绘图软件",
    "description": "<p>GIMP 是一款跨平台的图像编辑软件...</p>",
    "icon": "/uploads/apps/org.gimp.GIMP/logo/icon.png",
    "_localized": true
  }
}
```

### 路由别名

- `GET /api/v2/app-picks/app-of-the-day` ✅
- `GET /api/v2/app-picks/app-of-the-day/:date` ✅（带日期兼容路径）

---

## 8. 获取每周精选 `GET /api/v2/app-picks/apps-of-the-week[/:date]`

返回每周精选应用列表，兼容 Flathub 原生格式。支持管理员自定义 app 列表和本地化标题。

### 路径参数

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `date` | string | 否 | 日期字符串（当前未使用，保留兼容） |

### 响应字段说明

| 字段 | 类型 | 说明 |
|------|------|------|
| `apps` | array | 应用列表（管理员自定义优先，否则使用缓存） |
| `title` | string | 标题（管理员设置的中文标题优先） |
| `subtitle` | string | 副标题（管理员设置优先） |
| `description` | string | 描述（管理员设置优先） |
| `_localized` | boolean | `true` |

apps 条目中的每个对象包含：`app_id`、`position`、`isFullscreen`，并注入 `name` / `summary` / `icon` 本地化字段。

### 响应示例

```json
{
  "code": 0,
  "message": "ok",
  "data": {
    "apps": [
      {
        "app_id": "org.gimp.GIMP",
        "position": 1,
        "isFullscreen": false,
        "name": "GIMP  GNU 图像处理程序",
        "summary": "图像编辑与绘图软件",
        "icon": "/uploads/apps/org.gimp.GIMP/logo/icon.png"
      }
    ],
    "title": "本周精选",
    "subtitle": "发现优秀的开源应用",
    "description": "每周为你推荐精选的 Flathub 应用",
    "_localized": true
  }
}
```

### 路由别名

以下路由均指向同一接口：
- `GET /api/v2/app-picks/apps-of-the-week` ✅
- `GET /api/v2/app-picks/apps-of-the-week/:date` ✅
- `GET /api/v2/app-picks/app-of-the-week` ✅
- `GET /api/v2/app-picks/app-of-the-week/:date` ✅

---

## 9. 官方兼容 API（`/api/v2/flathub`）

> 面向需要直接对接 Flathub 官方 v2 的客户端，响应结构与
> [flathub.org/api/v2/openapi.json](https://flathub.org/api/v2/openapi.json) 对齐。
>
> 在线文档与调试：`/api/v2/flathub/docs`；OpenAPI 描述：`/api/v2/flathub/openapi.json`。

与上文 `/api/v2` 接口的区别：

- **不使用** `{ code, message, data }` 包裹，直接返回官方 JSON 结构
- 分页参数使用官方命名：`page` / `per_page` / `hits_per_page`
- `locale` 按官方语义：`zh*` 返回中文，其余返回英文
- 隐藏应用、自建应用的可见性规则与站内接口一致

### 已实现端点

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/v2/flathub/appstream` | 应用 ID 列表（`filter`、`sort`，返回 `string[]`） |
| GET | `/api/v2/flathub/appstream/:app_id` | 应用详情（`locale`，补官方 `bundle` 字段） |
| POST | `/api/v2/flathub/search` | 官方搜索（body：`query`、`filters`、`hits_per_page`、`page`） |
| GET | `/api/v2/flathub/summary/:app_id` | 应用大小 / 架构摘要 |
| GET | `/api/v2/flathub/runtimes` | 运行时使用统计 |
| GET | `/api/v2/flathub/platforms` | 平台信息（本站未同步，返回 `{}`） |
| GET | `/api/v2/flathub/addon/:app_id` | 附加组件（本站未同步，返回 `[]`） |
| GET | `/api/v2/flathub/is-fullscreen-app/:app_id` | 是否全屏应用 |
| GET | `/api/v2/flathub/eol/rebase[/:app_id]` | EOL 迁移信息 |
| GET | `/api/v2/flathub/eol/message[/:app_id]` | EOL 提示 |
| GET | `/api/v2/flathub/collection/category` | 分类列表（返回 `string[]`） |
| GET | `/api/v2/flathub/collection/category/:category[/subcategories]` | 分类下应用（支持 `page` / `per_page` / `locale` / `sort_by` / `subcategory`） |
| GET | `/api/v2/flathub/collection/{popular,trending,recently-added,recently-updated,mobile,verified,favorites}` | 收藏集，返回 Meilisearch 结构 |
| GET | `/api/v2/flathub/collection/developer[/:developer]` | 开发者列表 / 开发者应用 |
| GET | `/api/v2/flathub/collection/keywords`、`/collection/keyword?keyword=` | 关键词列表 / 关键词应用 |
| GET | `/api/v2/flathub/app-picks/app-of-the-day[/:date]` | 每日精选（`{ app_id, day }`） |
| GET | `/api/v2/flathub/app-picks/apps-of-the-week[/:date]` | 每周精选（`{ apps: [...] }`） |

### 搜索请求示例

```http
POST /api/v2/flathub/search?locale=zh
Content-Type: application/json

{
  "query": "gimp",
  "filters": [{ "filterType": "category", "value": "Graphics" }],
  "hits_per_page": 21,
  "page": 1
}
```

`filters[].filterType` 支持：`category`、`keyword`、`developer`、`license`、`type`、`mobile`、`free`、`eol`；未知类型会被忽略。

### 数据缺口说明

以下官方字段依赖 flatpak summary / verification 数据，本站未同步，兼容层返回官方允许的空值或最小合法值：

| 端点 / 字段 | 返回值 |
|-------------|--------|
| `platforms` | `{}` |
| `addon/:app_id` | `[]` |
| `collection/verified`、`collection/favorites` | 空 `hits` |
| `eol/*` | 空映射或 `null`（应用不存在时为 404） |
| `summary` 的 `arches` / 大小字段 | `[]` / `null` |
| `AppsIndex.verification_*` | 默认值 |

> 收藏集数据来自同步缓存（每个类型约一页），分页只能在已缓存条目范围内生效。

---

## 全局说明

### 统一响应格式

所有公共 API 响应遵循统一格式：

```typescript
// 成功响应
{
  code: 0,           // 业务码：0 表示成功
  message: "ok",     // 提示信息
  data: T            // 响应数据
}

// 错误响应
{
  code: number,      // 业务码：负数或 HTTP 状态码
  message: string,   // 错误描述
  data: null
}
```

| HTTP 状态码 | 说明 |
|:----------:|------|
| 200 | 成功 |
| 400 | 请求参数无效（如收藏集类型错误） |
| 404 | 资源不存在或尚未同步 |
| 500 | 服务器内部错误 |

### 本地化数据优先级

```
name_zh (本地化) > name_en (原始英文)
summary_zh > summary_en
description_zh > description_en
categories_zh > categories (英文)
_localLogo (本地) > 远程图标
_localScreenshots (本地) > 远程截图
```

### 隐藏应用规则

管理后台将应用标记为 `is_hidden = true` 后，该应用在所有公共 API 中不可见：
- `GET /api/v2/appstream` — 不包含隐藏应用 ID
- `GET /api/v2/appstream/:app_id` — 返回 404
- `GET /api/v2/search` — 搜索结果排除
- `GET /api/v2/collection/:type` — 注入阶段排除
- `GET /api/v2/collection/category/:category` — SQL 层排除
- `GET /api/v2/app-picks/*` — 本地化查询时排除

### 媒体资源路径

LOGO 和截图本地路径格式：
```
/uploads/apps/{app_id}/logo/icon.{ext}
/uploads/apps/{app_id}/screenshots/screenshot_{index}.{ext}
```

前端通过请求 `/uploads/...` 直接访问（后端已配置静态资源托管）。

---

## API 速查表

| # | 方法 | 路径 | 说明 | 分页 | 兼容 Flathub |
|---|------|------|------|:----:|:------------:|
| 1 | GET | `/api/v2/appstream` | 应用 ID 列表（分页） | ✅ | ✅ |
| 2 | GET | `/api/v2/appstream/:app_id` | 应用详情 | — | ✅ |
| — | GET | `/api/v2/appstream/batch/summary` | 批量应用摘要 | — | — |
| 3 | GET | `/api/v2/search` | 搜索应用（多条件筛选） | ✅ | — |
| 4 | GET | `/api/v2/collection/:type` | 收藏集数据 | ✅ | ✅ |
| 5 | GET | `/api/v2/collection/category` | 分类列表 | — | ✅ |
| 6 | GET | `/api/v2/collection/category/:category` | 分类下应用列表 | ✅ | ✅ |
| 7 | GET | `/api/v2/app-picks/app-of-the-day[/:date]` | 每日精选 | — | ✅ |
| 8 | GET | `/api/v2/app-picks/apps-of-the-week[/:date]` | 每周精选 | — | ✅ |
| — | GET | `/api/v2/app-picks/app-of-the-week[/:date]` | 每周精选（别名） | — | ✅ |

> **关于「兼容 Flathub」**：上表 `/api/v2` 接口在字段语义上与官方对齐，但响应仍为站内统一包裹结构。
> 需要直接使用官方裸 JSON 的客户端请使用 `/api/v2/flathub`（见第 9 节）。

---

*生成时间：2025-06-01 · 文档版本：v1.0*
