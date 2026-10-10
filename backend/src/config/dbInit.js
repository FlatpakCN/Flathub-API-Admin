/**
 * 数据库初始化与种子数据
 * 从 app.js 抽出，供 HTTP 服务（app.js）与独立同步脚本（scripts/syncNow.js）复用。
 * 所有语句均为幂等操作（CREATE TABLE IF NOT EXISTS / ON CONFLICT DO NOTHING），
 * 可安全地在任意进程中被重复调用。
 */
const config = require('./index');
const pool = require('./database');

/**
 * 初始化数据库表（幂等）
 */
async function initDatabase() {
  console.log('[DB] 检查并创建数据库表...');

  // 1. 官方原始数据表
  await pool.query(`
    CREATE TABLE IF NOT EXISTS apps_original (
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
  `);

  // 2. 管理员自定义本地化表
  await pool.query(`
    CREATE TABLE IF NOT EXISTS apps_localized (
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
  `);

  // 2a. 迁移：给 apps_original 添加 keywords 列（兼容旧库）
  try {
    await pool.query(`
      ALTER TABLE apps_original
      ADD COLUMN IF NOT EXISTS keywords JSONB
    `);
  } catch (e) {
    if (!e.message.includes('already exists') && !e.message.includes('does not exist')) throw e;
  }

  // 2b. 迁移：给 apps_original 添加 urls 列（兼容旧库）
  try {
    await pool.query(`
      ALTER TABLE apps_original
      ADD COLUMN IF NOT EXISTS urls JSONB
    `);
  } catch (e) {
    if (!e.message.includes('already exists') && !e.message.includes('does not exist')) throw e;
  }

  // 2c. 迁移：给 apps_original 添加 is_free_license / is_mobile_friendly / is_eol 列（兼容旧库）
  try {
    await pool.query(`
      ALTER TABLE apps_original
      ADD COLUMN IF NOT EXISTS is_free_license BOOLEAN
    `);
  } catch (e) {
    if (!e.message.includes('already exists') && !e.message.includes('does not exist')) throw e;
  }
  try {
    await pool.query(`
      ALTER TABLE apps_original
      ADD COLUMN IF NOT EXISTS is_mobile_friendly BOOLEAN
    `);
  } catch (e) {
    if (!e.message.includes('already exists') && !e.message.includes('does not exist')) throw e;
  }
  try {
    await pool.query(`
      ALTER TABLE apps_original
      ADD COLUMN IF NOT EXISTS is_eol BOOLEAN
    `);
  } catch (e) {
    if (!e.message.includes('already exists') && !e.message.includes('does not exist')) throw e;
  }

  // 2d. 迁移：给 apps_localized 添加 screenshots_zh 列（兼容旧库）
  try {
    await pool.query(`
      ALTER TABLE apps_localized
      ADD COLUMN IF NOT EXISTS screenshots_zh JSONB
    `);
  } catch (e) {
    // 如果列已存在或表不存在则忽略
    if (!e.message.includes('already exists') && !e.message.includes('does not exist')) throw e;
  }

  // 2e. 迁移：清洗关键词脏字符（幂等）
  // 上游 Flathub 数据中部分关键词带首尾引号/空白/制表符（如 '"game'、'"USB'、'adventure"'），
  // 与 syncService.sanitizeKeywords 的清洗规则保持一致
  const KEYWORD_CLEAN_SQL = `btrim(regexp_replace(k, '^([[:space:]''"\u201c\u201d\u2018\u2019]+)|([[:space:]''"\u201c\u201d\u2018\u2019]+)$', '', 'g'))`;
  try {
    const kwResult = await pool.query(`
      UPDATE apps_original SET keywords = (
        SELECT COALESCE(jsonb_agg(cleaned), '[]'::jsonb)
        FROM (
          SELECT ${KEYWORD_CLEAN_SQL} AS cleaned
          FROM jsonb_array_elements_text(keywords) AS t(k)
          WHERE ${KEYWORD_CLEAN_SQL} <> ''
        ) s
      )
      WHERE jsonb_typeof(keywords) = 'array'
        AND jsonb_array_length(keywords) > 0
        AND EXISTS (
          SELECT 1 FROM jsonb_array_elements_text(keywords) AS t(k)
          WHERE ${KEYWORD_CLEAN_SQL} IS DISTINCT FROM k
        )
    `);
    if (kwResult.rowCount > 0) {
      console.log(`[DBInit] 已清洗 ${kwResult.rowCount} 个应用的关键词脏字符`);
    }
  } catch (e) {
    // 表不存在（首次启动）时忽略
    if (!e.message.includes('does not exist')) console.error('[DBInit] 清洗 apps_original.keywords 失败:', e.message);
  }
  try {
    // 上游关键词条目为 { keyword, count } 对象：按 keyword 字段清洗并保留 count；
    // 兼容历史纯字符串元素（e->>'keyword' 为 NULL 会被过滤），以及已被污染成
    // "[object Object]" 的旧缓存（同样被过滤，等下次关键词同步重新填充）
    const kwClean = (expr) => KEYWORD_CLEAN_SQL.replace(/\bk\b/g, expr);
    const cacheResult = await pool.query(`
      UPDATE api_cache SET raw_data = jsonb_build_object(
        'keywords', (
          SELECT COALESCE(jsonb_agg(jsonb_build_object('keyword', cleaned, 'count', cnt)), '[]'::jsonb)
          FROM (
            SELECT DISTINCT ON (cleaned) cleaned, e->'count' AS cnt
            FROM (
              SELECT e, ${kwClean(`(e->>'keyword')`)} AS cleaned
              FROM jsonb_array_elements(raw_data->'keywords') AS t(e)
            ) t2
            WHERE cleaned IS NOT NULL AND cleaned <> ''
            ORDER BY cleaned
          ) s
        ),
        'total', (
          SELECT COUNT(DISTINCT cleaned)
          FROM (
            SELECT ${kwClean(`(e->>'keyword')`)} AS cleaned
            FROM jsonb_array_elements(raw_data->'keywords') AS t(e)
          ) t2
          WHERE cleaned IS NOT NULL AND cleaned <> ''
        )
      )
      WHERE cache_key = 'keywords'
        AND jsonb_typeof(raw_data->'keywords') = 'array'
        AND jsonb_array_length(raw_data->'keywords') > 0
    `);
    if (cacheResult.rowCount > 0) {
      console.log('[DBInit] 已清洗关键词缓存（api_cache.keywords）');
    }
  } catch (e) {
    if (!e.message.includes('does not exist')) console.error('[DBInit] 清洗 api_cache 关键词缓存失败:', e.message);
  }

  // 2f. 迁移：规整 categories 非法值（幂等）
  // 分类查询用 jsonb_array_elements_text 展开 apps_original.categories / apps_localized.categories_zh，
  // 任何一行存了字符串标量（历史收录写入）都会让全部分类页/搜索 500。
  // 字符串标量包成单元素数组，其余非数组值重置为空数组。
  try {
    const catResult = await pool.query(`
      UPDATE apps_original
      SET categories = CASE WHEN jsonb_typeof(categories) = 'string'
        THEN jsonb_build_array(categories) ELSE '[]'::jsonb END
      WHERE categories IS NOT NULL AND jsonb_typeof(categories) <> 'array'
    `);
    if (catResult.rowCount > 0) {
      console.log(`[DBInit] 已规整 ${catResult.rowCount} 个应用的非法 categories 值`);
    }
    const catZhResult = await pool.query(`
      UPDATE apps_localized
      SET categories_zh = CASE WHEN jsonb_typeof(categories_zh) = 'string'
        THEN jsonb_build_array(categories_zh) ELSE '[]'::jsonb END
      WHERE categories_zh IS NOT NULL AND jsonb_typeof(categories_zh) <> 'array'
    `);
    if (catZhResult.rowCount > 0) {
      console.log(`[DBInit] 已规整 ${catZhResult.rowCount} 个应用的非法 categories_zh 值`);
    }
  } catch (e) {
    if (!e.message.includes('does not exist')) console.error('[DBInit] 规整 categories 失败:', e.message);
  }

  // 2g. 迁移：自建应用截图回填 metadata._localScreenshots（幂等）
  // 详情接口（appService.buildAppDetail）只读 metadata._localScreenshots，而旧版 saveFields
  // 只写 screenshots 列 —— 已保存的截图不出现在详情页；启动时把列值回填进 metadata。
  // 仅限自建应用（metadata._origin='builder'）：镜像应用的 screenshots 列是 Flathub 原图，刻意不对外。
  try {
    const shotResult = await pool.query(`
      UPDATE apps_original
      SET metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('_localScreenshots', screenshots),
          synced_at = NOW()
      WHERE metadata->>'_origin' = 'builder'
        AND NOT (metadata ? '_localScreenshots')
        AND jsonb_typeof(screenshots) = 'array'
        AND jsonb_array_length(screenshots) > 0
    `);
    if (shotResult.rowCount > 0) {
      console.log(`[DBInit] 已回填 ${shotResult.rowCount} 个自建应用的截图到 metadata._localScreenshots`);
    }
  } catch (e) {
    if (!e.message.includes('does not exist')) console.error('[DBInit] 回填自建应用截图失败:', e.message);
  }

  // 2h. 迁移：搜索性能——pg_trgm 扩展 + GIN trigram 索引（全自动、幂等，重启即生效）
  // /api/v2/search 与 /api/v2/collection/category/:cat 的 ILIKE '%kw%' 无索引时是全表顺序扫描
  // （数千应用 × 每请求两查询），公开接口可被低成本打满 CPU；gin_trgm_ops 原生支持 ILIKE。
  // pg_trgm 自 PG 13 起是 trusted 扩展，普通建库用户即可自动安装；
  // 更老版本/无权限时跳过（不阻断启动），下次重启自动重试，人工补救只需超管执行一次
  // CREATE EXTENSION pg_trgm; 再重启本服务即可补齐索引。
  try {
    const ext = await pool.query(`SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm'`);
    if (ext.rowCount === 0) {
      await pool.query(`CREATE EXTENSION IF NOT EXISTS pg_trgm`);
      console.log('[DBInit] 已自动安装 pg_trgm 扩展');
    }
    // 扩展就绪后逐条建索引：单条失败不影响其余（表可能尚在、锁冲突等），且下次重启幂等补齐
    const trgmIndexes = [
      ['idx_apps_original_name_en_trgm',
        `CREATE INDEX IF NOT EXISTS idx_apps_original_name_en_trgm ON apps_original USING gin (name_en gin_trgm_ops)`],
      ['idx_apps_original_summary_en_trgm',
        `CREATE INDEX IF NOT EXISTS idx_apps_original_summary_en_trgm ON apps_original USING gin (summary_en gin_trgm_ops)`],
      ['idx_apps_localized_name_zh_trgm',
        `CREATE INDEX IF NOT EXISTS idx_apps_localized_name_zh_trgm ON apps_localized USING gin (name_zh gin_trgm_ops)`],
      ['idx_apps_localized_summary_zh_trgm',
        `CREATE INDEX IF NOT EXISTS idx_apps_localized_summary_zh_trgm ON apps_localized USING gin (summary_zh gin_trgm_ops)`],
    ];
    for (const [name, sql] of trgmIndexes) {
      try {
        await pool.query(sql);
      } catch (e) {
        console.error(`[DBInit] 创建搜索索引 ${name} 失败（下次启动自动重试）:`, e.message);
      }
    }
    console.log('[DBInit] pg_trgm 搜索索引已就绪');
  } catch (e) {
    console.warn('[DBInit] pg_trgm 扩展安装失败，本轮跳过搜索索引（不影响启动）:',
      e.message,
      '| 如 PG < 13 或当前用户无 CREATE 权限，请数据库超管执行 CREATE EXTENSION pg_trgm; 后重启本服务');
  }

  // 3. 同步日志表
  await pool.query(`
    CREATE TABLE IF NOT EXISTS sync_logs (
      id SERIAL PRIMARY KEY,
      task_name VARCHAR(100),
      status VARCHAR(20),
      message TEXT,
      duration INT,
      created_at TIMESTAMP DEFAULT NOW()
    );
  `);

  // 3b. AI 翻译任务表（后台/流水线翻译任务进度持久化，前端"翻译日志"页面数据来源）
  await pool.query(`
    CREATE TABLE IF NOT EXISTS translation_jobs (
      job_id VARCHAR(64) PRIMARY KEY,
      source VARCHAR(20) NOT NULL DEFAULT 'admin-batch',
      status VARCHAR(20) NOT NULL DEFAULT 'pending',
      total INT NOT NULL DEFAULT 0,
      processed INT NOT NULL DEFAULT 0,
      success_count INT NOT NULL DEFAULT 0,
      error_count INT NOT NULL DEFAULT 0,
      errors JSONB DEFAULT '[]',
      message TEXT,
      created_at TIMESTAMP DEFAULT NOW(),
      updated_at TIMESTAMP DEFAULT NOW(),
      finished_at TIMESTAMP
    );
  `);
  // 任务列表按创建时间倒序查询，建索引加速
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_translation_jobs_created_at ON translation_jobs (created_at DESC)
  `);

  // 4. 系统配置表
  await pool.query(`
    CREATE TABLE IF NOT EXISTS system_config (
      key VARCHAR(100) PRIMARY KEY,
      value TEXT,
      remark TEXT
    );
  `);

  // 5. 应用集缓存表（popular / trending / newest / recently-updated / mobile）
  await pool.query(`
    CREATE TABLE IF NOT EXISTS collection_cache (
      collection_type VARCHAR(50) PRIMARY KEY,
      raw_data JSONB,
      synced_at TIMESTAMP DEFAULT NOW()
    );
  `);

  // 6. App Picks 表（每日 / 每周精选）
  await pool.query(`
    CREATE TABLE IF NOT EXISTS app_picks (
      pick_type VARCHAR(20) PRIMARY KEY,
      app_id VARCHAR(255),
      date_info JSONB,
      synced_at TIMESTAMP DEFAULT NOW()
    );
  `);

  // 7. 通用 API 缓存表（categories / keywords / developers 等）
  await pool.query(`
    CREATE TABLE IF NOT EXISTS api_cache (
      cache_key VARCHAR(255) PRIMARY KEY,
      raw_data JSONB,
      synced_at TIMESTAMP DEFAULT NOW()
    );
  `);

  // 9. 应用集本地化表（中文名称/描述 + 自定义 app 列表）
  await pool.query(`
    CREATE TABLE IF NOT EXISTS collection_localized (
      collection_type VARCHAR(50) PRIMARY KEY,
      name_zh VARCHAR(255),
      description_zh TEXT,
      app_ids JSONB,
      updated_at TIMESTAMP DEFAULT NOW()
    );
  `);

  // 10. 精选应用本地化表（中文标题/描述 + 自定义 app 列表）
  await pool.query(`
    CREATE TABLE IF NOT EXISTS app_picks_localized (
      pick_type VARCHAR(20) PRIMARY KEY,
      title_zh VARCHAR(255),
      subtitle_zh VARCHAR(255),
      description_zh TEXT,
      app_ids JSONB,
      updated_at TIMESTAMP DEFAULT NOW()
    );
  `);

  // 11. 迁移：给已有本地化表添加 app_ids 列（兼容旧表）
  try {
    await pool.query(`ALTER TABLE collection_localized ADD COLUMN IF NOT EXISTS app_ids JSONB`);
  } catch (e) { /* 忽略 */ }
  try {
    await pool.query(`ALTER TABLE app_picks_localized ADD COLUMN IF NOT EXISTS app_ids JSONB`);
  } catch (e) { /* 忽略 */ }

  // ====== 元数据本地化表 ======

  // 12. 分类/关键词/开发者本地化
  await pool.query(`
    CREATE TABLE IF NOT EXISTS meta_localized (
      type VARCHAR(20) NOT NULL,
      key VARCHAR(255) NOT NULL,
      name_zh VARCHAR(255),
      updated_at TIMESTAMP DEFAULT NOW(),
      PRIMARY KEY (type, key)
    );
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_meta_localized_type ON meta_localized(type)`);

  // ====== 用户管理相关表 ======

  // 13. 用户表
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      username VARCHAR(100) UNIQUE NOT NULL,
      password_hash VARCHAR(255) NOT NULL,
      display_name VARCHAR(100),
      email VARCHAR(255),
      role_id INTEGER,
      is_super_admin BOOLEAN DEFAULT false,
      status VARCHAR(20) DEFAULT 'active',
      logto_sub VARCHAR(255),
      last_login_at TIMESTAMP,
      last_login_ip VARCHAR(45),
      created_at TIMESTAMP DEFAULT NOW(),
      updated_at TIMESTAMP DEFAULT NOW()
    );
  `);
  // 旧库升级：补充 Logto 绑定字段（一个 Logto 身份最多绑定一个本地用户）
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS logto_sub VARCHAR(255)`);
  // 旧库升级：头像（登录时从 Logto picture claim 转存 COS 后的地址）
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar VARCHAR(500)`);
  await pool.query(
    `CREATE UNIQUE INDEX IF NOT EXISTS users_logto_sub_uidx ON users (logto_sub) WHERE logto_sub IS NOT NULL`
  );

  // 13. 角色表
  await pool.query(`
    CREATE TABLE IF NOT EXISTS roles (
      id SERIAL PRIMARY KEY,
      name VARCHAR(100) UNIQUE NOT NULL,
      description TEXT,
      is_system BOOLEAN DEFAULT false,
      created_at TIMESTAMP DEFAULT NOW(),
      updated_at TIMESTAMP DEFAULT NOW()
    );
  `);

  // 14. 权限表
  await pool.query(`
    CREATE TABLE IF NOT EXISTS permissions (
      id SERIAL PRIMARY KEY,
      code VARCHAR(100) UNIQUE NOT NULL,
      name VARCHAR(100) NOT NULL,
      group_name VARCHAR(100),
      description TEXT,
      created_at TIMESTAMP DEFAULT NOW()
    );
  `);

  // 15. 角色权限关联表
  await pool.query(`
    CREATE TABLE IF NOT EXISTS role_permissions (
      id SERIAL PRIMARY KEY,
      role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
      permission_id INTEGER NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
      UNIQUE(role_id, permission_id)
    );
  `);

  // 16. 操作日志表
  await pool.query(`
    CREATE TABLE IF NOT EXISTS operation_logs (
      id SERIAL PRIMARY KEY,
      user_id INTEGER,
      username VARCHAR(100),
      action VARCHAR(100) NOT NULL,
      target_type VARCHAR(50),
      target_id VARCHAR(255),
      detail TEXT,
      ip VARCHAR(45),
      user_agent TEXT,
      created_at TIMESTAMP DEFAULT NOW()
    );
  `);

  // 17. 操作定义表
  await pool.query(`
    CREATE TABLE IF NOT EXISTS user_operations (
      id SERIAL PRIMARY KEY,
      code VARCHAR(100) UNIQUE NOT NULL,
      name VARCHAR(100) NOT NULL,
      description TEXT,
      is_system BOOLEAN DEFAULT false,
      created_at TIMESTAMP DEFAULT NOW()
    );
  `);

  // 18. 备份任务表（持久化后台任务状态）
  await pool.query(`
    CREATE TABLE IF NOT EXISTS backup_tasks (
      id VARCHAR(36) PRIMARY KEY,
      type VARCHAR(20) NOT NULL DEFAULT 'backup',
      status VARCHAR(20) NOT NULL DEFAULT 'pending',
      progress INTEGER NOT NULL DEFAULT 0,
      message TEXT DEFAULT '',
      task_data JSONB DEFAULT '{}',
      result JSONB DEFAULT NULL,
      created_at TIMESTAMP DEFAULT NOW(),
      updated_at TIMESTAMP DEFAULT NOW()
    );
  `);

  // 19. 评论表（主站发行版配置 / 文档 / Apps 应用详情；先发后审，仅一级回复）
  await pool.query(`
    CREATE TABLE IF NOT EXISTS comments (
      id SERIAL PRIMARY KEY,
      target_type VARCHAR(30) NOT NULL,
      target_key VARCHAR(255) NOT NULL,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      parent_id INTEGER REFERENCES comments(id) ON DELETE CASCADE,
      content TEXT NOT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'visible',
      is_pinned BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMP DEFAULT NOW(),
      updated_at TIMESTAMP DEFAULT NOW()
    );
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_comments_target ON comments (target_type, target_key)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_comments_user ON comments (user_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_comments_parent ON comments (parent_id)`);

  // 20b. 应用 API 访问计数表（按日聚合，公共 API 应用详情每次访问 +1）
  // 热门应用 = 全时段 SUM；趋势应用 = 近 N 天 SUM（后台仪表盘展示，
  // 并为后续热门/趋势应用集本地化提供数据基础）
  await pool.query(`
    CREATE TABLE IF NOT EXISTS app_view_daily (
      app_id VARCHAR(255) NOT NULL REFERENCES apps_original(app_id) ON DELETE CASCADE,
      view_date DATE NOT NULL,
      count INT NOT NULL DEFAULT 0,
      PRIMARY KEY (app_id, view_date)
    );
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_app_view_daily_date ON app_view_daily (view_date)`);

  // 20. 通知表（评论回复 / @提及；评论删除时级联删除相关通知）
  await pool.query(`
    CREATE TABLE IF NOT EXISTS notifications (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type VARCHAR(20) NOT NULL DEFAULT 'reply',
      comment_id INTEGER NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
      actor_id INTEGER,
      target_type VARCHAR(30) NOT NULL DEFAULT '',
      target_key VARCHAR(255) NOT NULL DEFAULT '',
      excerpt VARCHAR(200) NOT NULL DEFAULT '',
      is_read BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMP DEFAULT NOW()
    );
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_notifications_user_time ON notifications (user_id, created_at DESC)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_notifications_user_unread ON notifications (user_id) WHERE is_read = false`);

  // 21. 敏感词表（评论内容过滤；词库来源 konsheng/Sensitive-lexicon + 管理员自定义）
  await pool.query(`
    CREATE TABLE IF NOT EXISTS sensitive_words (
      id SERIAL PRIMARY KEY,
      word VARCHAR(100) UNIQUE NOT NULL,
      category VARCHAR(50) DEFAULT '自定义',
      source VARCHAR(20) NOT NULL DEFAULT 'custom',
      enabled BOOLEAN NOT NULL DEFAULT true,
      created_at TIMESTAMP DEFAULT NOW(),
      updated_at TIMESTAMP DEFAULT NOW()
    );
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_sensitive_words_category ON sensitive_words (category)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_sensitive_words_enabled ON sensitive_words (enabled)`);

  // 21. 用户应用集（"我的"页面；名称允许重复，id 全局唯一）
  await pool.query(`
    CREATE TABLE IF NOT EXISTS user_collections (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name VARCHAR(60) NOT NULL,
      description VARCHAR(500),
      created_at TIMESTAMP DEFAULT NOW(),
      updated_at TIMESTAMP DEFAULT NOW()
    );
  `);
  // 迁移：给已有应用集表补 description 列（兼容旧库，幂等）
  await pool.query(`ALTER TABLE user_collections ADD COLUMN IF NOT EXISTS description VARCHAR(500)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_user_collections_user ON user_collections (user_id, updated_at DESC)`);

  // 22. 应用集成员（应用集合；同一应用集内应用唯一，删除应用集级联清理）
  await pool.query(`
    CREATE TABLE IF NOT EXISTS user_collection_apps (
      collection_id UUID NOT NULL REFERENCES user_collections(id) ON DELETE CASCADE,
      app_id VARCHAR(255) NOT NULL,
      added_at TIMESTAMP DEFAULT NOW(),
      PRIMARY KEY (collection_id, app_id)
    );
  `);

  // 23. 账户收藏（收藏应用 / 收藏别人的应用集；target_id 按类型存 app_id 或应用集 UUID，
  //     目标被删除时列表接口按 JOIN 不到而自动隐藏，收藏记录保留便于复活场景）
  await pool.query(`
    CREATE TABLE IF NOT EXISTS user_favorites (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      target_type VARCHAR(20) NOT NULL,
      target_id VARCHAR(255) NOT NULL,
      created_at TIMESTAMP DEFAULT NOW(),
      PRIMARY KEY (user_id, target_type, target_id)
    );
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_user_favorites_target ON user_favorites (target_type, target_id)`);

  // 24. 应用集访问计数（按日聚合；详情页每次访问 +1，为热门应用集排序提供数据）
  await pool.query(`
    CREATE TABLE IF NOT EXISTS collection_view_daily (
      collection_id UUID NOT NULL REFERENCES user_collections(id) ON DELETE CASCADE,
      view_date DATE NOT NULL,
      count INT NOT NULL DEFAULT 0,
      PRIMARY KEY (collection_id, view_date)
    );
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_collection_view_daily_date ON collection_view_daily (view_date)`);

  console.log('[DB] 数据库表初始化完成');
}

