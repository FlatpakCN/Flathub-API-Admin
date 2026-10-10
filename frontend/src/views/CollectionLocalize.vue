<template>
  <div class="collection-localize">
    <a-page-header title="收藏集 App 列表管理" sub-title="原数据（来自同步缓存）可隐藏/展示，本地化添加自定义 app" />

    <a-card :bordered="false">
      <a-tabs v-model:activeKey="activeTab" @change="onTabChange">
        <a-tab-pane
          v-for="opt in collectionOptions"
          :key="opt.value"
          :tab="opt.label"
        >
          <a-spin v-if="tabData[opt.value]._loading" />
          <template v-else-if="loadedTabs.has(opt.value)">
            <!-- 状态标签 -->
            <a-space style="margin-bottom: 12px">
              <a-tag v-if="tabData[opt.value].synced_at" color="blue">
                同步于 {{ new Date(tabData[opt.value].synced_at).toLocaleString() }}
              </a-tag>
              <a-tag v-else color="default">尚未同步</a-tag>
              <a-tag v-if="tabData[opt.value]._customized" color="orange">已自定义</a-tag>
              <span style="color: #999; font-size: 13px">
                ({{ totalAppCount(tabData[opt.value]) }} 个 app)
              </span>
            </a-space>

            <!-- 原数据表格（仅当有缓存数据时显示） -->
            <div v-if="tabData[opt.value].cache_apps?.length > 0" style="margin-bottom: 16px">
              <h4 style="margin-bottom: 8px">
                原数据
                <span style="font-weight: normal; font-size: 13px; color: #999">
                  — 来自同步缓存（{{ tabData[opt.value]._cacheApps?.filter(a => a._visible).length || 0 }}/{{ tabData[opt.value]._cacheApps?.length || 0 }}）
                </span>
              </h4>
              <a-input
                v-model:value="tabData[opt.value]._cacheFilter"
                placeholder="搜索原数据 (App ID / 名称 / 简介)..."
                allow-clear
                style="margin-bottom: 8px; width: 400px"
              />
              <a-table
                :dataSource="filterApps(tabData[opt.value]._cacheApps, tabData[opt.value]._cacheFilter)"
                :columns="cacheColumns"
                rowKey="app_id"
                size="small"
                :pagination="cacheTablePagination"
                :scroll="{ y: 400 }"
                :locale="{ emptyText: '暂无同步数据' }"
                @change="(pag) => onCachePageChange(opt.value, pag)"
              >
                <template #bodyCell="{ column, record, index }">
                  <template v-if="column.key === 'index'">{{ index + 1 }}</template>
                  <template v-if="column.key === 'name'">{{ record.name_zh || record.name_en }}</template>
                  <template v-if="column.key === 'summary'">{{ record.summary_zh || record.summary_en }}</template>
                  <template v-if="column.key === 'visible'">
                    <a-switch
                      :checked="record._visible"
                      size="small"
                      @change="(val) => toggleCacheApp(opt.value, record, val)"
                    />
                  </template>
                  <template v-if="column.key === 'actions'">
                    <a-space>
                      <a-button size="small" :disabled="realIndexOf(tabData[opt.value]._cacheApps, record) === 0" @click="moveCacheApp(opt.value, record, -1)">
                        <arrow-up-outlined />
                      </a-button>
                      <a-button size="small" :disabled="realIndexOf(tabData[opt.value]._cacheApps, record) === tabData[opt.value]._cacheApps.length - 1" @click="moveCacheApp(opt.value, record, 1)">
                        <arrow-down-outlined />
                      </a-button>
                    </a-space>
                  </template>
                </template>
              </a-table>
            </div>

            <!-- 本地化表格 -->
            <div>
              <h4 style="margin-bottom: 8px">
                本地化
                <span style="font-weight: normal; font-size: 13px; color: #999">
                  — 自定义添加（{{ tabData[opt.value]._customApps?.length || 0 }} 个）
                </span>
              </h4>

              <a-space style="margin-bottom: 12px">
                <a-select
                  v-model:value="tabData[opt.value]._searchKeyword"
                  show-search
                  :filter-option="false"
                  :loading="tabData[opt.value]._searching"
                  :not-found-content="undefined"
                  :options="tabData[opt.value]._searchResults?.map(r => ({ value: r.app_id, label: `${r.app_id} — ${r.name_zh || r.name_en}` })) || []"
                  placeholder="搜索应用并直接选择添加..."
                  style="width: 400px"
                  @search="(val) => handleSearch(opt.value, val)"
                  @change="(val) => handleAddCustomApp(opt.value, val)"
                />
                <a-button
                  v-if="tabData[opt.value]._customized"
                  size="small"
                  @click="loadFromCache(opt.value)"
                >
                  重置为缓存
                </a-button>
              </a-space>

              <a-input
                v-model:value="tabData[opt.value]._customFilter"
                placeholder="搜索本地化 (App ID / 名称 / 简介)..."
                allow-clear
                style="margin-bottom: 8px; width: 400px"
              />
              <a-table
                :dataSource="filterApps(tabData[opt.value]._customApps, tabData[opt.value]._customFilter)"
                :columns="customColumns"
                rowKey="app_id"
                size="small"
                :pagination="customTablePagination"
                :scroll="{ y: 400 }"
                :locale="{ emptyText: '暂无自定义 app，在上方搜索添加' }"
                @change="(pag) => onCustomPageChange(opt.value, pag)"
              >
                <template #bodyCell="{ column, record, index }">
                  <template v-if="column.key === 'index'">{{ index + 1 }}</template>
                  <template v-if="column.key === 'name'">{{ record.name_zh || record.name_en }}</template>
                  <template v-if="column.key === 'summary'">{{ record.summary_zh || record.summary_en }}</template>
                  <template v-if="column.key === 'actions'">
                    <a-space>
                      <a-button size="small" :disabled="realIndexOf(tabData[opt.value]._customApps, record) === 0" @click="moveCustomApp(opt.value, record, -1)">
                        <arrow-up-outlined />
                      </a-button>
                      <a-button size="small" :disabled="realIndexOf(tabData[opt.value]._customApps, record) === tabData[opt.value]._customApps.length - 1" @click="moveCustomApp(opt.value, record, 1)">
                        <arrow-down-outlined />
                      </a-button>
                      <a-popconfirm title="确定移除此应用？" @confirm="removeCustomApp(opt.value, record)">
                        <a-button size="small" danger>
                          <delete-outlined />
                        </a-button>
                      </a-popconfirm>
                    </a-space>
                  </template>
                </template>
              </a-table>
            </div>

            <a-button
              type="primary"
              @click="() => handleSave(opt.value)"
              :loading="saving"
              style="margin-top: 16px"
            >
              保存{{ opt.label }}
            </a-button>
          </template>
        </a-tab-pane>
      </a-tabs>
    </a-card>
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import { message } from 'ant-design-vue';
import { ArrowUpOutlined, ArrowDownOutlined, DeleteOutlined } from '@ant-design/icons-vue';
import admin from '../api/admin';

