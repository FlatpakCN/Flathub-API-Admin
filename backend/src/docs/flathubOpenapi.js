/**
 * /api/v2/flathub 的 OpenAPI 3.1 描述
 *
 * 仅描述本项目已实现的官方兼容端点；字段结构参考 Flathub 官方规范：
 * https://flathub.org/api/v2/openapi.json
 *
 * 依赖 flatpak summary / verification 的字段本站未同步，返回值为官方允许的最小合法值。
 */
const errorResponse = {
  description: '错误信息',
  content: {
    'application/json': {
      schema: { $ref: '#/components/schemas/Error' },
    },
  },
};

const notFoundResponse = { description: '资源不存在' };

const pageParam = { $ref: '#/components/parameters/Page' };
const perPageParam = { $ref: '#/components/parameters/PerPage' };
const localeParam = { $ref: '#/components/parameters/Locale' };
const meiliResponse = { $ref: '#/components/responses/MeilisearchResponse' };

const appIdParam = {
  name: 'app_id',
  in: 'path',
  required: true,
  schema: { type: 'string' },
  example: 'org.gnome.Glade',
};

const collectionResponse = {
  description: 'Meilisearch 风格的应用列表',
  content: { 'application/json': { schema: meiliResponse } },
};

function collectionPath(summary) {
  return {
    get: {
      tags: ['collection'],
      summary,
      parameters: [pageParam, perPageParam, localeParam],
      responses: {
        200: collectionResponse,
        500: errorResponse,
      },
    },
  };
}

