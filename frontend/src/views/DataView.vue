<template>
  <div class="data-view">
    <n-card>
      <n-tabs v-model:value="activeTab" type="line" @update:value="onTabChange">
        <n-tab-pane name="categories" tab="分类列表" />
        <n-tab-pane name="keywords" tab="关键词列表" />
        <n-tab-pane name="developers" tab="开发者列表" />
      </n-tabs>

      <n-spin :show="loading">
        <!-- 同步时间 -->
        <n-flex align="center" class="mb-2">
          <n-tag v-if="data.syncedAt" type="info" size="small" :bordered="false">
            同步于 {{ new Date(data.syncedAt).toLocaleString() }}
          </n-tag>
          <n-tag v-else size="small" :bordered="false">尚未同步</n-tag>
          <span class="muted small">共 {{ data.total }} 条</span>
        </n-flex>

        <!-- 搜索 -->
        <n-input
          v-model:value="filterText"
          placeholder="搜索..."
          clearable
          class="search-input"
        />

        <n-data-table
          :data="filteredItems"
          :columns="currentColumns"
          :row-key="(row) => row.name || row.keyword"
          size="small"
          :pagination="{ pageSize: 50, prefix: ({ itemCount }) => `共 ${itemCount} 条` }"
          :scroll-x="600"
        />
      </n-spin>
    </n-card>

    <!-- 本地化弹窗 -->
    <n-modal
      v-model:show="localizeModalVisible"
      preset="dialog"
      title="设置本地化"
      positive-text="保存"
      negative-text="取消"
      :loading="localizeSaving"
      @positive-click="handleLocalizeSave"
    >
      <n-form label-placement="left" :label-width="80">
        <n-form-item label="原始名称">
          <span>{{ localizeTarget?.name || localizeTarget?.keyword }}</span>
        </n-form-item>
        <n-form-item label="中文名称">
          <n-input v-model:value="localizeNameZh" placeholder="请输入中文名称" clearable />
        </n-form-item>
      </n-form>
    </n-modal>

    <!-- 关联应用抽屉 -->
    <n-drawer v-model:show="associatedAppsVisible" :width="720">
      <n-drawer-content :title="`关联应用 - ${associatedAppsKey}`">
        <n-data-table
          :data="associatedAppsList"
          :columns="associatedAppsColumns"
          row-key="app_id"
          size="small"
          :pagination="associatedAppsPagination"
          :loading="associatedAppsLoading"
          @update:page="onAssociatedAppsPageChange"
          :scroll-x="700"
        />
      </n-drawer-content>
    </n-drawer>
  </div>
</template>

<script setup>
import { ref, reactive, computed, h, onMounted } from 'vue';
import {
  NCard,
  NTabs,
  NTabPane,
  NSpin,
  NFlex,
  NTag,
  NInput,
  NDataTable,
  NModal,
  NForm,
  NFormItem,
  NButton,
  NDrawer,
  NDrawerContent,
  useMessage,
} from 'naive-ui';
import admin from '../api/admin';

const message = useMessage();

const activeTab = ref('categories');
const loading = ref(false);
const filterText = ref('');
const data = reactive({
  items: [],
  total: 0,
  syncedAt: null,
});

function makeColumns(extra = []) {
  return [
    {
      title: '#',
      key: 'index',
      width: 60,
      render(_row, rowIndex) {
        return rowIndex + 1;
      },
    },
    ...extra,
    {
      title: '中文名称',
      key: 'name_zh',
      width: 150,
      render(row) {
        if (row.name_zh) {
          return h('span', { style: 'color: var(--primary, #1677ff)' }, row.name_zh);
        }
        return h('span', { style: 'color: var(--text-3)' }, '-');
      },
    },
    {
      title: '操作',
      key: 'actions',
      width: 240,
      render(row) {
        return h('div', { class: 'action-cell' }, [
          h(
            NButton,
            { quaternary: true, type: 'primary', size: 'small', onClick: () => openLocalizeModal(row) },
            { default: () => '设置本地化' }
          ),
          h(
            NButton,
            { quaternary: true, type: 'primary', size: 'small', onClick: () => openAssociatedApps(row) },
            { default: () => '查看关联APP' }
          ),
        ]);
      },
    },
  ];
}

const categoryColumns = makeColumns([{ title: '分类名称', key: 'name' }]);
const keywordColumns = makeColumns([
  { title: '关键词', key: 'keyword' },
  { title: '应用数', key: 'count', width: 100 },
]);
const developerColumns = makeColumns([{ title: '开发者', key: 'name' }]);