const router = useRouter();
const route = useRoute();

// Tab 和分页参数
const activeTab = ref('popular');
const loadedTabs = reactive(new Set());
const saving = ref(false);

const cachePage = ref(Number(route.query.cachePage) || 1);
const customPage = ref(Number(route.query.customPage) || 1);
const cacheTablePagination = computed(() => ({
  current: cachePage.value,
  pageSize: 20,
  showSizeChanger: false,
  showTotal: (total) => `共 ${total} 条`,
}));
const customTablePagination = computed(() => ({
  current: customPage.value,
  pageSize: 20,
  showSizeChanger: false,
  showTotal: (total) => `共 ${total} 条`,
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
  { title: '#', dataIndex: 'index', key: 'index', width: 50 },
  { title: 'App ID', dataIndex: 'app_id', key: 'app_id', width: 180 },
  { title: '名称', key: 'name', ellipsis: true },
  { title: '简介', key: 'summary', ellipsis: true },
  { title: '显示', dataIndex: 'visible', key: 'visible', width: 70 },
  { title: '排序', dataIndex: 'actions', key: 'actions', width: 110 },
];

const customColumns = [
  { title: '#', dataIndex: 'index', key: 'index', width: 50 },
  { title: 'App ID', dataIndex: 'app_id', key: 'app_id', width: 180 },
  { title: '名称', key: 'name', ellipsis: true },
  { title: '简介', key: 'summary', ellipsis: true },
  { title: '排序', dataIndex: 'actions', key: 'actions', width: 160 },
];

function totalAppCount(item) {
  const visibleCache = item._cacheApps?.filter(a => a._visible).length || 0;
  const custom = item._customApps?.length || 0;
  return visibleCache + custom;
}

function filterApps(apps, keyword) {
  if (!keyword) return apps;
  const kw = keyword.toLowerCase();
  return apps.filter(a =>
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
      const data = res.data.find(d => d.collection_type === type);
      if (data) {
        const cacheAppIds = new Set((data.cache_apps || []).map(a => a.app_id));
        item.apps = data.apps || [];
        item.cache_apps = data.cache_apps || [];
        item._cacheApps = (data.cache_apps || []).map(a => ({
          ...a,
          _visible: !data.app_ids || data.app_ids.includes(a.app_id),
        }));
        item._customApps = data.app_ids
          ? (data.apps || []).filter(a => !cacheAppIds.has(a.app_id))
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
  item._cacheApps = (item.cache_apps || []).map(a => ({ ...a, _visible: true }));
  item._customApps = [];
  item._customized = false;
  message.info('已重置为缓存默认列表，保存后生效');
}

// 表格 #bodyCell 的 index 是「过滤 + 分页后」的下标，直接用它操作全量数组会改错行；
// 统一按 record.app_id 在全量数组中定位真实下标
function realIndexOf(list, record) {
  return (list || []).findIndex(a => a.app_id === record?.app_id);
}

// 原数据：显示/隐藏切换
function toggleCacheApp(type, record, visible) {
  const idx = realIndexOf(tabData[type]._cacheApps, record);
  if (idx === -1) return;
  tabData[type]._cacheApps[idx]._visible = visible;
  tabData[type]._customized = true;
}

// 原数据：移动排序
function moveCacheApp(type, record, delta) {
  const item = tabData[type]._cacheApps;
  const index = realIndexOf(item, record);
  if (index === -1) return;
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
        ...(item._cacheApps || []).map(a => a.app_id),
        ...(item._customApps || []).map(a => a.app_id),
      ]);
      item._searchResults = list.filter(a => !existingIds.has(a.app_id));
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
  if (item._customApps.some(a => a.app_id === appId)) {
    message.warning('该应用已在本地化列表中');
    return;
  }
  const found = item._searchResults?.find(r => r.app_id === appId);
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
function removeCustomApp(type, record) {
  const idx = realIndexOf(tabData[type]._customApps, record);
  if (idx === -1) return;
  tabData[type]._customApps.splice(idx, 1);
  tabData[type]._customized = true;
}

// 本地化：移动排序
function moveCustomApp(type, record, delta) {
  const item = tabData[type]._customApps;
  const index = realIndexOf(item, record);
  if (index === -1) return;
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
      ...item._cacheApps.filter(a => a._visible).map(a => a.app_id),
      ...item._customApps.map(a => a.app_id),
    ];

    // 判断是否与缓存默认一致（逐位比较：仅调整顺序也算自定义，否则重排会被静默丢弃）
    const cacheIds = (item.cache_apps || []).map(a => a.app_id);
    const isDefault = item._customApps.length === 0
      && allAppIds.length === cacheIds.length
      && allAppIds.every((id, i) => id === cacheIds[i]);

    const saveItem = {
      collection_type: type,
      name_zh: null,
      description_zh: null,
      app_ids: isDefault ? null : allAppIds,
    };

    await admin.updateCollectionLocalized([saveItem]);
    message.success(`「${collectionOptions.find(o => o.value === type)?.label || type}」保存成功`);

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

function onCachePageChange(type, pagination) {
  cachePage.value = pagination.current;
  syncParamsToUrl();
}

function onCustomPageChange(type, pagination) {
  customPage.value = pagination.current;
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
</style>
