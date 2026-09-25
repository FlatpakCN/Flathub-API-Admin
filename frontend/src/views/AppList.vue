<template>
  <div class="app-list">
    <!-- 筛选和操作栏 -->
    <n-card class="mb-card">
      <!-- 筛选栏：flex 自动换行，避免下拉框被挤压截断 -->
      <div class="filter-bar">
        <n-select
          v-model:value="filterLocalized"
          placeholder="汉化状态"
          clearable
          class="filter-select"
          :options="localizedOptions"
          @update:value="handleSearch"
        />
        <n-select
          v-model:value="filterRecommended"
          placeholder="推荐筛选"
          clearable
          class="filter-select"
          :options="recommendedOptions"
          @update:value="handleSearch"
        />
        <n-select
          v-model:value="filterHidden"
          placeholder="隐藏筛选"
          clearable
          class="filter-select"
          :options="hiddenOptions"
          @update:value="handleSearch"
        />
        <n-select
          v-model:value="filterNameLocalized"
          placeholder="名称汉化"
          clearable
          class="filter-select"
          :options="nameLocalizedOptions"
          @update:value="handleSearch"
        />
        <n-select
          v-model:value="filterLogo"
          placeholder="Logo筛选"
          clearable
          class="filter-select"
          :options="logoOptions"
          @update:value="handleSearch"
        />
        <n-select
          v-model:value="filterScreenshot"
          placeholder="截图筛选"
          clearable
          class="filter-select"
          :options="screenshotOptions"
          @update:value="handleSearch"
        />
        <n-input
          v-model:value="searchKeyword"
          placeholder="搜索 app_id / 英文名 / 中文名"
          clearable
          class="filter-search"
          @keyup.enter="handleSearch"
          @clear="handleSearch"
        />
        <n-flex class="filter-actions">
          <n-button type="primary" @click="handleSearch">查询</n-button>
          <n-button @click="handleReset">重置</n-button>
        </n-flex>
      </div>

      <!-- 第二行：批量操作按钮 -->
      <div class="batch-row">
        <n-flex class="batch-actions">
          <n-button
            type="error"
            secondary
            :disabled="selectedRowKeys.length === 0"
            @click="handleBatchReset"
          >
            批量重置 ({{ selectedRowKeys.length }})
          </n-button>
          <n-button
            type="warning"
            :disabled="selectedRowKeys.length === 0"
            @click="handleBatchToggleHidden(true)"
          >
            批量隐藏 ({{ selectedRowKeys.length }})
          </n-button>
          <n-button
            type="success"
            :disabled="selectedRowKeys.length === 0"
            @click="handleBatchToggleHidden(false)"
          >
            批量显示 ({{ selectedRowKeys.length }})
          </n-button>
          <n-button
            type="primary"
            secondary
            :loading="batchTranslating"
            :disabled="selectedRowKeys.length === 0 || batchTranslating"
            @click="handleBatchAiTranslate"
          >
            🤖 批量生成 ({{ selectedRowKeys.length }})
          </n-button>
          <n-button
            type="primary"
            :loading="translateAllLoading"
            :disabled="translateAllLoading"
            @click="handleTranslateAll"
          >
            🤖 翻译全部
          </n-button>
        </n-flex>
        <div v-if="translateAllJobId" class="translate-progress">
          <n-progress
            type="line"
            :percentage="translateAllProgress"
            :status="translateAllStatus === 'error' ? 'error' : translateAllStatus === 'completed' ? 'success' : 'default'"
            :processing="translateAllStatus === 'running'"
          />
          <n-button
            v-if="translateAllStatus === 'running' || translateAllStatus === 'pending'"
            quaternary
            type="error"
            size="small"
            @click="handleCancelTranslate"
          >
            取消
          </n-button>
        </div>
      </div>
    </n-card>

    <!-- 数据表格 -->
    <n-card>
      <n-data-table
        :columns="columns"
        :data="appStore.apps"
        :loading="appStore.loading"
        :pagination="pagination"
        :row-key="(row) => row.app_id"
        :checked-row-keys="selectedRowKeys"
        @update:checked-row-keys="(keys) => (selectedRowKeys = keys)"
        @update:page="handlePageChange"
        @update:page-size="handlePageSizeChange"
        @update:sorter="handleSorterChange"
        size="small"
        :scroll-x="1400"
      />
    </n-card>
  </div>
