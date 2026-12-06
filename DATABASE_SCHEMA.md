# PostgreSQL 历史数据库结构

本页用于核对迁移源数据。现行 MySQL 5.7 表结构以 [迁移脚本](backend/migrations/mysql/001_initial.sql) 为准。

## 📋 概述

本文档详细描述 Flathub 镜像加速系统的数据库表结构、字段说明和关系。

---

## 🗄️ 表结构

### 1. apps_original（官方原始数据表）

**说明**：存储从 Flathub 官方 API 拉取的原始应用数据，定时同步覆盖更新。

**建表 SQL**：
```sql
CREATE TABLE apps_original (
  app_id VARCHAR(255) PRIMARY KEY,
  name_en VARCHAR(255),
  summary_en TEXT,
  description_en TEXT,
  developer_name VARCHAR(255),
  project_license VARCHAR(255),
  type VARCHAR(50),
  categories JSONB,
  screenshots JSONB,
  releases JSONB,
  metadata JSONB,
  keywords JSONB,
  urls JSONB,
  is_free_license BOOLEAN,
  is_mobile_friendly BOOLEAN,
  is_eol BOOLEAN,
  synced_at TIMESTAMP DEFAULT NOW(),
  created_at TIMESTAMP DEFAULT NOW()
);
```

**字段说明**：

| 字段 | 类型 | 说明 | 备注 |
|------|------|------|------|
| `app_id` | VARCHAR(255) | 应用唯一标识 | 主键 |
| `name_en` | VARCHAR(255) | 英文名称 | Flathub 原始数据 |
| `summary_en` | TEXT | 英文摘要 | Flathub 原始数据 |
| `description_en` | TEXT | 英文描述 | Flathub 原始数据，支持 HTML |
| `developer_name` | VARCHAR(255) | 开发者名称 | Flathub 原始数据 |
| `project_license` | VARCHAR(255) | 许可证 | Flathub 原始数据 |
| `type` | VARCHAR(50) | 应用类型 | `desktop-application` / `web-application` |
| `categories` | JSONB | 分类数组 | Flathub 原始数据 |
| `screenshots` | JSONB | 截图数组 | Flathub 原始数据 |
| `releases` | JSONB | 发布版本数组 | Flathub 原始数据 |
| `metadata` | JSONB | 元数据对象 | Flathub 原始数据 |
| `keywords` | JSONB | 关键词数组 | Flathub 原始数据 |
| `urls` | JSONB | 应用链接对象 | homepage, bugtracker, donation 等 |
| `is_free_license` | BOOLEAN | 是否自由许可 | Flathub 原始数据 |
| `is_mobile_friendly` | BOOLEAN | 是否移动端适配 | Flathub 原始数据 |
| `is_eol` | BOOLEAN | 是否停止维护 | Flathub 原始数据 |
| `synced_at` | TIMESTAMP | 最后同步时间 | 同步时自动更新 |
| `created_at` | TIMESTAMP | 创建时间 | 首次插入时自动设置 |

**索引**：
```sql
CREATE INDEX idx_apps_original_synced_at ON apps_original(synced_at);
CREATE INDEX idx_apps_original_type ON apps_original(type);
```

---

### 2. apps_localized（本地化数据表）

**说明**：存储管理员自定义的本地化数据，同步任务永不覆盖。

**建表 SQL**：
```sql
CREATE TABLE apps_localized (
  app_id VARCHAR(255) PRIMARY KEY REFERENCES apps_original(app_id),
  name_zh VARCHAR(255),
  summary_zh TEXT,
  description_zh TEXT,
  categories_zh JSONB,
  custom_tags JSONB,
  is_recommended BOOLEAN DEFAULT false,
  is_hidden BOOLEAN DEFAULT false,
  admin_note TEXT,
  updated_at TIMESTAMP DEFAULT NOW()
);
```

**字段说明**：

| 字段 | 类型 | 说明 | 备注 |
|------|------|------|------|
| `app_id` | VARCHAR(255) | 应用唯一标识 | 主键，外键引用 |
| `name_zh` | VARCHAR(255) | 中文名称 | 管理员编辑 |
| `summary_zh` | TEXT | 中文摘要 | 管理员编辑 |
| `description_zh` | TEXT | 中文描述 | 管理员编辑，支持 HTML |
| `categories_zh` | JSONB | 中文分类数组 | 管理员编辑 |
| `custom_tags` | JSONB | 自定义标签 | 管理员编辑 |
| `is_recommended` | BOOLEAN | 是否推荐 | 默认 false |
| `is_hidden` | BOOLEAN | 是否隐藏 | 默认 false |
| `admin_note` | TEXT | 管理员备注 | 内部备注，仅管理员可见 |
| `updated_at` | TIMESTAMP | 最后更新时间 | 编辑时自动更新 |

