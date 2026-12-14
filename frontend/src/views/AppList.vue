<template>
  <div class="app-list">
    <a-card :bordered="false">
      <div class="admin-toolbar">
        <a-input-search v-model:value="searchKeyword" placeholder="搜索 App ID 或应用名称" enter-button="查询"
          allow-clear aria-label="搜索应用" class="search-field" @search="search" />
        <a-select v-for="field in primaryFilters" :key="field.key" :value="filters[field.key]"
          :placeholder="field.label" :aria-label="field.label" :options="field.options" allow-clear
          class="filter-select" @change="value => setFilter(field.key, value)" />
        <a-button :aria-expanded="showMore" @click="showMore = !showMore">
          {{ showMore ? '收起筛选' : '更多筛选' }}{{ extraCount ? ` (${extraCount})` : '' }}
        </a-button>
        <a-button v-if="hasFilters" @click="reset">重置</a-button>
      </div>
      <div v-if="showMore" class="admin-toolbar extra-filters">
        <a-select v-for="field in extraFilters" :key="field.key" :value="filters[field.key]"
          :placeholder="field.label" :aria-label="field.label" :options="field.options" allow-clear
          class="filter-select" @change="value => setFilter(field.key, value)" />
      </div>
      <div class="admin-toolbar app-tasks">
        <a-button v-if="canTranslate" :disabled="actionBusy" @click="translateAll">翻译全部未汉化</a-button>
        <router-link :to="{ name: 'TranslateLog' }">翻译日志</router-link>
      </div>

      <a-alert v-if="appStore.appsError" show-icon type="error" message="加载应用列表失败" :description="appStore.appsError">
        <template #action><a-button size="small" @click="load">重试</a-button></template>
      </a-alert>
      <template v-else>
        <div v-if="selectedRows.length" class="admin-toolbar selection-toolbar">
          <strong>已选 {{ selectedRows.length }} 项</strong>
          <a-dropdown :trigger="['click']">
            <a-button :disabled="actionBusy" aria-haspopup="menu">批量操作 <down-outlined /></a-button>
            <template #overlay>
              <a-menu>
                <template v-if="canManage">
                  <a-menu-item key="hide" @click="setBatchVisibility(true)">隐藏</a-menu-item>
                  <a-menu-item key="show" @click="setBatchVisibility(false)">显示</a-menu-item>
                  <a-menu-item key="recommend" @click="setBatchRecommendation(true)">设为推荐</a-menu-item>
                  <a-menu-item key="unrecommend" @click="setBatchRecommendation(false)">取消推荐</a-menu-item>
                  <a-menu-item key="reset" danger @click="resetBatch">重置汉化</a-menu-item>
                </template>
                <a-menu-item v-if="canTranslate" key="translate" @click="translateBatch">AI 翻译</a-menu-item>
              </a-menu>
            </template>
          </a-dropdown>
          <a-button type="link" :disabled="actionBusy" @click="selectedRows = []">取消选择</a-button>
        </div>

        <a-table :columns="columns" :data-source="appStore.apps" :loading="appStore.loading" :pagination="pagination"
          :row-selection="canBatch ? rowSelection : undefined" row-key="app_id" size="middle" :scroll="{ x: 760 }"
          :locale="{ emptyText: hasFilters ? '没有符合筛选条件的应用' : '暂无应用' }"
          @change="changeTable">
          <template #bodyCell="{ column, record }">
            <template v-if="column.key === 'app_id'">
              <div class="app-identity">
                <img v-if="record.icon" :src="resolveUrl(record.icon)" alt="" width="36" height="36"
                  @error="event => event.target.hidden = true" />
                <div class="admin-app-name">
                  <router-link :to="editRoute(record.app_id)" :title="record.name_en">
                    {{ record.name_zh || record.name_en || record.app_id }}
                  </router-link>
                  <span class="admin-app-id">{{ record.app_id }}</span>
                </div>
              </div>
            </template>
            <template v-else-if="column.key === 'status'">
              <a-space size="small" wrap>
                <a-tag :color="isLocalized(record) ? 'green' : undefined">{{ isLocalized(record) ? '已汉化' : '未汉化' }}</a-tag>
                <a-tag v-if="record.is_recommended" color="gold">已推荐</a-tag>
                <a-tag v-if="record.is_hidden" color="red">已隐藏</a-tag>
                <a-tag v-if="record.source === 'flatpark'" color="blue">FlatPark</a-tag>
                <a-tag v-if="record.source === 'flatpark' && !record.source_available">已下架</a-tag>
              </a-space>
            </template>
            <template v-else-if="column.key === 'synced_at'">
              {{ record.synced_at ? new Date(record.synced_at).toLocaleString() : '—' }}
            </template>
            <template v-else-if="column.key === 'action'">
              <a-space>
                <router-link :to="editRoute(record.app_id)">{{ canTranslate ? '编辑' : '详情' }}</router-link>
                <a-dropdown :trigger="['click']">
                  <a-button size="small" :disabled="actionBusy" aria-haspopup="menu">更多 <down-outlined /></a-button>
                  <template #overlay>
                    <a-menu>
                      <a-menu-item v-if="canTranslate" key="visibility" @click="setAppVisibility(record)">
                        {{ record.is_hidden ? '显示' : '隐藏' }}
                      </a-menu-item>
                      <a-menu-item v-if="canTranslate" key="reset" danger @click="resetApp(record)">重置汉化</a-menu-item>
                      <a-menu-item key="api" @click="openApiDetail(record.app_id)">查看 API</a-menu-item>
                      <a-menu-item key="public" @click="openAppPage(record.app_id)">前台查看</a-menu-item>
                    </a-menu>
                  </template>
                </a-dropdown>
              </a-space>
            </template>
          </template>
        </a-table>
      </template>
    </a-card>
  </div>