const currentColumns = computed(() => {
  if (activeTab.value === 'keywords') return keywordColumns;
  if (activeTab.value === 'developers') return developerColumns;
  return categoryColumns;
});

const filteredItems = computed(() => {
  const keyword = filterText.value.toLowerCase().trim();
  if (!keyword) return data.items;
  return data.items.filter((item) => {
    const name = item.name || item.keyword || '';
    const nameZh = item.name_zh || '';
    return name.toLowerCase().includes(keyword) || nameZh.toLowerCase().includes(keyword);
  });
});

async function loadData(key) {
  loading.value = true;
  filterText.value = '';
  try {
    const res = await admin.getApiCache(key);
    if (res.data) {
      // 后端已返回结构化对象（含 name_zh）
      data.items = res.data.data || [];
      data.total = res.data.total || data.items.length;
      data.syncedAt = res.data.syncedAt;
    }
  } catch (err) {
    message.error('加载数据失败: ' + err.message);
  } finally {
    loading.value = false;
  }
}

function onTabChange(key) {
  loadData(key);
}

// ===== 本地化弹窗 =====
const localizeModalVisible = ref(false);
const localizeTarget = ref(null);
const localizeNameZh = ref('');
const localizeSaving = ref(false);

function openLocalizeModal(record) {
  localizeTarget.value = record;
  localizeNameZh.value = record.name_zh || '';
  localizeModalVisible.value = true;
}

async function handleLocalizeSave() {
  localizeSaving.value = true;
  try {
    const key = localizeTarget.value.name || localizeTarget.value.keyword;
    if (localizeNameZh.value.trim()) {
      await admin.updateMetaLocalized({
        type: activeTab.value,
        key,
        name_zh: localizeNameZh.value.trim(),
      });
    } else {
      await admin.deleteMetaLocalized({
        type: activeTab.value,
        key,
      });
    }
    message.success('本地化设置保存成功');
    localizeModalVisible.value = false;
    loadData(activeTab.value);
  } catch (err) {
    message.error('保存失败: ' + err.message);
  } finally {
    localizeSaving.value = false;
  }
  return true;
}

// ===== 关联应用抽屉 =====
const associatedAppsVisible = ref(false);
const associatedAppsKey = ref('');
const associatedAppsList = ref([]);
const associatedAppsTotal = ref(0);
const associatedAppsPage = ref(1);
const associatedAppsPageSize = ref(20);
const associatedAppsLoading = ref(false);

const associatedAppsColumns = [
  { title: 'App ID', key: 'app_id', width: 200, ellipsis: { tooltip: true } },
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
  { title: '开发者', key: 'developer_name', width: 150, ellipsis: { tooltip: true } },
];

const associatedAppsPagination = computed(() => ({
  page: associatedAppsPage.value,
  pageSize: associatedAppsPageSize.value,
  itemCount: associatedAppsTotal.value,
  prefix: ({ itemCount }) => `共 ${itemCount} 条`,
}));

async function openAssociatedApps(record) {
  associatedAppsKey.value = record.name || record.keyword;
  associatedAppsPage.value = 1;
  associatedAppsVisible.value = true;
  await loadAssociatedApps();
}

async function loadAssociatedApps() {
  associatedAppsLoading.value = true;
  try {
    const res = await admin.getMetaAssociatedApps({
      type: activeTab.value,
      key: associatedAppsKey.value,
      page: associatedAppsPage.value,
      pageSize: associatedAppsPageSize.value,
    });
    associatedAppsList.value = res.data?.list || [];
    associatedAppsTotal.value = res.data?.total || 0;
  } catch (err) {
    message.error('加载关联应用失败: ' + err.message);
  } finally {
    associatedAppsLoading.value = false;
  }
}

function onAssociatedAppsPageChange(page) {
  associatedAppsPage.value = page;
  loadAssociatedApps();
}

onMounted(() => {
  loadData(activeTab.value);
});
</script>

<style scoped>
.mb-2 {
  margin-bottom: 12px;
}
.muted {
  color: var(--text-3);
}
.small {
  font-size: 13px;
}
.search-input {
  margin-bottom: 12px;
  width: 300px;
  max-width: 100%;
}
.action-cell {
  display: flex;
  align-items: center;
  gap: 2px;
}
</style>