**索引**：
```sql
CREATE INDEX idx_apps_localized_name_zh ON apps_localized(name_zh);
CREATE INDEX idx_apps_localized_is_recommended ON apps_localized(is_recommended);
CREATE INDEX idx_apps_localized_is_hidden ON apps_localized(is_hidden);
```

**与 apps_original 的关系**：
- 1:1 关系（通过 `app_id`）
- `apps_localized` 是 `apps_original` 的补充
- 对外 API 优先读取 `apps_localized` 字段

---

### 3. sync_logs（同步日志表）

**说明**：记录所有同步任务的执行历史。

**建表 SQL**：
```sql
CREATE TABLE sync_logs (
  id SERIAL PRIMARY KEY,
  task_name VARCHAR(100),
  status VARCHAR(20),
  message TEXT,
  duration INT,
  created_at TIMESTAMP DEFAULT NOW()
);
```

**字段说明**：

| 字段 | 类型 | 说明 | 备注 |
|------|------|------|------|
| `id` | SERIAL | 日志 ID | 主键，自增 |
| `task_name` | VARCHAR(100) | 任务名称 | `full_sync` / `incremental_sync` |
| `status` | VARCHAR(20) | 执行状态 | `success` / `failed` |
| `message` | TEXT | 日志信息 | 包含成功/失败统计 |
| `duration` | INT | 耗时（秒） | 整数 |
| `created_at` | TIMESTAMP | 创建时间 | 默认当前时间 |

**索引**：
```sql
CREATE INDEX idx_sync_logs_created_at ON sync_logs(created_at DESC);
CREATE INDEX idx_sync_logs_task_name ON sync_logs(task_name);
```

**日志示例**：
```
id: 123
task_name: "full_sync"
status: "success"
message: "成功: 5234, 失败: 12, 总计: 5246"
duration: 458
created_at: "2024-12-15 10:30:45"
```

---

### 4. system_config（系统配置表）

**说明**：存储系统级配置参数。

**建表 SQL**：
```sql
CREATE TABLE system_config (
  key VARCHAR(100) PRIMARY KEY,
  value TEXT,
  remark TEXT
);
```

**字段说明**：

| 字段 | 类型 | 说明 | 备注 |
|------|------|------|------|
| `key` | VARCHAR(100) | 配置键 | 主键 |
| `value` | TEXT | 配置值 | 存储 JSON 或字符串 |
| `remark` | TEXT | 配置说明 | 备注信息 |

**配置项示例**：

| Key | Value | Remark |
|-----|-------|--------|
| `sync_cron` | `"0 */6 * * *"` | Cron 表达式 |
| `sync_enabled` | `"false"` | 同步开关 |
| `sync_concurrency` | `"3"` | 并发线程数 |

**操作示例**：
```sql
-- 插入或更新配置
INSERT INTO system_config (key, value, remark) 
VALUES ('sync_cron', '0 */4 * * *', '同步周期 Cron 表达式')
ON CONFLICT (key) DO UPDATE SET value = '0 */4 * * *';

-- 查询配置
SELECT * FROM system_config WHERE key = 'sync_cron';
```

---

### 5. collection_cache（收藏集缓存表）

**说明**：缓存 Flathub 的各种收藏集数据。

**建表 SQL**：
```sql
CREATE TABLE collection_cache (
  collection_type VARCHAR(50) PRIMARY KEY,
  raw_data JSONB,
  synced_at TIMESTAMP DEFAULT NOW()
);
```

**字段说明**：

| 字段 | 类型 | 说明 | 备注 |
|------|------|------|------|
| `collection_type` | VARCHAR(50) | 收藏集类型 | 主键 |
| `raw_data` | JSONB | 原始数据 | Flathub 返回的 JSON |
| `synced_at` | TIMESTAMP | 同步时间 | 默认当前时间 |

**收藏集类型**：

