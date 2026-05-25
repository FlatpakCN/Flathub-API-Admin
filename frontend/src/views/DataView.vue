<template>
  <div class="data-view">
    <a-card :bordered="false">
      <a-tabs v-model:activeKey="activeTab" @change="onTabChange">
        <a-tab-pane key="categories" tab="分类列表" />
        <a-tab-pane key="keywords" tab="关键词列表" />
        <a-tab-pane key="developers" tab="开发者列表" />
      </a-tabs>

      <a-spin :spinning="loading">
        <!-- 同步时间 -->
        <a-space style="margin-bottom: 12px">
          <a-tag v-if="data.syncedAt" color="blue">
            同步于 {{ new Date(data.syncedAt).toLocaleString() }}
          </a-tag>
          <a-tag v-else color="default">尚未同步</a-tag>
          <span style="color: #999; font-size: 13px">
            共 {{ data.total }} 条
          </span>
        </a-space>

        <!-- 搜索 -->
        <a-input
          v-model:value="filterText"
          placeholder="搜索..."
          allow-clear
          style="margin-bottom: 12px; width: 300px"
        />

        <!-- 分类 -->
        <template v-if="activeTab === 'categories'">
          <a-table
            :data-source="filteredItems"
            :columns="categoryColumns"
            row-key="name"
            size="small"
            :pagination="{ pageSize: 50, showTotal: (t) => `共 ${t} 条` }"
          >
            <template #bodyCell="{ column, record, index }">
              <template v-if="column.key === 'index'">{{ index + 1 }}</template>
              <template v-if="column.key === 'name_zh'">
                <span v-if="record.name_zh" style="color: #1890ff">{{ record.name_zh }}</span>
                <span v-else style="color: #999">-</span>
              </template>
              <template v-if="column.key === 'actions'">
                <a-space>
                  <a-button size="small" type="link" @click="openLocalizeModal(record)">设置本地化</a-button>
                  <a-button size="small" type="link" @click="openAssociatedApps(record)">查看关联APP</a-button>
                </a-space>
              </template>
            </template>
          </a-table>
        </template>

        <!-- 关键词 -->
        <template v-if="activeTab === 'keywords'">
          <a-table
            :data-source="filteredItems"
            :columns="keywordColumns"
            row-key="keyword"
            size="small"
            :pagination="{ pageSize: 50, showTotal: (t) => `共 ${t} 条` }"
          >
            <template #bodyCell="{ column, record, index }">
              <template v-if="column.key === 'index'">{{ index + 1 }}</template>
              <template v-if="column.key === 'name_zh'">
                <span v-if="record.name_zh" style="color: #1890ff">{{ record.name_zh }}</span>
                <span v-else style="color: #999">-</span>
              </template>
              <template v-if="column.key === 'actions'">
                <a-space>
                  <a-button size="small" type="link" @click="openLocalizeModal(record)">设置本地化</a-button>
                  <a-button size="small" type="link" @click="openAssociatedApps(record)">查看关联APP</a-button>
                </a-space>
              </template>
            </template>
          </a-table>
        </template>

        <!-- 开发者 -->
        <template v-if="activeTab === 'developers'">
          <a-table
            :data-source="filteredItems"
            :columns="developerColumns"
            row-key="name"
            size="small"
            :pagination="{ pageSize: 50, showTotal: (t) => `共 ${t} 条` }"
          >
            <template #bodyCell="{ column, record, index }">
              <template v-if="column.key === 'index'">{{ index + 1 }}</template>
              <template v-if="column.key === 'name_zh'">
                <span v-if="record.name_zh" style="color: #1890ff">{{ record.name_zh }}</span>
                <span v-else style="color: #999">-</span>
              </template>
              <template v-if="column.key === 'actions'">
                <a-space>
                  <a-button size="small" type="link" @click="openLocalizeModal(record)">设置本地化</a-button>
                  <a-button size="small" type="link" @click="openAssociatedApps(record)">查看关联APP</a-button>
                </a-space>
              </template>
            </template>
          </a-table>
        </template>
      </a-spin>
    </a-card>

    <!-- 本地化弹窗 -->
    <a-modal
      v-model:open="localizeModalVisible"
      title="设置本地化"
      @ok="handleLocalizeSave"
      :confirm-loading="localizeSaving"
    >
      <a-form :label-col="{ span: 6 }">
        <a-form-item label="原始名称">
          <span>{{ localizeTarget?.name || localizeTarget?.keyword }}</span>
        </a-form-item>
        <a-form-item label="中文名称">
          <a-input v-model:value="localizeNameZh" placeholder="请输入中文名称" allow-clear />
        </a-form-item>
      </a-form>
    </a-modal>

    <!-- 关联应用抽屉 -->
    <a-drawer
      v-model:open="associatedAppsVisible"
      :title="`关联应用 - ${associatedAppsKey}`"
      width="720"
      :destroyOnClose="true"
    >
      <a-table
        :data-source="associatedAppsList"
        :columns="associatedAppsColumns"
        row-key="app_id"
        size="small"
        :pagination="associatedAppsPagination"
        :loading="associatedAppsLoading"
        @change="onAssociatedAppsPageChange"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'name'">
            {{ record.name_zh || record.name_en }}
          </template>
          <template v-if="column.key === 'summary'">
            {{ record.summary_zh || record.summary_en }}
          </template>
        </template>
      </a-table>
    </a-drawer>
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted } from 'vue';
import admin from '../api/admin';
import { message } from 'ant-design-vue';