</template>

<script setup>
import { ref, computed, watch } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import { useAppStore } from '../store/app';
import { hasAdminPermission } from '../store/adminSession';
import admin from '../api/admin';
import { message, Modal } from 'ant-design-vue';
import { DownOutlined } from '@ant-design/icons-vue';

const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:3000';
const router = useRouter();
const route = useRoute();
const appStore = useAppStore();
const searchKeyword = ref('');
const selectedRows = ref([]);
const showMore = ref(false);
const actionBusy = ref(false);
const canTranslate = computed(() => hasAdminPermission('app:localize'));
const canManage = computed(() => hasAdminPermission('app:manage'));
const canBatch = computed(() => canManage.value || canTranslate.value);

function options(...entries) {
  return entries.map(([value, label]) => ({ value, label }));
}

const primaryFilters = [
  { key: 'localized', label: '汉化状态', options: options(['yes', '已汉化'], ['no', '未汉化']) },
  { key: 'hidden', label: '可见性', options: options(['no', '可见'], ['yes', '已隐藏']) },
];
const extraFilters = [
  { key: 'source', label: '应用来源', options: options(['flathub', 'Flathub'], ['flatpark', 'FlatPark']) },
  { key: 'recommended', label: '推荐状态', options: options(['true', '已推荐'], ['false', '未推荐']) },
  { key: 'nameLocalized', label: '名称汉化', options: options(['yes', '名称已汉化'], ['no', '名称未汉化']) },
  { key: 'hasLogo', label: 'Logo', options: options(['yes', '已有 Logo'], ['no', '无 Logo']) },
  { key: 'screenshotStatus', label: '截图', options: options(['has', '已有截图'], ['incomplete', '截图不全']) },
];
const filterFields = [...primaryFilters, ...extraFilters];
const filters = computed(() => Object.fromEntries(filterFields.map(({ key, options }) => [
  key, options.some(option => option.value === route.query[key]) ? route.query[key] : undefined,
])));
const extraCount = computed(() => extraFilters.filter(({ key }) => filters.value[key]).length);
const hasFilters = computed(() => Boolean(route.query.keyword || Object.values(filters.value).some(Boolean)));
const keyword = computed(() => typeof route.query.keyword === 'string' ? route.query.keyword : '');
const page = computed(() => Math.max(1, parseInt(route.query.page, 10) || 1));
const pageSize = computed(() => Math.min(100, Math.max(1, parseInt(route.query.pageSize, 10) || 20)));
const sortField = computed(() => ['app_id', 'name_en', 'synced_at'].includes(route.query.sortField) ? route.query.sortField : undefined);
const sortOrder = computed(() => ['ascend', 'descend'].includes(route.query.sortOrder) ? route.query.sortOrder : undefined);
const params = computed(() => ({
  ...filters.value, keyword: keyword.value || undefined,
  page: page.value, pageSize: pageSize.value, sortField: sortField.value, sortOrder: sortOrder.value,
}));

