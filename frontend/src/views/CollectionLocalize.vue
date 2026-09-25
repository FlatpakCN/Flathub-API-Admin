<template>
  <div class="collection-localize">
    <n-page-header title="收藏集 App 列表管理" subtitle="原数据（来自同步缓存）可隐藏/展示，本地化添加自定义 app" />

    <n-card class="mt-card">
      <n-tabs v-model:value="activeTab" type="line" @update:value="onTabChange">
        <n-tab-pane
          v-for="opt in collectionOptions"
          :key="opt.value"
          :name="opt.value"
          :tab="opt.label"
        >
          <n-spin v-if="tabData[opt.value]._loading" />
          <template v-else-if="loadedTabs.has(opt.value)">
            <!-- 状态标签 -->
            <n-flex align="center" class="mb-2">
              <n-tag v-if="tabData[opt.value].synced_at" type="info" size="small" :bordered="false">
                同步于 {{ new Date(tabData[opt.value].synced_at).toLocaleString() }}
              </n-tag>
              <n-tag v-else size="small" :bordered="false">尚未同步</n-tag>
              <n-tag v-if="tabData[opt.value]._customized" type="warning" size="small" :bordered="false">
                已自定义
              </n-tag>
              <span class="muted small">({{ totalAppCount(tabData[opt.value]) }} 个 app)</span>
            </n-flex>

            <!-- 原数据表格（仅当有缓存数据时显示） -->
            <div v-if="tabData[opt.value].cache_apps?.length > 0" class="section">
              <h4 class="section-title">
                原数据
                <span class="section-sub">
                  — 来自同步缓存（{{ tabData[opt.value]._cacheApps?.filter((a) => a._visible).length || 0 }}/{{ tabData[opt.value]._cacheApps?.length || 0 }}）
                </span>
              </h4>
              <n-input
                v-model:value="tabData[opt.value]._cacheFilter"
                placeholder="搜索原数据 (App ID / 名称 / 简介)..."
                clearable
                class="section-search"
              />
              <n-data-table
                :data="filterApps(tabData[opt.value]._cacheApps, tabData[opt.value]._cacheFilter)"
                :columns="cacheColumns"
                row-key="app_id"
                size="small"
                :pagination="cacheTablePagination"
                :max-height="400"
                :scroll-x="700"
                @update:page="(p) => onCachePageChange(opt.value, p)"
              >
                <template #empty> 暂无同步数据 </template>
              </n-data-table>
            </div>

            <!-- 本地化表格 -->
            <div>
              <h4 class="section-title">
                本地化
                <span class="section-sub">
                  — 自定义添加（{{ tabData[opt.value]._customApps?.length || 0 }} 个）
                </span>
              </h4>

              <n-flex align="center" class="mb-2" wrap>
                <n-select
                  v-model:value="tabData[opt.value]._searchKeyword"
                  remote
                  clearable
                  filterable
                  :filter-option="false"
                  :loading="tabData[opt.value]._searching"
                  :options="
                    tabData[opt.value]._searchResults?.map((r) => ({
                      value: r.app_id,
                      label: `${r.app_id} — ${r.name_zh || r.name_en}`,
                    })) || []
                  "
                  placeholder="搜索应用并直接选择添加..."
                  class="section-search"
                  @search="(val) => handleSearch(opt.value, val)"
                  @update:value="(val) => handleAddCustomApp(opt.value, val)"
                />
                <n-button v-if="tabData[opt.value]._customized" size="small" @click="loadFromCache(opt.value)">
                  重置为缓存
                </n-button>
              </n-flex>

              <n-input
                v-model:value="tabData[opt.value]._customFilter"
                placeholder="搜索本地化 (App ID / 名称 / 简介)..."
                clearable
                class="section-search"
              />
              <n-data-table
                :data="filterApps(tabData[opt.value]._customApps, tabData[opt.value]._customFilter)"
                :columns="customColumns"
                row-key="app_id"
                size="small"
                :pagination="customTablePagination"
                :max-height="400"
                :scroll-x="750"
                @update:page="(p) => onCustomPageChange(opt.value, p)"
              >
                <template #empty> 暂无自定义 app，在上方搜索添加 </template>
              </n-data-table>
            </div>

            <n-button
              type="primary"
              class="mt-2"
              :loading="saving"
              @click="() => handleSave(opt.value)"
            >
              保存{{ opt.label }}
            </n-button>
          </template>
        </n-tab-pane>
      </n-tabs>
    </n-card>
  </div>