| Type | 说明 |
|------|------|
| `popular` | 热门应用 |
| `trending` | 趋势应用 |
| `recently-added` | 最新应用 |
| `recently-updated` | 最近更新 |
| `mobile` | 手机应用 |

**API 映射**：
```bash
GET /api/v2/collection/popular     → collection_type = 'popular'
GET /api/v2/collection/trending    → collection_type = 'trending'
```

---

### 6. collection_localized（收藏集本地化表）

**说明**：存储收藏集的中文本地化数据，允许管理员为每个收藏集设置中文名称和描述，并可自定义收藏集中的 app 列表。

**建表 SQL**：
```sql
CREATE TABLE collection_localized (
  collection_type VARCHAR(50) PRIMARY KEY,
  name_zh VARCHAR(255),
  description_zh TEXT,
  app_ids JSONB,
  updated_at TIMESTAMP DEFAULT NOW()
);
```

**字段说明**：

| 字段 | 类型 | 说明 | 备注 |
|------|------|------|------|
| `collection_type` | VARCHAR(50) | 收藏集类型 | 主键 |
| `name_zh` | VARCHAR(255) | 中文名称 | 管理员编辑 |
| `description_zh` | TEXT | 中文描述 | 管理员编辑 |
| `app_ids` | JSONB | 自定义 app_id 数组 | 管理员编辑，覆盖原始缓存数据 |
| `updated_at` | TIMESTAMP | 最后更新时间 | 编辑时自动更新 |

**索引**：
```sql
CREATE INDEX idx_collection_localized_name_zh ON collection_localized(name_zh);
```

**使用说明**：
- 当 `app_ids` 不为空时，外部 API 应优先使用此字段作为收藏集 app 列表
- 当 `app_ids` 为空时，回退到 `collection_cache.raw_data` 中的原始数据

---

### 7. app_picks（App Picks 缓存表）

**说明**：缓存 Flathub 的每日/每周精选应用。

**建表 SQL**：
```sql
CREATE TABLE app_picks (
  pick_type VARCHAR(20) PRIMARY KEY,
  app_id VARCHAR(255) NOT NULL,
  date_info JSONB,
  synced_at TIMESTAMP DEFAULT NOW()
);
```

**字段说明**：

| 字段 | 类型 | 说明 | 备注 |
|------|------|------|------|
| `pick_type` | VARCHAR(20) | 精选类型 | 主键 |
| `app_id` | VARCHAR(255) | 应用 ID | 精选应用 |
| `date_info` | JSONB | 日期信息 | 包含选中日期等元数据 |
| `synced_at` | TIMESTAMP | 同步时间 | 默认当前时间 |

**精选类型**：

| Type | 说明 |
|------|------|
| `day` | 每日精选 |
| `week` | 每周精选 |

**API 映射**：
```bash
GET /api/v2/app-picks/day    → pick_type = 'day'
GET /api/v2/app-picks/week   → pick_type = 'week'
```

---

### 8. feed_cache（Feed 缓存表）

**说明**：缓存 Flathub 的 Feed 数据（最近更新、最新应用）。

**建表 SQL**：
```sql
CREATE TABLE feed_cache (
  feed_type VARCHAR(50) PRIMARY KEY,
  raw_data JSONB,
  synced_at TIMESTAMP DEFAULT NOW()
);
```

**字段说明**：

| 字段 | 类型 | 说明 | 备注 |
|------|------|------|------|
| `feed_type` | VARCHAR(50) | Feed 类型 | 主键 |
| `raw_data` | JSONB | 原始数据 | Flathub 返回的 JSON |
| `synced_at` | TIMESTAMP | 同步时间 | 默认当前时间 |

**Feed 类型**：

| Type | 说明 |
|------|------|
| `recent-updates` | 最近更新 Feed |
| `new-apps` | 最新应用 Feed |

---

### 9. api_cache（通用 API 缓存表）

**说明**：缓存 Flathub 的其他公共 API 数据。

**建表 SQL**：
```sql
CREATE TABLE api_cache (
  cache_key VARCHAR(255) PRIMARY KEY,
  raw_data JSONB,
  synced_at TIMESTAMP DEFAULT NOW()
);
```

**字段说明**：

| 字段 | 类型 | 说明 | 备注 |
|------|------|------|------|
| `cache_key` | VARCHAR(255) | 缓存键 | 主键 |
| `raw_data` | JSONB | 原始数据 | Flathub 返回的 JSON |
| `synced_at` | TIMESTAMP | 同步时间 | 默认当前时间 |