const pagination = computed(() => ({
  current: page.value, pageSize: pageSize.value, total: appStore.total,
  showSizeChanger: true, showTotal: total => `共 ${total} 条`,
}));
const columns = computed(() => [
  { title: '应用', dataIndex: 'app_id', key: 'app_id', sorter: true, sortOrder: sortField.value === 'app_id' ? sortOrder.value : null },
  { title: '状态', key: 'status', width: 170 },
  { title: '同步时间', dataIndex: 'synced_at', key: 'synced_at', width: 155, sorter: true, sortOrder: sortField.value === 'synced_at' ? sortOrder.value : null },
  { title: '操作', key: 'action', width: 125 },
]);
const rowSelection = computed(() => ({
  selectedRowKeys: selectedRows.value,
  onChange: keys => { selectedRows.value = keys; },
}));

function isLocalized(record) {
  return record.is_localized ?? Boolean(record.name_zh || record.summary_zh || record.description_zh);
}

function resolveUrl(url) {
  if (!url) return '';
  return /^https?:\/\//i.test(url) ? url : url.startsWith('/') ? API_BASE + url : '';
}

function makeQuery(changes = {}) {
  const next = { ...params.value, ...changes };
  if (next.page === 1) delete next.page;
  if (next.pageSize === 20) delete next.pageSize;
  return Object.fromEntries(Object.entries(next).filter(([, value]) => value !== undefined && value !== ''));
}

function updateQuery(changes) {
  return router.replace({ name: 'AppList', query: makeQuery(changes) });
}

async function load() {
  await appStore.fetchApps(params.value);
  if (route.name !== 'AppList' || appStore.loading || appStore.appsError || appStore.apps.length) return;
  const maxPage = Math.max(1, Math.ceil(appStore.total / pageSize.value));
  if (page.value > maxPage) updateQuery({ page: maxPage });
}

function search(text) {
  const value = text.trim();
  searchKeyword.value = value;
  if (keyword.value === value && page.value === 1) load();
  else updateQuery({ keyword: value, page: 1 });
}

function setFilter(key, value) {
  updateQuery({ [key]: value, page: 1 });
}

function reset() {
  searchKeyword.value = '';
  showMore.value = false;
  router.replace({ name: 'AppList', query: makeQuery({
    ...Object.fromEntries(filterFields.map(({ key }) => [key, undefined])),
    keyword: undefined, page: 1, sortField: undefined, sortOrder: undefined,
  }) });
}

function changeTable(pager, _filters, sorter) {
  updateQuery({
    page: pager.pageSize === pageSize.value ? pager.current : 1, pageSize: pager.pageSize,
    sortField: sorter.order ? sorter.field : undefined, sortOrder: sorter.order,
  });
}

function editRoute(appId) {
  return { name: 'AppEdit', params: { appId }, query: makeQuery() };
}

watch(() => route.name === 'AppList' ? route.query : null, query => {
  if (!query) return;
  searchKeyword.value = keyword.value;
  selectedRows.value = [];
  load();
}, { immediate: true });