</template>

<script setup>
import { ref, reactive, computed, h, onMounted } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import {
  NPageHeader,
  NCard,
  NTabs,
  NTabPane,
  NSpin,
  NFlex,
  NTag,
  NInput,
  NDataTable,
  NSelect,
  NButton,
  NIcon,
  NPopconfirm,
  NSwitch,
  useMessage,
} from 'naive-ui';
import { ArrowUpOutlined, ArrowDownOutlined, DeleteOutlined } from '@ant-design/icons-vue';
import admin from '../api/admin';

const message = useMessage();

const router = useRouter();
const route = useRoute();

// Tab 和分页参数
const activeTab = ref('popular');
const loadedTabs = reactive(new Set());
const saving = ref(false);

const cachePage = ref(Number(route.query.cachePage) || 1);
const customPage = ref(Number(route.query.customPage) || 1);
const cacheTablePagination = computed(() => ({
  page: cachePage.value,
  pageSize: 20,
}));
const customTablePagination = computed(() => ({
  page: customPage.value,
  pageSize: 20,
}));

const collectionOptions = [
  { value: 'popular', label: '热门应用 (Popular)' },
  { value: 'trending', label: '趋势应用 (Trending)' },
  { value: 'recently-added', label: '最新应用 (Recently Added)' },
  { value: 'recently-updated', label: '最近更新 (Recently Updated)' },
  { value: 'mobile', label: '手机应用 (Mobile)' },
  { value: 'domestic', label: '国产应用' },
  { value: 'recommended', label: '推荐应用' },
];

function initCollectionData() {
  return {
    apps: [],
    cache_apps: [],
    _cacheApps: [],
    _customApps: [],
    _searchKeyword: '',
    _searchResults: [],
    _searching: false,
    _customized: false,
    synced_at: null,
    _loading: false,
    _cacheFilter: '',
    _customFilter: '',
  };
}

const tabData = reactive({
  popular: initCollectionData(),
  trending: initCollectionData(),
  'recently-added': initCollectionData(),
  'recently-updated': initCollectionData(),
  mobile: initCollectionData(),
  domestic: initCollectionData(),
  recommended: initCollectionData(),
});

const cacheColumns = [
  {
    title: '#',
    key: 'index',
    width: 50,
    render(_row, rowIndex) {
      return rowIndex + 1;
    },
  },
  { title: 'App ID', key: 'app_id', width: 180, ellipsis: { tooltip: true } },
  {
    title: '名称',
    key: 'name',
    ellipsis: { tooltip: true },
    render(row) {
      return row.name_zh || row.name_en;
    },
  },
  {
    title: '简介',
    key: 'summary',
    ellipsis: { tooltip: true },
    render(row) {
      return row.summary_zh || row.summary_en;
    },
  },
  {
    title: '显示',
    key: 'visible',
    width: 70,
    render(row, rowIndex) {
      return h(NSwitch, {
        value: row._visible,
        size: 'small',
        'onUpdate:value': (val) => toggleCacheApp(activeTab.value, rowIndex, val),
      });
    },
  },
  {
    title: '排序',
    key: 'actions',
    width: 110,
    render(_row, rowIndex) {
      const list = tabData[activeTab.value]._cacheApps;
      return h('div', { class: 'action-cell' }, [
        h(
          NButton,
          {
            size: 'tiny',
            disabled: rowIndex === 0,
            onClick: () => moveCacheApp(activeTab.value, rowIndex, -1),
          },
          {
            icon: () => h(NIcon, null, { default: () => h(ArrowUpOutlined) }),
          }
        ),
        h(
          NButton,
          {
            size: 'tiny',
            disabled: rowIndex === list.length - 1,
            onClick: () => moveCacheApp(activeTab.value, rowIndex, 1),
          },
          {
            icon: () => h(NIcon, null, { default: () => h(ArrowDownOutlined) }),
          }
        ),
      ]);
    },
  },
];