</template>

<script setup>
import { ref, computed, h, onMounted, onUnmounted } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import {
  NCard,
  NSelect,
  NInput,
  NButton,
  NFlex,
  NTag,
  NIcon,
  NProgress,
  NDropdown,
  NDataTable,
  useMessage,
  useDialog,
} from 'naive-ui';
import { DownOutlined } from '@ant-design/icons-vue';
import { useAppStore } from '../store/app';
import admin from '../api/admin';

const message = useMessage();
const dialog = useDialog();

const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:3000';

/**
 * 将后端返回的路径转为完整 URL：
 * - 相对路径（以 / 开头）→ 拼接 API_BASE
 * - 绝对 URL → 直接返回
 */
function resolveUrl(url) {
  if (!url) return '';
  if (url.startsWith('http://') || url.startsWith('https://')) return url;
  return API_BASE + url;
}

const router = useRouter();
const route = useRoute();
const appStore = useAppStore();

// ===== 筛选选项 =====
const localizedOptions = [
  { label: '已汉化', value: 'yes' },
  { label: '未汉化', value: 'no' },
];
const recommendedOptions = [
  { label: '已推荐', value: 'true' },
  { label: '未推荐', value: 'false' },
];
const hiddenOptions = [
  { label: '已隐藏', value: 'yes' },
  { label: '未隐藏', value: 'no' },
];
const nameLocalizedOptions = [
  { label: '名称已汉化', value: 'yes' },
  { label: '名称未汉化', value: 'no' },
];
const logoOptions = [
  { label: '已有Logo', value: 'yes' },
  { label: '无Logo', value: 'no' },
];
const screenshotOptions = [
  { label: '已有截图', value: 'has' },
  { label: '截图不全', value: 'incomplete' },
];

// 搜索筛选
const searchKeyword = ref('');
const filterLocalized = ref(null);
const filterRecommended = ref(null);
const filterHidden = ref(null);
const filterNameLocalized = ref(null);
const filterLogo = ref(null);
const filterScreenshot = ref(null);
const selectedRowKeys = ref([]);
const batchTranslating = ref(false);
const translateAllLoading = ref(false);
const translateAllJobId = ref('');
const translateAllProgress = ref(0);
const translateAllStatus = ref('');
let translatePollTimer = null;

// 当前页码 & 排序
const currentPage = ref(1);
const pageSize = ref(20);
const sortField = ref(null);
const sortOrder = ref(null);

const pagination = computed(() => ({
  page: currentPage.value,
  pageSize: pageSize.value,
  itemCount: appStore.total,
  showSizePicker: true,
  pageSizes: [10, 20, 50, 100],
  prefix: ({ itemCount }) => `共 ${itemCount} 条`,
}));

// 同步分页/筛选参数到 URL 查询字符串
function syncParamsToUrl() {
  const query = {};
  if (currentPage.value > 1) query.page = currentPage.value;
  if (pageSize.value !== 20) query.pageSize = pageSize.value;
  if (searchKeyword.value) query.keyword = searchKeyword.value;
  if (filterLocalized.value != null) query.localized = filterLocalized.value;
  if (filterNameLocalized.value != null) query.nameLocalized = filterNameLocalized.value;
  if (filterRecommended.value != null) query.recommended = filterRecommended.value;
  if (filterHidden.value != null) query.hidden = filterHidden.value;
  if (filterLogo.value != null) query.hasLogo = filterLogo.value;
  if (filterScreenshot.value != null) query.screenshotStatus = filterScreenshot.value;
  if (sortField.value) query.sortField = sortField.value;
  if (sortOrder.value) query.sortOrder = sortOrder.value;
  router.replace({ query });
}