**缓存键示例**：

| Key | 说明 |
|-----|------|
| `categories` | 应用分类列表 |
| `keywords` | 关键词列表 |
| `developers` | 开发者列表 |
| `stats` | 统计数据 |
| `year-in-review` | 年度回顾 |

---

### 10. app_picks_localized（精选应用本地化表）

**说明**：存储精选应用的中文本地化数据，允许管理员为 `app_picks` 中的精选应用设置中文标题、副标题和描述，并可自定义精选中的 app 列表。

**建表 SQL**：
```sql
CREATE TABLE app_picks_localized (
  pick_type VARCHAR(20) PRIMARY KEY,
  title_zh VARCHAR(255),
  subtitle_zh VARCHAR(255),
  description_zh TEXT,
  app_ids JSONB,
  updated_at TIMESTAMP DEFAULT NOW()
);
```

**字段说明**：

| 字段 | 类型 | 说明 | 备注 |
|------|------|------|------|
| `pick_type` | VARCHAR(20) | 精选类型 | 主键 |
| `title_zh` | VARCHAR(255) | 中文标题 | 管理员编辑 |
| `subtitle_zh` | VARCHAR(255) | 中文副标题 | 管理员编辑 |
| `description_zh` | TEXT | 中文描述 | 管理员编辑 |
| `app_ids` | JSONB | 自定义 app_id 数组 | 管理员编辑，覆盖原始缓存数据 |
| `updated_at` | TIMESTAMP | 最后更新时间 | 编辑时自动更新 |

**索引**：
```sql
CREATE INDEX idx_app_picks_localized_title_zh ON app_picks_localized(title_zh);
```

**使用说明**：
- 当 `app_ids` 不为空时，外部 API 应优先使用此字段作为精选 app 列表
- 当 `app_ids` 为空时，回退到 `app_picks` 表中的原始 `app_id` 数据

---

### 11. meta_localized（元数据本地化表）

**说明**：存储分类、关键词、开发者的中文本地化名称。

**建表 SQL**：
```sql
CREATE TABLE meta_localized (
  type VARCHAR(20) NOT NULL,
  key VARCHAR(255) NOT NULL,
  name_zh VARCHAR(255),
  updated_at TIMESTAMP DEFAULT NOW(),
  PRIMARY KEY (type, key)
);
```

**字段说明**：

| 字段 | 类型 | 说明 | 备注 |
|------|------|------|------|
| `type` | VARCHAR(20) | 元数据类型 | `categories` / `keywords` / `developers` |
| `key` | VARCHAR(255) | 原始名称 | 如 `"Game"`、`"audio"`、`"Mozilla"` |
| `name_zh` | VARCHAR(255) | 中文名称 | 管理员编辑 |
| `updated_at` | TIMESTAMP | 最后更新时间 | 编辑时自动更新 |

**索引**：
```sql
CREATE INDEX idx_meta_localized_type ON meta_localized(type);
```

---

## 🔗 表关系图

```
┌─────────────────────┐
│ apps_original       │
├─────────────────────┤
│ app_id (PK)         │
│ name_en             │
│ summary_en          │
│ description_en      │
│ ...                 │
└──────────┬──────────┘
           │ 1:1
           │
           │
           ▼
┌─────────────────────┐
│ apps_localized      │
├─────────────────────┤
│ app_id (PK, FK)     │
│ name_zh             │
│ summary_zh          │
│ description_zh      │
│ ...                 │
└─────────────────────┘

┌─────────────────────┐     ┌─────────────────────┐
│ sync_logs           │     │ system_config       │
├─────────────────────┤     ├─────────────────────┤
│ id (PK)             │     │ key (PK)            │
│ task_name           │     │ value               │
│ status              │     │ remark              │
│ message             │     └─────────────────────┘
│ duration            │
│ created_at          │
└─────────────────────┘

┌─────────────────────┐     ┌─────────────────────┐
│ collection_cache    │     │ app_picks           │
├─────────────────────┤     ├─────────────────────┤
│ collection_type     │     │ pick_type (PK)      │
│ raw_data            │     │ app_id              │
│ synced_at           │     │ date_info           │
└─────────────────────┘     │ synced_at           │
                            └──────────┬──────────┘
                                       │ 1:1
                                       │
                                       ▼
                            ┌─────────────────────────┐
                            │ app_picks_localized     │
                            ├─────────────────────────┤
                            │ pick_type (PK, FK)      │
                            │ title_zh                │
                            │ subtitle_zh             │
                            │ description_zh          │
                            │ updated_at              │
                            └─────────────────────────┘

┌─────────────────────┐     ┌─────────────────────┐
│ feed_cache          │     │ api_cache           │
├─────────────────────┤     ├─────────────────────┤
│ feed_type (PK)      │     │ cache_key (PK)      │
│ raw_data            │     │ raw_data            │
│ synced_at           │     │ synced_at           │
└─────────────────────┘     └─────────────────────┘
```