const activeTab = ref('categories');
const loading = ref(false);
const filterText = ref('');
const data = reactive({
  items: [],
  total: 0,
  syncedAt: null,
});

const categoryColumns = [
  { title: '#', key: 'index', width: 60, customRender: ({ index }) => index + 1 },
  { title: '分类名称', dataIndex: 'name', key: 'name' },
  { title: '中文名称', key: 'name_zh', width: 150 },
  { title: '操作', key: 'actions', width: 240 },
];

const keywordColumns = [
  { title: '#', key: 'index', width: 60, customRender: ({ index }) => index + 1 },
  { title: '关键词', dataIndex: 'keyword', key: 'keyword' },
  { title: '应用数', dataIndex: 'count', key: 'count', width: 100 },
  { title: '中文名称', key: 'name_zh', width: 150 },
  { title: '操作', key: 'actions', width: 240 },
];

const developerColumns = [
  { title: '#', key: 'index', width: 60, customRender: ({ index }) => index + 1 },
  { title: '开发者', dataIndex: 'name', key: 'name' },
  { title: '中文名称', key: 'name_zh', width: 150 },
  { title: '操作', key: 'actions', width: 240 },
];

const filteredItems = computed(() => {
  const keyword = filterText.value.toLowerCase().trim();
  if (!keyword) return data.items;
  return data.items.filter(item => {
    const name = item.name || item.keyword || '';
    const nameZh = item.name_zh || '';
    return name.toLowerCase().includes(keyword)
      || nameZh.toLowerCase().includes(keyword);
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
  { title: 'App ID', dataIndex: 'app_id', key: 'app_id', width: 200 },
  { title: '名称', key: 'name', ellipsis: true },
  { title: '简介', key: 'summary', ellipsis: true },
  { title: '开发者', dataIndex: 'developer_name', key: 'developer_name', width: 150 },
];

const associatedAppsPagination = computed(() => ({
  current: associatedAppsPage.value,
  pageSize: associatedAppsPageSize.value,
  total: associatedAppsTotal.value,
  showTotal: (total) => `共 ${total} 条`,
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

function onAssociatedAppsPageChange(pagination) {
  associatedAppsPage.value = pagination.current;
  loadAssociatedApps();
}

onMounted(() => {
  loadData(activeTab.value);
});
</script>
