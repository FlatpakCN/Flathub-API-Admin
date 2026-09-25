<template>
  <div class="app-picks-localize">
    <n-page-header title="精选 App 列表管理" subtitle="自定义每日/每周精选中的 app" />

    <n-card class="mt-card">
      <n-tabs v-model:value="activeTab" type="line">
        <!-- 每日精选 -->
        <n-tab-pane name="day" tab="每日精选 (App of the Day)">
          <n-flex align="center" class="mb-2" wrap>
            <n-select
              v-model:value="form.day._searchKeyword"
              remote
              clearable
              filterable
              :filter-option="false"
              :loading="form.day._searching"
              :options="
                form.day._searchResults?.map((r) => ({
                  value: r.app_id,
                  label: `${r.app_id} — ${r.name_zh || r.name_en}`,
                })) || []
              "
              placeholder="搜索应用并直接选择..."
              class="search-select"
              @search="(val) => handleSearch('day', val)"
              @update:value="(val) => handleAddApp('day', val)"
            />
            <n-tag v-if="form.day._customized" type="warning" size="small" :bordered="false">
              已自定义
            </n-tag>
            <span class="muted small">{{ form.day.apps?.length || 0 }} 个 app</span>
          </n-flex>
          <n-data-table
            :data="form.day.apps"
            :columns="appColumns"
            row-key="app_id"
            size="small"
            :pagination="false"
            :scroll-x="700"
          >
            <template #empty> 暂无 app，点击上方搜索添加 </template>
          </n-data-table>
          <n-button type="primary" class="mt-2" :loading="saving" @click="() => handleSave('day')">
            保存每日精选
          </n-button>
        </n-tab-pane>

        <!-- 每周精选 -->
        <n-tab-pane name="week" tab="每周精选 (Apps of the Week)">
          <n-flex align="center" class="mb-2" wrap>
            <n-select
              v-model:value="form.week._searchKeyword"
              remote
              clearable
              filterable
              :filter-option="false"
              :loading="form.week._searching"
              :options="
                form.week._searchResults?.map((r) => ({
                  value: r.app_id,
                  label: `${r.app_id} — ${r.name_zh || r.name_en}`,
                })) || []
              "
              placeholder="搜索应用并直接选择..."
              class="search-select"
              @search="(val) => handleSearch('week', val)"
              @update:value="(val) => handleAddApp('week', val)"
            />
            <n-tag v-if="form.week._customized" type="warning" size="small" :bordered="false">
              已自定义
            </n-tag>
            <span class="muted small">{{ form.week.apps?.length || 0 }} 个 app</span>
          </n-flex>
          <n-data-table
            :data="form.week.apps"
            :columns="appColumns"
            row-key="app_id"
            size="small"
            :pagination="false"
            :scroll-x="700"
          >
            <template #empty> 暂无 app，点击上方搜索添加 </template>
          </n-data-table>
          <n-button type="primary" class="mt-2" :loading="saving" @click="() => handleSave('week')">
            保存每周精选
          </n-button>
        </n-tab-pane>
      </n-tabs>
    </n-card>
  </div>
</template>

<script setup>
import { ref, reactive, h, onMounted } from 'vue';
import {
  NPageHeader,
  NCard,
  NTabs,
  NTabPane,
  NFlex,
  NTag,
  NSelect,
  NDataTable,
  NButton,
  NIcon,
  NPopconfirm,
  useMessage,
} from 'naive-ui';
import { ArrowUpOutlined, ArrowDownOutlined, DeleteOutlined } from '@ant-design/icons-vue';
import admin from '../api/admin';

const message = useMessage();

const loading = ref(false);
const saving = ref(false);
const activeTab = ref('day');