---

## 📝 常用 SQL 查询

### 1. 获取应用列表（分页 + 筛选）

```sql
SELECT
  o.app_id,
  o.name_en,
  o.summary_en,
  l.name_zh,
  l.is_recommended,
  l.is_hidden,
  o.synced_at
FROM apps_original o
LEFT JOIN apps_localized l ON o.app_id = l.app_id
WHERE
  (o.name_en ILIKE '%firefox%' OR l.name_zh ILIKE '%firefox%')
  AND l.name_zh IS NOT NULL
  AND l.is_recommended = true
  AND (l.is_hidden IS NULL OR l.is_hidden = false)
ORDER BY o.synced_at DESC
LIMIT 20 OFFSET 0;
```

### 2. 获取仪表盘统计数据

```sql
-- 总应用数
SELECT COUNT(*) AS count FROM apps_original;

-- 已汉化数量
SELECT COUNT(*) AS count FROM apps_localized 
WHERE name_zh IS NOT NULL AND name_zh != '';

-- 推荐应用数量
SELECT COUNT(*) AS count FROM apps_localized 
WHERE is_recommended = true;

-- 最近同步记录
SELECT created_at, status, message 
FROM sync_logs 
ORDER BY created_at DESC 
LIMIT 1;
```

### 3. 更新本地化数据（UPSERT）

```sql
INSERT INTO apps_localized (
  app_id, name_zh, summary_zh, description_zh,
  categories_zh, custom_tags, is_recommended, is_hidden, admin_note, updated_at
) VALUES (
  'org.gnome.Maps',
  '地图',
  '查看地图、搜索地点',
  '<p>使用地图应用...</p>',
  '["Maps", "导航"]',
  '["GNOME"]',
  true,
  false,
  '推荐应用',
  NOW()
) ON CONFLICT (app_id) DO UPDATE SET
  name_zh = EXCLUDED.name_zh,
  summary_zh = EXCLUDED.summary_zh,
  description_zh = EXCLUDED.description_zh,
  categories_zh = EXCLUDED.categories_zh,
  custom_tags = EXCLUDED.custom_tags,
  is_recommended = EXCLUDED.is_recommended,
  is_hidden = EXCLUDED.is_hidden,
  admin_note = EXCLUDED.admin_note,
  updated_at = NOW();
```

### 4. 查询同步日志（分页）

```sql
SELECT id, task_name, status, message, duration, created_at
FROM sync_logs
ORDER BY created_at DESC
LIMIT 20 OFFSET 0;
```

### 5. 批量重置应用本地化数据

```sql
UPDATE apps_localized SET
  name_zh = NULL,
  summary_zh = NULL,
  description_zh = NULL,
  categories_zh = NULL,
  custom_tags = NULL,
  is_recommended = false,
  is_hidden = false,
  admin_note = NULL,
  updated_at = NOW()
WHERE app_id IN ('app1', 'app2', 'app3');
```

---

## 🚨 注意事项

1. **数据安全**：
   - `apps_original` 是原始数据来源，切勿手动修改
   - `apps_localized` 是管理员自定义数据，同步任务不会覆盖
   - 定期备份数据库，尤其是 `apps_localized` 表

2. **性能优化**：
   - 使用 JSONB 类型存储复杂结构，避免多次查询
   - 为常用查询字段添加索引
   - 合理设置连接池大小

3. **一致性**：
   - 确保 `apps_localized.app_id` 总是存在于 `apps_original.app_id` 中
   - 同步任务失败时，检查数据库约束是否正确

4. **字符编码**：
   - 数据库使用 UTF-8 编码
   - JSONB 字段存储的是 JSON 字符串，确保转义正确

---

**最后更新**：2026-05-25