// 从 URL 查询字符串恢复分页/筛选参数
function readParamsFromUrl() {
  const q = route.query;
  if (q.page) currentPage.value = Number(q.page);
  if (q.pageSize) pageSize.value = Number(q.pageSize);
  if (q.keyword) searchKeyword.value = q.keyword;
  if (q.localized !== undefined) filterLocalized.value = q.localized === 'true' ? true : q.localized === 'false' ? false : null;
  if (q.nameLocalized !== undefined) filterNameLocalized.value = q.nameLocalized === 'true' ? true : q.nameLocalized === 'false' ? false : null;
  if (q.recommended !== undefined) filterRecommended.value = q.recommended === 'true' ? true : q.recommended === 'false' ? false : null;
  if (q.hidden !== undefined) filterHidden.value = q.hidden === 'true' ? true : q.hidden === 'false' ? false : null;
  if (q.hasLogo !== undefined) filterLogo.value = q.hasLogo;
  if (q.screenshotStatus !== undefined) filterScreenshot.value = q.screenshotStatus;
  if (q.sortField) sortField.value = q.sortField;
  if (q.sortOrder) sortOrder.value = q.sortOrder;
}

// ===== 操作下拉菜单 =====
function actionOptions(row) {
  return [
    { label: '编辑', key: 'edit' },
    { type: 'divider', key: 'd1' },
    {
      label: '重置',
      key: 'reset',
      props: { style: 'color: var(--warning)' },
    },
    { type: 'divider', key: 'd2' },
    {
      label: row.is_hidden ? '显示' : '隐藏',
      key: 'toggle',
      props: { style: `color: ${row.is_hidden ? 'var(--success)' : 'var(--danger)'}` },
    },
    { type: 'divider', key: 'd3' },
    { label: 'API', key: 'api' },
    { label: '查看', key: 'view' },
  ];
}

function handleAction(key, row) {
  if (key === 'edit') editApp(row.app_id);
  else if (key === 'reset') confirmReset(row.app_id);
  else if (key === 'toggle') confirmToggleHidden(row);
  else if (key === 'api') openApiDetail(row.app_id);
  else if (key === 'view') openAppPage(row.app_id);
}

const columns = [
  {
    title: 'LOGO',
    key: 'logo',
    width: 60,
    align: 'center',
    render(row) {
      if (!row.icon) return h('span', { style: 'color: var(--text-3); font-size: 12px' }, '-');
      return h('img', {
        src: resolveUrl(row.icon),
        alt: 'logo',
        style: 'width: 32px; height: 32px; object-fit: contain; border-radius: 4px;',
        onError: (e) => {
          e.target.style.display = 'none';
        },
      });
    },
  },
  { title: 'App ID', key: 'app_id', sorter: true, width: 280, ellipsis: { tooltip: true }, render: (row) => row.app_id },
  {
    title: '名称',
    key: 'name',
    ellipsis: { tooltip: false },
    render(row) {
      // 名称：优先本地化名称，无则使用同步数据
      if (row.name_zh && row.name_zh !== row.name_en) {
        return h('span', { title: row.name_en }, [
          h('span', { style: 'color: var(--success)' }, row.name_zh),
          h('span', { style: 'color: var(--text-3); font-size: 11px; margin-left: 4px' }, `(${row.name_en})`),
        ]);
      }
      return h('span', { title: row.name_zh || row.name_en || '' }, row.name_zh || row.name_en || '-');
    },
  },
  {
    title: '汉化状态',
    key: 'localized_status',
    width: 100,
    render(row) {
      const localized = row.name_zh || row.summary_zh || row.description_zh;
      return h(
        NTag,
        { type: localized ? 'success' : 'warning', size: 'small' },
        () => (localized ? '已汉化' : '未汉化')
      );
    },
  },
  {
    title: '推荐',
    key: 'is_recommended',
    width: 80,
    align: 'center',
    render(row) {
      return h(
        NTag,
        { type: row.is_recommended ? 'warning' : 'default', size: 'small' },
        () => (row.is_recommended ? '推荐' : '-')
      );
    },
  },
  {
    title: '隐藏',
    key: 'is_hidden',
    width: 80,
    align: 'center',
    render(row) {
      return h(
        NTag,
        { type: row.is_hidden ? 'error' : 'default', size: 'small' },
        () => (row.is_hidden ? '已隐藏' : '-')
      );
    },
  },
  {
    title: '同步时间',
    key: 'synced_at',
    sorter: true,
    width: 180,
    render: (row) => (row.synced_at ? new Date(row.synced_at).toLocaleString() : '-'),
  },
  {
    title: '操作',
    key: 'action',
    width: 100,
    render(row) {
      return h(
        NDropdown,
        {
          options: actionOptions(row),
          trigger: 'click',
          onSelect: (key) => handleAction(key, row),
        },
        () =>
          h(NButton, { type: 'primary', size: 'small' }, () => [
            '操作',
            h(NIcon, { component: DownOutlined, style: 'margin-left: 4px' }),
          ])
      );
    },
  },
];