/** 种子数据：预设权限 + 角色 + 超级管理员（幂等，仅首次插入） */
async function seedData() {
  const bcrypt = require('bcryptjs');

  // ---------- 权限预设 ----------
  const permissions = [
    ['dashboard:view', '查看仪表盘', '仪表盘'],
    ['app:list', '查看应用列表', '应用管理'],
    ['app:localize', '编辑本地化', '应用管理'],
    ['app:manage', '管理应用(隐藏/推荐)', '应用管理'],
    ['sync:trigger', '触发同步', '同步管理'],
    ['sync:view', '查看同步日志', '同步管理'],
    ['sync:configure', '配置同步设置', '同步管理'],
    ['collection:view', '查看应用集', '应用集'],
    ['collection:edit', '编辑应用集', '应用集'],
    ['apppicks:view', '查看精选应用', '精选应用'],
    ['apppicks:edit', '编辑精选应用', '精选应用'],
    ['system:config', '系统配置管理', '系统配置'],
    ['user:list', '查看用户', '用户管理'],
    ['user:create', '创建用户', '用户管理'],
    ['user:edit', '编辑用户', '用户管理'],
    ['user:delete', '删除用户', '用户管理'],
    ['role:list', '查看角色', '角色管理'],
    ['role:create', '创建角色', '角色管理'],
    ['role:edit', '编辑角色', '角色管理'],
    ['role:delete', '删除角色', '角色管理'],
    ['permission:list', '查看权限', '权限管理'],
    ['permission:assign', '分配权限', '权限管理'],
    ['log:view', '查看操作日志', '日志管理'],
    ['comment:list', '查看评论', '评论管理'],
    ['comment:manage', '管理评论(隐藏/删除/置顶)', '评论管理'],
    ['backup:manage', '数据备份与恢复', '系统配置'],
    ['operation:list', '查看操作定义', '操作管理'],
    ['operation:manage', '管理操作定义', '操作管理'],
  ];

  for (const [code, name, group] of permissions) {
    await pool.query(
      `INSERT INTO permissions (code, name, group_name)
       VALUES ($1, $2, $3)
       ON CONFLICT (code) DO NOTHING`,
      [code, name, group]
    );
  }

  // ---------- 角色预设 ----------
  await pool.query(
    `INSERT INTO roles (name, description, is_system)
     VALUES ('超级管理员', '系统超级管理员，拥有所有权限', true)
     ON CONFLICT (name) DO NOTHING`
  );
  await pool.query(
    `INSERT INTO roles (name, description, is_system)
     VALUES ('普通管理员', '拥有除用户管理外的完整操作权限', false)
     ON CONFLICT (name) DO NOTHING`
  );
  await pool.query(
    `INSERT INTO roles (name, description, is_system)
     VALUES ('运营人员', '仅可操作应用、应用集、精选应用的本地化', false)
     ON CONFLICT (name) DO NOTHING`
  );

  // 为普通/运营角色分配对应权限
  const roleResult = await pool.query('SELECT id, name FROM roles WHERE is_system = false');
  for (const role of roleResult.rows) {
    const existing = await pool.query('SELECT COUNT(*) FROM role_permissions WHERE role_id = $1', [role.id]);
    if (parseInt(existing.rows[0].count) > 0) continue;

    let permCodes;
    if (role.name === '普通管理员') {
      permCodes = ['dashboard:view', 'app:list', 'app:localize', 'app:manage', 'sync:trigger', 'sync:view', 'sync:configure', 'collection:view', 'collection:edit', 'apppicks:view', 'apppicks:edit', 'system:config',
                    'log:view', 'operation:list', 'operation:manage', 'comment:list', 'comment:manage', 'backup:manage'];
    } else { // 运营人员
      permCodes = ['dashboard:view', 'app:list', 'app:localize', 'sync:view', 'collection:view', 'collection:edit', 'apppicks:view', 'apppicks:edit'];
    }

    const permResult = await pool.query('SELECT id FROM permissions WHERE code = ANY($1)', [permCodes]);
    for (const p of permResult.rows) {
      await pool.query(
        'INSERT INTO role_permissions (role_id, permission_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
        [role.id, p.id]
      );
    }
  }

  // ---------- 超级管理员 ----------
  const existingAdmin = await pool.query("SELECT id FROM users WHERE username = 'admin'");
  if (existingAdmin.rows.length === 0) {
    // 生产环境禁止用默认弱密码建超管（对齐 JWT_SECRET 的启动检查）；开发环境仅告警
    if (config.SUPER_ADMIN_PASSWORD === 'admin123' && process.env.NODE_ENV === 'production') {
      throw new Error('生产环境禁止使用默认超管密码，请通过环境变量 SUPER_ADMIN_PASSWORD 指定强密码后重启');
    }
    const hash = await bcrypt.hash(config.SUPER_ADMIN_PASSWORD, 10);
    await pool.query(`
      INSERT INTO users (username, password_hash, display_name, is_super_admin, status)
      VALUES ('admin', $1, '超级管理员', true, 'active')
    `, [hash]);
    console.log('[Seed] 超级管理员已创建，请立即登录后台修改密码');
    if (config.SUPER_ADMIN_PASSWORD === 'admin123') {
      console.warn('[Seed] ⚠ 超级管理员正在使用默认弱密码，请尽快在后台修改！');
    }
  }

  // ---------- 初始操作定义 ----------
  const operations = [
    ['login', '登录系统'],
    ['logout', '退出系统'],
    ['app:localize', '编辑应用本地化'],
    ['app:reset', '重置应用本地化'],
    ['sync:trigger', '触发同步'],
    ['user:create', '创建用户'],
    ['user:update', '编辑用户'],
    ['user:delete', '删除用户'],
    ['role:create', '创建角色'],
    ['role:update', '编辑角色'],
    ['role:delete', '删除角色'],
    ['permission:assign', '分配权限'],
    ['system:config', '修改系统配置'],
  ];

  for (const [code, name] of operations) {
    await pool.query(
      `INSERT INTO user_operations (code, name, is_system)
       VALUES ($1, $2, true)
       ON CONFLICT (code) DO NOTHING`,
      [code, name]
    );
  }

  console.log('[DB] 种子数据初始化完成');
}

module.exports = { initDatabase, seedData };