const customColumns = [
  {
    title: '#',
    key: 'index',
    width: 50,
    render(_row, rowIndex) {
      return rowIndex + 1;
    },
  },
  { title: 'App ID', key: 'app_id', width: 180, ellipsis: { tooltip: true } },
  {
    title: '名称',
    key: 'name',
    ellipsis: { tooltip: true },
    render(row) {
      return row.name_zh || row.name_en;
    },
  },
  {
    title: '简介',
    key: 'summary',
    ellipsis: { tooltip: true },
    render(row) {
      return row.summary_zh || row.summary_en;
    },
  },
  {
    title: '排序',
    key: 'actions',
    width: 160,
    render(_row, rowIndex) {
      const list = tabData[activeTab.value]._customApps;
      return h('div', { class: 'action-cell' }, [
        h(
          NButton,
          {
            size: 'tiny',
            disabled: rowIndex === 0,
            onClick: () => moveCustomApp(activeTab.value, rowIndex, -1),
          },
          {
            icon: () => h(NIcon, null, { default: () => h(ArrowUpOutlined) }),
          }
        ),
        h(
          NButton,
          {
            size: 'tiny',
            disabled: rowIndex === list.length - 1,
            onClick: () => moveCustomApp(activeTab.value, rowIndex, 1),
          },
          {
            icon: () => h(NIcon, null, { default: () => h(ArrowDownOutlined) }),
          }
        ),
        h(
          NPopconfirm,
          { onPositiveClick: () => removeCustomApp(activeTab.value, rowIndex) },
          {
            trigger: () =>
              h(NButton, { size: 'tiny', type: 'error', secondary: true }, {
                icon: () => h(NIcon, null, { default: () => h(DeleteOutlined) }),
              }),
            default: () => '确定移除此应用？',
          }
        ),
      ]);
    },
  },
];

function totalAppCount(item) {
  const visibleCache = item._cacheApps?.filter((a) => a._visible).length || 0;
  const custom = item._customApps?.length || 0;
  return visibleCache + custom;
}

function filterApps(apps, keyword) {
  if (!keyword) return apps;
  const kw = keyword.toLowerCase();
  return apps.filter(
    (a) =>
      (a.app_id && a.app_id.toLowerCase().includes(kw)) ||
      (a.name_zh && a.name_zh.toLowerCase().includes(kw)) ||
      (a.name_en && a.name_en.toLowerCase().includes(kw)) ||
      (a.summary_zh && a.summary_zh.toLowerCase().includes(kw)) ||
      (a.summary_en && a.summary_en.toLowerCase().includes(kw))
  );
}

async function loadTab(type) {
  const item = tabData[type];
  if (loadedTabs.has(type) || item._loading) return;
  item._loading = true;
  try {
    const res = await admin.getCollectionLocalized();
    if (res?.data) {
      const data = res.data.find((d) => d.collection_type === type);
      if (data) {
        const cacheAppIds = new Set((data.cache_apps || []).map((a) => a.app_id));
        item.apps = data.apps || [];
        item.cache_apps = data.cache_apps || [];
        item._cacheApps = (data.cache_apps || []).map((a) => ({
          ...a,
          _visible: !data.app_ids || data.app_ids.includes(a.app_id),
        }));
        item._customApps = data.app_ids
          ? (data.apps || []).filter((a) => !cacheAppIds.has(a.app_id))
          : [];
        item.synced_at = data.synced_at;
        item._customized = !!(data.app_ids && Array.isArray(data.app_ids) && data.app_ids.length > 0);
      }
      loadedTabs.add(type);
    }
  } catch (err) {
    message.error('加载数据失败: ' + err.message);
  } finally {
    item._loading = false;
  }
}

function onTabChange(key) {
  activeTab.value = key;
  cachePage.value = 1;
  customPage.value = 1;
  syncParamsToUrl();
  loadTab(key);
}

// 重置为缓存默认列表
function loadFromCache(type) {
  const item = tabData[type];
  item._cacheApps = (item.cache_apps || []).map((a) => ({ ...a, _visible: true }));
  item._customApps = [];
  item._customized = false;
  message.info('已重置为缓存默认列表，保存后生效');
}

// 原数据：显示/隐藏切换
function toggleCacheApp(type, index, visible) {
  tabData[type]._cacheApps[index]._visible = visible;
  tabData[type]._customized = true;
}

// 原数据：移动排序
function moveCacheApp(type, index, delta) {
  const item = tabData[type]._cacheApps;
  const newIndex = index + delta;
  if (newIndex < 0 || newIndex >= item.length) return;
  const temp = item[index];
  item[index] = item[newIndex];
  item[newIndex] = temp;
  tabData[type]._customized = true;
}