// 加载数据
function loadData() {
  const params = {
    page: currentPage.value,
    pageSize: pageSize.value,
    keyword: searchKeyword.value || undefined,
    localized: filterLocalized.value,
    nameLocalized: filterNameLocalized.value,
    recommended: filterRecommended.value,
    hidden: filterHidden.value,
    hasLogo: filterLogo.value,
    screenshotStatus: filterScreenshot.value,
    sortField: sortField.value,
    sortOrder: sortOrder.value,
  };
  appStore.fetchApps(params);
  syncParamsToUrl();
}

function handleSearch() {
  currentPage.value = 1;
  loadData();
}

function handleReset() {
  searchKeyword.value = '';
  filterLocalized.value = null;
  filterRecommended.value = null;
  filterHidden.value = null;
  filterNameLocalized.value = null;
  filterLogo.value = null;
  filterScreenshot.value = null;
  currentPage.value = 1;
  loadData();
}

function handlePageChange(p) {
  currentPage.value = p;
  loadData();
}

function handlePageSizeChange(ps) {
  pageSize.value = ps;
  currentPage.value = 1;
  loadData();
}

function handleSorterChange(sorter) {
  if (sorter && sorter.order) {
    sortField.value = sorter.columnKey;
    sortOrder.value = sorter.order;
  } else {
    sortField.value = null;
    sortOrder.value = null;
  }
  loadData();
}

function editApp(appId) {
  router.push({ name: 'AppEdit', params: { appId } });
}

function confirmReset(appId) {
  dialog.warning({
    title: '确定要重置为原始数据吗？',
    content: '此操作将清除该应用的所有汉化内容，恢复为原始数据。',
    positiveText: '确认重置',
    negativeText: '取消',
    onPositiveClick: () => resetApp(appId),
  });
}

async function resetApp(appId) {
  try {
    await admin.resetApp(appId);
    message.success('重置成功');
    loadData();
    appStore.fetchStats();
  } catch (err) {
    message.error(err.message || '重置失败');
  }
}

function confirmToggleHidden(record) {
  dialog[record.is_hidden ? 'info' : 'warning']({
    title: record.is_hidden ? '确定要显示此应用吗？' : '确定要隐藏此应用吗？',
    content: record.is_hidden ? '' : '隐藏后用户无法在 API 中找到此应用。',
    positiveText: '确认',
    negativeText: '取消',
    onPositiveClick: () => toggleHidden(record),
  });
}

async function handleBatchReset() {
  try {
    await admin.batchResetApps(selectedRowKeys.value);
    message.success(`已重置 ${selectedRowKeys.value.length} 个应用`);
    selectedRowKeys.value = [];
    loadData();
    appStore.fetchStats();
  } catch (err) {
    message.error(err.message || '批量重置失败');
  }
}

async function handleBatchToggleHidden(hidden) {
  try {
    await admin.batchToggleHidden(selectedRowKeys.value, hidden);
    message.success(hidden ? `已隐藏 ${selectedRowKeys.value.length} 个应用` : `已显示 ${selectedRowKeys.value.length} 个应用`);
    selectedRowKeys.value = [];
    loadData();
    appStore.fetchStats();
  } catch (err) {
    message.error(err.message || '批量操作失败');
  }
}

async function handleBatchAiTranslate() {
  const count = selectedRowKeys.value.length;
  if (count === 0) return;
  dialog.warning({
    title: '确认批量 AI 翻译',
    content: `将对 ${count} 个应用执行 AI 翻译并自动保存，是否继续？`,
    positiveText: '开始生成',
    negativeText: '取消',
    onPositiveClick: async () => {
      batchTranslating.value = true;
      try {
        const res = await admin.batchAiTranslate(selectedRowKeys.value);
        const { successCount, totalCount } = res.data || {};
        message.success(`AI 翻译完成：${successCount}/${totalCount} 个应用已保存`);
        selectedRowKeys.value = [];
        loadData();
        appStore.fetchStats();
      } catch (err) {
        message.error('批量 AI 翻译失败: ' + (err.message || err));
      } finally {
        batchTranslating.value = false;
      }
    },
  });
}

