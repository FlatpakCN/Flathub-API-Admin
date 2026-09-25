<template>
  <div class="app-picks-localize">
    <a-page-header title="精选 App 列表管理" sub-title="自定义每日/每周精选中的 app" />

    <a-card :bordered="false">
      <a-tabs v-model:activeKey="activeTab">
        <!-- 每日精选 -->
        <a-tab-pane key="day" tab="每日精选 (App of the Day)">
          <a-space style="margin-bottom: 12px">
            <a-select
              v-model:value="form.day._searchKeyword"
              show-search
              :filter-option="false"
              :loading="form.day._searching"
              :not-found-content="undefined"
              :options="form.day._searchResults?.map(r => ({ value: r.app_id, label: `${r.app_id} — ${r.name_zh || r.name_en}` })) || []"
              placeholder="搜索应用并直接选择..."
              style="width: 400px"
              @search="(val) => handleSearch('day', val)"
              @change="(val) => handleAddApp('day', val)"
            />
            <a-tag v-if="form.day._customized" color="orange">已自定义</a-tag>
            <span style="color: #999; font-size: 13px">{{ form.day.apps?.length || 0 }} 个 app</span>
          </a-space>
          <a-table
            :dataSource="form.day.apps"
            :columns="appColumns"
            rowKey="app_id"
            size="small"
            :pagination="false"
            :locale="{ emptyText: '暂无 app，点击上方搜索添加' }"
          >
            <template #bodyCell="{ column, record, index }">
              <template v-if="column.key === 'index'">{{ index + 1 }}</template>
              <template v-if="column.key === 'name'">{{ record.name_zh || record.name_en || '' }}</template>
              <template v-if="column.key === 'summary'">{{ record.summary_zh || record.summary_en || '' }}</template>
              <template v-if="column.key === 'actions'">
                <a-space>
                  <a-button size="small" :disabled="index === 0" @click="moveApp('day', index, -1)">
                    <arrow-up-outlined />
                  </a-button>
                  <a-button size="small" :disabled="index === form.day.apps.length - 1" @click="moveApp('day', index, 1)">
                    <arrow-down-outlined />
                  </a-button>
                  <a-popconfirm title="确定移除此应用？" @confirm="removeApp('day', index)">
                    <a-button size="small" danger>
                      <delete-outlined />
                    </a-button>
                  </a-popconfirm>
                </a-space>
              </template>
            </template>
          </a-table>
          <a-button type="primary" @click="() => handleSave('day')" :loading="saving" style="margin-top: 16px">
            保存每日精选
          </a-button>
        </a-tab-pane>

        <!-- 每周精选 -->
        <a-tab-pane key="week" tab="每周精选 (Apps of the Week)">
          <a-space style="margin-bottom: 12px">
            <a-select
              v-model:value="form.week._searchKeyword"
              show-search
              :filter-option="false"
              :loading="form.week._searching"
              :not-found-content="undefined"
              :options="form.week._searchResults?.map(r => ({ value: r.app_id, label: `${r.app_id} — ${r.name_zh || r.name_en}` })) || []"
              placeholder="搜索应用并直接选择..."
              style="width: 400px"
              @search="(val) => handleSearch('week', val)"
              @change="(val) => handleAddApp('week', val)"
            />
            <a-tag v-if="form.week._customized" color="orange">已自定义</a-tag>
            <span style="color: #999; font-size: 13px">{{ form.week.apps?.length || 0 }} 个 app</span>
          </a-space>
          <a-table
            :dataSource="form.week.apps"
            :columns="appColumns"
            rowKey="app_id"
            size="small"
            :pagination="false"
            :locale="{ emptyText: '暂无 app，点击上方搜索添加' }"
          >
            <template #bodyCell="{ column, record, index }">
              <template v-if="column.key === 'index'">{{ index + 1 }}</template>
              <template v-if="column.key === 'name'">{{ record.name_zh || record.name_en || '' }}</template>
              <template v-if="column.key === 'summary'">{{ record.summary_zh || record.summary_en || '' }}</template>
              <template v-if="column.key === 'actions'">
                <a-space>
                  <a-button size="small" :disabled="index === 0" @click="moveApp('week', index, -1)">
                    <arrow-up-outlined />
                  </a-button>
                  <a-button size="small" :disabled="index === form.week.apps.length - 1" @click="moveApp('week', index, 1)">
                    <arrow-down-outlined />
                  </a-button>
                  <a-popconfirm title="确定移除此应用？" @confirm="removeApp('week', index)">
                    <a-button size="small" danger>
                      <delete-outlined />
                    </a-button>
                  </a-popconfirm>
                </a-space>
              </template>
            </template>
          </a-table>
          <a-button type="primary" @click="() => handleSave('week')" :loading="saving" style="margin-top: 16px">
            保存每周精选
          </a-button>
        </a-tab-pane>
      </a-tabs>
    </a-card>
  </div>
</template>

<script setup>
import { ref, reactive, onMounted } from 'vue';
import { message } from 'ant-design-vue';
import { ArrowUpOutlined, ArrowDownOutlined, DeleteOutlined } from '@ant-design/icons-vue';
import admin from '../api/admin';

const loading = ref(false);
const saving = ref(false);
const activeTab = ref('day');

const appColumns = [
  { title: '#', dataIndex: 'index', key: 'index', width: 50 },
  { title: 'App ID', dataIndex: 'app_id', key: 'app_id', width: 180 },
  { title: '名称', key: 'name', ellipsis: true },
  { title: '简介', key: 'summary', ellipsis: true },
  { title: '操作', dataIndex: 'actions', key: 'actions', width: 200 },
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
      res.data.forEach(item => {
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
        const existingIds = new Set(item.apps.map(a => a.app_id));
        item._searchResults = (res.data?.list || []).filter(a => !existingIds.has(a.app_id));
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
  if (item.apps.some(a => a.app_id === appId)) {
    message.warning('该应用已在列表中');
    return;
  }
  const found = item._searchResults?.find(r => r.app_id === appId);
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
      app_ids: item._customized ? item.apps.map(a => a.app_id) : null,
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
</style>