const appColumns = [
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
      return row.name_zh || row.name_en || '';
    },
  },
  {
    title: '简介',
    key: 'summary',
    ellipsis: { tooltip: true },
    render(row) {
      return row.summary_zh || row.summary_en || '';
    },
  },
  {
    title: '操作',
    key: 'actions',
    width: 200,
    render(row, rowIndex) {
      const list = form[activeTab.value].apps;
      return h('div', { class: 'action-cell' }, [
        h(
          NButton,
          {
            size: 'tiny',
            disabled: rowIndex === 0,
            onClick: () => moveApp(activeTab.value, rowIndex, -1),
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
            onClick: () => moveApp(activeTab.value, rowIndex, 1),
          },
          {
            icon: () => h(NIcon, null, { default: () => h(ArrowDownOutlined) }),
          }
        ),
        h(
          NPopconfirm,
          { onPositiveClick: () => removeApp(activeTab.value, rowIndex) },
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

const form = reactive({
  day: {
    apps: [],
    app_ids: null,
    _searchKeyword: '',
    _searchResults: [],
    _searching: false,
    _customized: false,
  },
  week: {
    apps: [],
    app_ids: null,
    _searchKeyword: '',
    _searchResults: [],
    _searching: false,
    _customized: false,
  },
});

async function loadLocalizations() {
  loading.value = true;
  try {
    const res = await admin.getAppPicksLocalized();
    if (res?.data) {
      res.data.forEach((item) => {
        if (form[item.pick_type]) {
          form[item.pick_type].apps = item.apps || [];
          form[item.pick_type].app_ids = item.app_ids || null;
          form[item.pick_type]._customized = !!(item.app_ids && item.app_ids.length > 0);
        }
      });
    }
  } catch (err) {
    console.log('[AppPicksLocalize] 加载数据失败:', err.message);
  } finally {
    loading.value = false;
  }
}

// 防抖搜索
const searchTimers = {};
async function handleSearch(pickType, keyword) {
  const item = form[pickType];
  if (!keyword || keyword.length < 1) {
    item._searchResults = [];
    return;
  }
  if (searchTimers[pickType]) {
    clearTimeout(searchTimers[pickType]);
  }
  searchTimers[pickType] = setTimeout(async () => {
    item._searching = true;
    try {
      const res = await admin.listApps({ keyword, pageSize: 20 });
      if (res?.data) {
        const existingIds = new Set(item.apps.map((a) => a.app_id));
        item._searchResults = (res.data?.list || []).filter((a) => !existingIds.has(a.app_id));
      }
    } catch (err) {
      console.log('搜索失败:', err.message);
    } finally {
      item._searching = false;
    }
  }, 300);
}

function handleAddApp(pickType, appId) {
  const item = form[pickType];
  if (!appId) return;
  if (item.apps.some((a) => a.app_id === appId)) {
    message.warning('该应用已在列表中');
    return;
  }
  const found = item._searchResults?.find((r) => r.app_id === appId);
  item.apps.push({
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

function removeApp(pickType, index) {
  form[pickType].apps.splice(index, 1);
  form[pickType]._customized = true;
}

function moveApp(pickType, index, delta) {
  const item = form[pickType];
  const newIndex = index + delta;
  if (newIndex < 0 || newIndex >= item.apps.length) return;
  const temp = item.apps[index];
  item.apps[index] = item.apps[newIndex];
  item.apps[newIndex] = temp;
  item._customized = true;
}

async function handleSave(pickType) {
  saving.value = true;
  try {
    const item = form[pickType];
    const data = {
      pick_type: pickType,
      title_zh: null,
      subtitle_zh: null,
      description_zh: null,
      app_ids: item._customized ? item.apps.map((a) => a.app_id) : null,
    };
    await admin.updateAppPicksLocalized(data);
    message.success(`${pickType === 'day' ? '每日' : '每周'}精选保存成功`);
  } catch (err) {
    message.error('保存失败: ' + err.message);
  } finally {
    saving.value = false;
  }
}

onMounted(() => {
  loadLocalizations();
});
</script>

<style scoped>
.app-picks-localize {
  padding: 24px;
}
.mt-card {
  margin-top: 16px;
}
.mb-2 {
  margin-bottom: 12px;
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
.search-select {
  width: 400px;
  max-width: 100%;
}
.action-cell {
  display: flex;
  align-items: center;
  gap: 4px;
}
</style>