function confirmAction({ title, content, danger = false, okText = '确认', execute, success, refresh = true, batch = false }) {
  if (actionBusy.value) return;
  Modal.confirm({
    title, content, okText, okType: danger ? 'danger' : 'primary', cancelText: '取消',
    async onOk() {
      if (actionBusy.value) return;
      actionBusy.value = true;
      try {
        const result = await execute();
        message.success(result?.message || success);
        if (batch) selectedRows.value = [];
        if (refresh && route.name === 'AppList') await load();
      } catch (error) {
        message.error(error.message || '操作失败');
      } finally {
        actionBusy.value = false;
      }
    },
  });
}

function resetApp(record) {
  confirmAction({
    title: `重置「${record.name_zh || record.name_en || record.app_id}」的汉化？`,
    content: '此操作会清除该应用的汉化内容并恢复原始数据。',
    danger: true, execute: () => admin.resetApp(record.app_id), success: '应用汉化已重置',
  });
}

function setAppVisibility(record) {
  const hidden = !record.is_hidden;
  confirmAction({
    title: hidden ? '隐藏此应用？' : '恢复展示此应用？',
    content: hidden ? '隐藏后，公开列表和详情 API 将不再展示该应用。' : record.app_id,
    execute: () => admin.localizeApp(record.app_id, { is_hidden: hidden }),
    success: hidden ? '应用已隐藏' : '应用已恢复展示',
  });
}

function resetBatch() {
  const ids = [...selectedRows.value];
  confirmAction({
    title: `重置所选 ${ids.length} 个应用的汉化？`,
    content: '这些应用的汉化内容将被清除。', danger: true, batch: true,
    execute: () => admin.batchResetApps(ids), success: '已重置所选应用',
  });
}

function setBatchVisibility(hidden) {
  const ids = [...selectedRows.value];
  confirmAction({
    title: `${hidden ? '隐藏' : '显示'}所选 ${ids.length} 个应用？`,
    content: hidden ? '隐藏后，公开列表和详情 API 将不再展示这些应用。' : undefined,
    batch: true, execute: () => admin.batchToggleHidden(ids, hidden), success: '应用可见性已更新',
  });
}

function setBatchRecommendation(recommended) {
  const ids = [...selectedRows.value];
  confirmAction({
    title: `${recommended ? '推荐' : '取消推荐'}所选 ${ids.length} 个应用？`,
    content: '采用应用推荐标记的收藏集会随之更新。',
    batch: true, execute: () => admin.batchToggleRecommended(ids, recommended), success: '推荐标记已更新',
  });
}

function translateBatch() {
  const ids = [...selectedRows.value];
  confirmAction({
    title: `提交所选 ${ids.length} 个应用的翻译任务？`,
    content: '任务将在后台运行并自动保存结果，进度可在翻译日志查看。',
    okText: '提交任务', batch: true, refresh: false,
    execute: () => admin.batchAiTranslate(ids), success: '翻译任务已提交',
  });
}

function translateAll() {
  confirmAction({
    title: '翻译全部未汉化应用？',
    content: '任务会处理所有未汉化应用，并自动保存结果。进度可在翻译日志查看。',
    okText: '提交任务', refresh: false, execute: () => admin.startAllAiTranslate(), success: '翻译任务已提交',
  });
}

function openApiDetail(appId) {
  window.open(`https://api.flatpak.cn/api/v2/appstream/${encodeURIComponent(appId)}`, '_blank', 'noopener');
}

function openAppPage(appId) {
  window.open(`https://apps.flatpak.cn/app/${encodeURIComponent(appId)}`, '_blank', 'noopener');
}
</script>

<style scoped>
.search-field { width: min(100%, 360px); }
.filter-select { min-width: 122px; }
.extra-filters,
.selection-toolbar { background: #f5f7fa; border-radius: 8px; padding: 10px 12px; }
.app-tasks { justify-content: flex-end; }
.app-tasks:empty { display: none; }
.app-identity { display: flex; align-items: center; gap: 10px; }
.app-identity img { flex: none; object-fit: contain; border-radius: 6px; }
</style>