// 防抖搜索
const searchTimers = {};
async function handleSearch(type, keyword) {
  const item = tabData[type];
  if (!keyword || keyword.length < 1) {
    item._searchResults = [];
    return;
  }
  item._searching = true;
  if (searchTimers[type]) clearTimeout(searchTimers[type]);
  searchTimers[type] = setTimeout(async () => {
    try {
      const res = await admin.listApps({ keyword, pageSize: 20 });
      const list = res?.data?.list || [];
      const existingIds = new Set([
        ...(item._cacheApps || []).map((a) => a.app_id),
        ...(item._customApps || []).map((a) => a.app_id),
      ]);
      item._searchResults = list.filter((a) => !existingIds.has(a.app_id));
    } catch (err) {
      console.log('搜索失败:', err.message);
    } finally {
      item._searching = false;
    }
  }, 300);
}

// 本地化：添加自定义 app
function handleAddCustomApp(type, appId) {
  const item = tabData[type];
  if (!appId) return;
  if (item._customApps.some((a) => a.app_id === appId)) {
    message.warning('该应用已在本地化列表中');
    return;
  }
  const found = item._searchResults?.find((r) => r.app_id === appId);
  item._customApps.push({
    app_id: appId,
    name_en: found?.name_en || '',
    name_zh: found?.name_zh || '',
    summary_en: found?.summary_en || '',
    summary_zh: found?.summary_zh || '',
  });
  item._searchKeyword = '';
  item._searchResults = [];
  item._customized = true;
}

// 本地化：移除
function removeCustomApp(type, index) {
  tabData[type]._customApps.splice(index, 1);
  tabData[type]._customized = true;
}

// 本地化：移动排序
function moveCustomApp(type, index, delta) {
  const item = tabData[type]._customApps;
  const newIndex = index + delta;
  if (newIndex < 0 || newIndex >= item.length) return;
  const temp = item[index];
  item[index] = item[newIndex];
  item[newIndex] = temp;
  tabData[type]._customized = true;
}

async function handleSave(type) {
  saving.value = true;
  try {
    const item = tabData[type];
    const allAppIds = [
      ...item._cacheApps.filter((a) => a._visible).map((a) => a.app_id),
      ...item._customApps.map((a) => a.app_id),
    ];

    // 判断是否与缓存默认一致
    const cacheIdSet = new Set((item.cache_apps || []).map((a) => a.app_id));
    const cacheIds = (item.cache_apps || []).map((a) => a.app_id);
    const isDefault =
      item._customApps.length === 0 &&
      allAppIds.length === cacheIds.length &&
      allAppIds.every((id) => cacheIdSet.has(id));

    const saveItem = {
      collection_type: type,
      name_zh: null,
      description_zh: null,
      app_ids: isDefault ? null : allAppIds,
    };

    await admin.updateCollectionLocalized([saveItem]);
    message.success(`「${collectionOptions.find((o) => o.value === type)?.label || type}」保存成功`);

    // 重新加载当前 tab
    loadedTabs.delete(type);
    await loadTab(type);
  } catch (err) {
    message.error('保存失败: ' + err.message);
  } finally {
    saving.value = false;
  }
}

// URL 参数同步
function syncParamsToUrl() {
  const query = {};
  if (activeTab.value !== 'popular') query.tab = activeTab.value;
  if (cachePage.value > 1) query.cachePage = cachePage.value;
  if (customPage.value > 1) query.customPage = customPage.value;
  router.replace({ query });
}

function readParamsFromUrl() {
  const q = route.query;
  if (q.tab) activeTab.value = q.tab;
  if (q.cachePage) cachePage.value = Number(q.cachePage);
  if (q.customPage) customPage.value = Number(q.customPage);
}

function onCachePageChange(type, page) {
  cachePage.value = page;
  syncParamsToUrl();
}

function onCustomPageChange(type, page) {
  customPage.value = page;
  syncParamsToUrl();
}

onMounted(() => {
  readParamsFromUrl();
  loadTab(activeTab.value);
});
</script>

<style scoped>
.collection-localize {
  padding: 24px;
}
.mt-card {
  margin-top: 16px;
}
.mb-2 {
  margin-bottom: 8px;
}
.mt-2 {
  margin-top: 16px;
}
.muted {
  color: var(--text-3);
}
.small {
  font-size: 13px;
}
.section {
  margin-bottom: 16px;
}
.section-title {
  margin-bottom: 8px;
}
.section-sub {
  font-weight: normal;
  font-size: 13px;
  color: var(--text-3);
}
.section-search {
  margin-bottom: 8px;
  width: 400px;
  max-width: 100%;
}
.action-cell {
  display: flex;
  align-items: center;
  gap: 4px;
}
</style>