module.exports = {
  openapi: '3.1.0',
  info: {
    title: 'FlatpakCN Flathub 兼容 API',
    version: '0.1.0',
    description: [
      '本接口直接返回 Flathub 官方 API v2 的 JSON 结构（无 `{ code, message, data }` 包裹），',
      '供需要直接对接官方 v2 的客户端使用。',
      '',
      '说明：',
      '- 分页参数：`page` / `per_page` / `hits_per_page`',
      '- `locale`：`zh*` 返回中文，其余返回英文',
      '- `platforms`、`addon`、`collection/verified`、`collection/favorites`、`eol/*` 等依赖本站未同步的数据，返回空值或最小合法值',
      '- 官方原版文档：https://flathub.org/api/v2/docs',
    ].join('\n'),
  },
  servers: [{ url: '/api/v2/flathub' }],
  tags: [
    { name: 'app', description: '应用列表、详情与搜索' },
    { name: 'summary', description: '应用摘要与运行时信息' },
    { name: 'eol', description: '停止维护信息' },
    { name: 'collection', description: '分类与收藏集' },
    { name: 'app-picks', description: '每日 / 每周精选' },
  ],
  paths: {
    '/appstream': {
      get: {
        tags: ['app'],
        summary: '获取应用 ID 列表',
        parameters: [
          {
            name: 'filter',
            in: 'query',
            schema: {
              type: 'string',
              enum: ['apps', 'desktop', 'desktop-application', 'console-application', 'localization', 'generic', 'extension', 'addon', 'runtime'],
              default: 'apps',
            },
          },
          {
            name: 'sort',
            in: 'query',
            schema: { type: 'string', enum: ['alphabetical', 'created-at', 'last-updated-at'], default: 'alphabetical' },
          },
        ],
        responses: {
          200: {
            description: '应用 ID 列表',
            content: { 'application/json': { schema: { type: 'array', items: { type: 'string' } } } },
          },
          500: errorResponse,
        },
      },
    },
    '/appstream/{app_id}': {
      get: {
        tags: ['app'],
        summary: '获取应用详情',
        parameters: [appIdParam, localeParam],
        responses: {
          200: {
            description: '应用详情',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/Appstream' } } },
          },
          404: notFoundResponse,
          500: errorResponse,
        },
      },
    },
    '/search': {
      post: {
        tags: ['app'],
        summary: '搜索应用',
        parameters: [localeParam],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/SearchQuery' } } },
        },
        responses: {
          200: collectionResponse,
          400: errorResponse,
          500: errorResponse,
        },
      },
    },
    '/summary/{app_id}': {
      get: {
        tags: ['summary'],
        summary: '获取应用摘要',
        parameters: [
          appIdParam,
          { name: 'branch', in: 'query', schema: { type: 'string', default: 'stable' } },
        ],
        responses: {
          200: {
            description: '应用摘要',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/Summary' } } },
          },
          404: notFoundResponse,
          500: errorResponse,
        },
      },
    },
    '/runtimes': {
      get: {
        tags: ['summary'],
        summary: '获取运行时使用统计',
        responses: {
          200: {
            description: '运行时名称到应用数量的映射',
            content: {
              'application/json': {
                schema: { type: 'object', additionalProperties: { type: 'integer' } },
              },
            },
          },
          500: errorResponse,
        },
      },
    },
    '/platforms': {
      get: {
        tags: ['summary'],
        summary: '获取平台信息（本站未同步，返回空对象）',
        responses: {
          200: {
            description: '平台映射',
            content: { 'application/json': { schema: { type: 'object', additionalProperties: true } } },
          },
        },
      },
    },
    '/addon/{app_id}': {
      get: {
        tags: ['summary'],
        summary: '获取应用附加组件（本站未同步，返回空数组）',
        parameters: [appIdParam],
        responses: {
          200: {
            description: '附加组件 ID 列表',
            content: { 'application/json': { schema: { type: 'array', items: { type: 'string' } } } },
          },
        },
      },
    },
    '/is-fullscreen-app/{app_id}': {
      get: {
        tags: ['app'],
        summary: '是否为全屏应用',
        parameters: [appIdParam],
        responses: {
          200: {
            description: '是否全屏',
            content: { 'application/json': { schema: { type: 'boolean' } } },
          },
          500: errorResponse,
        },
      },
    },
    '/eol/rebase': {
      get: {
        tags: ['eol'],
        summary: '获取全部应用的 EOL 迁移信息（本站未同步，返回空对象）',
        responses: {
          200: {
            description: '应用 ID 到迁移目标列表的映射',
            content: {
              'application/json': {
                schema: { type: 'object', additionalProperties: { type: 'array', items: { type: 'string' } } },
              },
            },
          },
        },
      },
    },
    '/eol/rebase/{app_id}': {
      get: {
        tags: ['eol'],
        summary: '获取指定应用的 EOL 迁移信息',
        parameters: [
          appIdParam,
          { name: 'branch', in: 'query', schema: { type: 'string', default: 'stable' } },
        ],
        responses: {
          200: {
            description: '迁移目标，暂无数据时为 null',
            content: {
              'application/json': { schema: { anyOf: [{ type: 'string' }, { type: 'null' }] } },
            },
          },
          404: notFoundResponse,
          500: errorResponse,
        },
      },
    },
    '/eol/message': {
      get: {
        tags: ['eol'],
        summary: '获取全部应用的 EOL 提示（本站未同步，返回空对象）',
        responses: {
          200: {
            description: '应用 ID 到提示文案的映射',
            content: {
              'application/json': {
                schema: { type: 'object', additionalProperties: { type: 'string' } },
              },
            },
          },
        },
      },
    },
    '/eol/message/{app_id}': {
      get: {
        tags: ['eol'],
        summary: '获取指定应用的 EOL 提示',
        parameters: [
          appIdParam,
          { name: 'branch', in: 'query', schema: { type: 'string', default: 'stable' } },
        ],
        responses: {
          200: {
            description: '提示文案，暂无数据时为 null',
            content: {
              'application/json': { schema: { anyOf: [{ type: 'string' }, { type: 'null' }] } },
            },
          },
          404: notFoundResponse,
          500: errorResponse,
        },
      },
    },
    '/collection/category': {
      get: {
        tags: ['collection'],
        summary: '获取分类列表',
        responses: {
          200: {
            description: '分类名称列表',
            content: { 'application/json': { schema: { type: 'array', items: { type: 'string' } } } },
          },
          500: errorResponse,
        },
      },
    },
    '/collection/category/{category}': {
      get: {
        tags: ['collection'],
        summary: '获取分类下的应用',
        parameters: [
          { name: 'category', in: 'path', required: true, schema: { type: 'string' }, example: 'Game' },
          { name: 'subcategory', in: 'query', schema: { type: 'array', items: { type: 'string' } } },
          { name: 'sort_by', in: 'query', schema: { type: 'string', enum: ['alphabetical', 'last-updated-at', 'created-at'], default: 'alphabetical' } },
          { name: 'exclude_subcategories', in: 'query', schema: { type: 'boolean', default: false } },
          pageParam,
          perPageParam,
          localeParam,
        ],
        responses: {
          200: collectionResponse,
          400: errorResponse,
          500: errorResponse,
        },
      },
    },
    '/collection/category/{category}/subcategories': {
      get: {
        tags: ['collection'],
        summary: '获取分类下指定子分类的应用',
        parameters: [
          { name: 'category', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'subcategory', in: 'query', schema: { type: 'array', items: { type: 'string' } } },
          pageParam,
          perPageParam,
          localeParam,
        ],
        responses: {
          200: collectionResponse,
          400: errorResponse,
          500: errorResponse,
        },
      },
    },
    '/collection/popular': collectionPath('热门应用'),
    '/collection/trending': collectionPath('趋势应用'),
    '/collection/recently-added': collectionPath('最近添加'),
    '/collection/recently-updated': collectionPath('最近更新'),
    '/collection/mobile': collectionPath('移动端应用'),
    '/collection/verified': collectionPath('已验证应用（本站未同步，返回空结果）'),
    '/collection/favorites': collectionPath('收藏应用（本站未同步，返回空结果）'),
    '/collection/developer': {
      get: {
        tags: ['collection'],
        summary: '获取开发者列表',
        parameters: [pageParam, perPageParam],
        responses: {
          200: {
            description: '开发者分页列表',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/DevelopersResponse' } } },
          },
          500: errorResponse,
        },
      },
    },
    '/collection/developer/{developer}': {
      get: {
        tags: ['collection'],
        summary: '获取指定开发者的应用',
        parameters: [
          { name: 'developer', in: 'path', required: true, schema: { type: 'string' } },
          pageParam,
          perPageParam,
          localeParam,
        ],
        responses: {
          200: collectionResponse,
          400: errorResponse,
          500: errorResponse,
        },
      },
    },
    '/collection/keywords': {
      get: {
        tags: ['collection'],
        summary: '获取关键词列表',
        parameters: [pageParam, perPageParam],
        responses: {
          200: {
            description: '关键词分页列表',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/KeywordsResponse' } } },
          },
          500: errorResponse,
        },
      },
    },
    '/collection/keyword': {
      get: {
        tags: ['collection'],
        summary: '获取包含指定关键词的应用',
        parameters: [
          { name: 'keyword', in: 'query', required: true, schema: { type: 'string' } },
          pageParam,
          perPageParam,
          localeParam,
        ],
        responses: {
          200: collectionResponse,
          400: errorResponse,
          500: errorResponse,
        },
      },
    },
    '/app-picks/app-of-the-day': {
      get: {
        tags: ['app-picks'],
        summary: '获取当前每日精选',
        responses: {
          200: {
            description: '每日精选',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/AppOfTheDay' } } },
          },
          404: notFoundResponse,
          500: errorResponse,
        },
      },
    },
    '/app-picks/app-of-the-day/{date}': {
      get: {
        tags: ['app-picks'],
        summary: '获取指定日期的每日精选',
        parameters: [{ name: 'date', in: 'path', required: true, schema: { type: 'string', format: 'date' } }],
        responses: {
          200: {
            description: '每日精选',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/AppOfTheDay' } } },
          },
          404: notFoundResponse,
          500: errorResponse,
        },
      },
    },
    '/app-picks/apps-of-the-week': {
      get: {
        tags: ['app-picks'],
        summary: '获取当前每周精选',
        responses: {
          200: {
            description: '每周精选',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/AppsOfTheWeek' } } },
          },
          404: notFoundResponse,
          500: errorResponse,
        },
      },
    },
    '/app-picks/apps-of-the-week/{date}': {
      get: {
        tags: ['app-picks'],
        summary: '获取指定日期的每周精选',
        parameters: [{ name: 'date', in: 'path', required: true, schema: { type: 'string', format: 'date' } }],
        responses: {
          200: {
            description: '每周精选',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/AppsOfTheWeek' } } },
          },
          404: notFoundResponse,
          500: errorResponse,
        },
      },
    },
  },
  components: {
    parameters: {
      Page: { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
      PerPage: { name: 'per_page', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 21 } },
      Locale: { name: 'locale', in: 'query', schema: { type: 'string', default: 'en' } },
    },
    responses: {
      MeilisearchResponse: {
        description: 'Meilisearch 风格的分页结果',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/MeilisearchResponse' } } },
      },
    },
    schemas: {
      Error: {
        type: 'object',
        properties: { detail: {} },
      },
      SearchQuery: {
        type: 'object',
        required: ['query'],
        properties: {
          query: { type: 'string' },
          filters: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                filterType: {
                  type: 'string',
                  enum: ['category', 'keyword', 'developer', 'license', 'type', 'mobile', 'free', 'eol'],
                },
                value: { type: 'string' },
              },
            },
          },
          hits_per_page: { type: 'integer', minimum: 1, maximum: 100, default: 21 },
          page: { type: 'integer', minimum: 1, default: 1 },
        },
      },
      AppsIndex: {
        type: 'object',
        additionalProperties: true,
        properties: {
          name: { type: 'string' },
          summary: { type: 'string' },
          description: { type: 'string' },
          id: { type: 'string' },
          app_id: { type: 'string' },
          type: { type: 'string' },
          project_license: { type: 'string' },
          is_free_license: { type: 'boolean' },
          icon: { type: ['string', 'null'] },
          main_categories: { type: ['string', 'array'], items: { type: 'string' } },
          developer_name: { type: 'string' },
          isMobileFriendly: { type: 'boolean' },
          updated_at: { type: 'integer' },
          runtime: { type: ['string', 'null'] },
          arches: { type: ['array', 'null'], items: { type: 'string' } },
          verification_verified: { type: 'boolean' },
        },
      },
      MeilisearchResponse: {
        type: 'object',
        required: ['hits', 'query', 'processingTimeMs', 'hitsPerPage', 'page', 'totalPages', 'totalHits'],
        properties: {
          hits: { type: 'array', items: { $ref: '#/components/schemas/AppsIndex' } },
          query: { type: 'string' },
          processingTimeMs: { type: 'integer' },
          hitsPerPage: { type: 'integer' },
          page: { type: 'integer' },
          totalPages: { type: 'integer' },
          totalHits: { type: 'integer' },
          facetDistribution: { type: ['object', 'null'], additionalProperties: true },
          facetStats: { type: ['object', 'null'], additionalProperties: true },
        },
      },
      Appstream: {
        type: 'object',
        additionalProperties: true,
        required: ['type', 'id', 'name', 'summary', 'description'],
        properties: {
          type: { type: 'string' },
          id: { type: 'string' },
          name: { type: 'string' },
          summary: { type: 'string' },
          description: { type: 'string' },
          developer_name: { type: ['string', 'null'] },
          project_license: { type: ['string', 'null'] },
          icon: { type: ['string', 'null'] },
          categories: { type: 'array', items: { type: 'string' } },
          keywords: { type: 'array', items: { type: 'string' } },
          screenshots: { type: 'array', items: { type: 'object', additionalProperties: true } },
          releases: { type: 'array', items: { type: 'object', additionalProperties: true } },
          urls: { type: 'object', additionalProperties: true },
          is_free_license: { type: 'boolean' },
          isMobileFriendly: { type: 'boolean' },
          bundle: {
            type: 'object',
            properties: {
              value: { type: 'string' },
              type: { type: 'string' },
              runtime: { type: ['string', 'null'] },
              sdk: { type: ['string', 'null'] },
            },
          },
        },
      },
      Summary: {
        type: 'object',
        required: ['arches'],
        properties: {
          arches: { type: 'array', items: { type: 'string' } },
          branch: { type: ['string', 'null'] },
          timestamp: { type: ['integer', 'null'] },
          download_size: { type: ['integer', 'null'] },
          installed_size: { type: ['integer', 'null'] },
          metadata: { type: ['object', 'null'], additionalProperties: true },
        },
      },
      DevelopersResponse: {
        type: 'object',
        required: ['developers', 'total', 'page', 'per_page'],
        properties: {
          developers: { type: 'array', items: { type: 'string' } },
          total: { type: 'integer' },
          page: { type: 'integer' },
          per_page: { type: 'integer' },
        },
      },
      KeywordsResponse: {
        type: 'object',
        required: ['keywords', 'total', 'page', 'per_page'],
        properties: {
          keywords: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                keyword: { type: 'string' },
                count: { type: 'integer' },
              },
            },
          },
          total: { type: 'integer' },
          page: { type: 'integer' },
          per_page: { type: 'integer' },
        },
      },
      AppOfTheDay: {
        type: 'object',
        required: ['app_id', 'day'],
        properties: {
          app_id: { type: 'string' },
          day: { type: 'string', format: 'date' },
        },
      },
      AppsOfTheWeek: {
        type: 'object',
        required: ['apps'],
        properties: {
          apps: {
            type: 'array',
            items: {
              type: 'object',
              required: ['app_id', 'position', 'isFullscreen'],
              properties: {
                app_id: { type: 'string' },
                position: { type: 'integer' },
                isFullscreen: { type: 'boolean' },
              },
            },
          },
        },
      },
    },
  },
};