// ===== 翻译全部（后台任务） =====

function startPollingStatus(jobId) {
  if (translatePollTimer) clearInterval(translatePollTimer);
  translatePollTimer = setInterval(async () => {
    try {
      const res = await admin.getAiTranslateStatus(jobId);
      const data = res.data;
      translateAllProgress.value = data.percent || 0;
      translateAllStatus.value = data.status;
      if (data.status === 'completed' || data.status === 'cancelled' || data.status === 'error') {
        clearInterval(translatePollTimer);
        translatePollTimer = null;
        translateAllLoading.value = false;
        if (data.status === 'completed') {
          message.success(`翻译完成：成功 ${data.successCount} / 失败 ${data.errorCount}`);
        } else if (data.status === 'cancelled') {
          message.info('翻译任务已取消');
        }
        // 任务结束后保留进度条 5 秒，然后自动隐藏
        setTimeout(() => {
          translateAllJobId.value = '';
        }, 5000);
        loadData();
        appStore.fetchStats();
      }
    } catch (err) {
      // 轮询失败不报错，继续尝试
      console.error('轮询翻译状态失败:', err);
    }
  }, 3000);
}

function handleTranslateAll() {
  if (translateAllLoading.value) return;
  dialog.warning({
    title: '确认翻译全部未汉化应用',
    content: '将对所有未汉化的应用执行 AI 翻译并自动保存（后台分批处理，10条/批）。此操作可能耗时较长，是否继续？',
    positiveText: '开始翻译',
    negativeText: '取消',
    onPositiveClick: async () => {
      translateAllLoading.value = true;
      try {
        const res = await admin.startAllAiTranslate();
        const { jobId, total, message: respMsg } = res.data || {};
        translateAllJobId.value = jobId || '';
        translateAllProgress.value = 0;
        translateAllStatus.value = 'pending';
        message.success(respMsg || `已启动翻译任务，共 ${total} 个应用`);
        if (jobId) startPollingStatus(jobId);
      } catch (err) {
        translateAllLoading.value = false;
        message.error(err.message || '启动翻译任务失败');
      }
    },
  });
}

async function handleCancelTranslate() {
  if (!translateAllJobId.value) return;
  try {
    await admin.cancelAiTranslate(translateAllJobId.value);
    message.info('正在取消翻译任务...');
  } catch (err) {
    message.error(err.message || '取消失败');
  }
}

/** 公开 API：新窗口查看应用原始 JSON 详情（api.flatpak.cn 前缀） */
function openApiDetail(appId) {
  window.open(`https://api.flatpak.cn/api/v2/appstream/${encodeURIComponent(appId)}`, '_blank');
}

/** Apps 站：新窗口打开应用详情页 */
function openAppPage(appId) {
  window.open(`https://apps.flatpak.cn/app/${encodeURIComponent(appId)}`, '_blank');
}

async function toggleHidden(record) {
  try {
    // record.is_hidden 是当前值，切换时需取反
    const newHiddenValue = !record.is_hidden;
    await admin.localizeApp(record.app_id, {
      is_hidden: newHiddenValue,
    });
    message.success(newHiddenValue ? '已隐藏此应用' : '已显示此应用');
    loadData();
  } catch (err) {
    message.error(err.message || '操作失败');
  }
}

onMounted(() => {
  readParamsFromUrl();
  loadData();
});

onUnmounted(() => {
  if (translatePollTimer) {
    clearInterval(translatePollTimer);
    translatePollTimer = null;
  }
});
</script>

<style scoped>
.mb-card {
  margin-bottom: 16px;
}
.filter-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: center;
}
.filter-select {
  width: 148px;
  flex: 0 0 auto;
}
.filter-search {
  flex: 1 1 240px;
  min-width: 220px;
  max-width: 420px;
}
.filter-actions {
  margin-left: auto;
}
.batch-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  margin-top: 12px;
}
.batch-actions {
  flex-wrap: wrap;
}
.translate-progress {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 260px;
}
@media (max-width: 576px) {
  .filter-actions {
    margin-left: 0;
  }
  .translate-progress {
    width: 100%;
  }
}
</style>
