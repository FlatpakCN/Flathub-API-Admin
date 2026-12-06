<template>
  <a-card :bordered="false">
    <a-tabs v-model:active-key="activeType">
      <a-tab-pane v-for="type in types" :key="type.key" :tab="type.label" />
    </a-tabs>

    <div class="admin-toolbar">
      <a-input v-model:value="current.keyword" placeholder="搜索原文或中文名称" allow-clear class="meta-search"
        aria-label="搜索原文或中文名称" />
      <a-select v-model:value="current.localized" aria-label="本地化状态" :options="localizationOptions" />
      <a-button :loading="current.loading" @click="loadData(activeType)">刷新</a-button>
    </div>
    <div v-if="current.loaded" class="admin-toolbar meta-count" role="status">
      <span>{{ current.syncedAt ? '同步于 ' + new Date(current.syncedAt).toLocaleString() : '尚未同步' }}</span>
      <span>显示 {{ items.length }} / {{ current.total }} 条</span>
    </div>

    <a-alert v-if="current.error" show-icon type="error" message="加载数据失败" :description="current.error">
      <template #action><a-button size="small" @click="loadData(activeType)">重试</a-button></template>
    </a-alert>
    <a-table v-else :key="activeType" :columns="columns" :data-source="items" :row-key="recordKey"
      :pagination="pagination" :loading="current.loading" :scroll="{ x: 580 }" size="middle"
      :locale="{ emptyText: current.keyword || current.localized !== 'all' ? '没有符合筛选条件的数据' : '暂无数据' }"
      @change="setPage">
      <template #bodyCell="{ column, record }">
        <template v-if="column.key === 'original'">{{ recordKey(record) }}</template>
        <template v-else-if="column.key === 'name_zh'">
          <a-button v-if="canEdit" type="link" class="meta-name" :disabled="current.loading" @click="openEdit(record)">
            {{ record.name_zh || '设置中文名' }}
          </a-button>
          <span v-else>{{ record.name_zh || '未本地化' }}</span>
        </template>
        <template v-else-if="column.key === 'actions'">
          <a-button type="link" @click="openAssociatedApps(record)">查看关联应用</a-button>
        </template>
      </template>
    </a-table>

    <a-modal v-model:open="editorOpen" title="编辑中文名称" :confirm-loading="saving"
      :ok-button-props="{ disabled: !nameZh.trim() || nameZh.trim() === target?.nameZh }"
      :cancel-button-props="{ disabled: saving }" :closable="!saving" :mask-closable="false" @ok="saveName(false)">
      <a-form layout="vertical" :disabled="saving">
        <a-form-item label="原文"><span class="admin-app-id">{{ target?.key }}</span></a-form-item>
        <a-form-item label="中文名称">
          <a-input v-model:value="nameZh" placeholder="请输入中文名称" allow-clear @press-enter="saveName(false)" />
        </a-form-item>
        <a-popconfirm v-if="target?.nameZh" title="确定移除该中文名称？" @confirm="saveName(true)">
          <a-button danger type="link" class="meta-name">移除中文名</a-button>
        </a-popconfirm>
      </a-form>
    </a-modal>

    <a-drawer v-model:open="associatedOpen" :width="'min(720px, 100vw)'" :title="'关联应用 · ' + associated?.key">
      <a-alert v-if="associatedError" show-icon type="error" message="加载关联应用失败" :description="associatedError">
        <template #action><a-button size="small" @click="loadAssociatedApps">重试</a-button></template>
      </a-alert>
      <a-table v-else :columns="associatedColumns" :data-source="associatedRows" row-key="app_id"
        :pagination="associatedPagination" :loading="associatedLoading" :scroll="{ x: 400 }" size="middle"
        @change="changeAssociatedPage">
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'name'">
            <router-link :to="{ name: 'AppEdit', params: { appId: record.app_id } }">{{ record.name_zh || record.name_en || record.app_id }}</router-link>
            <span class="admin-app-id">{{ record.app_id }}</span>
          </template>
          <template v-else-if="column.key === 'summary'">{{ record.summary_zh || record.summary_en }}</template>
        </template>
      </a-table>
    </a-drawer>
  </a-card>
</template>

<script setup>
import { computed, reactive, ref, watch } from 'vue';
import { message } from 'ant-design-vue';
import admin from '../api/admin';
import { hasAdminPermission } from '../store/adminSession';

const types = [
  { key: 'categories', label: '分类' },
  { key: 'keywords', label: '关键词' },
  { key: 'developers', label: '开发者' },
];
const localizationOptions = [
  { label: '全部本地化状态', value: 'all' },
  { label: '已本地化', value: 'localized' },
  { label: '未本地化', value: 'original' },
];
const activeType = ref('categories');
const states = reactive(Object.fromEntries(types.map(({ key }) => [key, {
  keyword: '', localized: 'all', page: 1, pageSize: 50, rows: [], total: 0, syncedAt: null,
  loading: false, loaded: false, error: '',
}])));
const canEdit = computed(() => hasAdminPermission('app:localize'));
const current = computed(() => states[activeType.value]);
const columns = computed(() => [
  { title: types.find(({ key }) => key === activeType.value).label, key: 'original', ellipsis: true },
  { title: '中文名称', key: 'name_zh', width: 180 },
  ...(activeType.value === 'keywords' ? [{ title: '应用数', dataIndex: 'count', width: 90 }] : []),
  { title: '关联应用', key: 'actions', width: 130 },
]);
const items = computed(() => {
  const { rows, keyword, localized } = current.value;
  const search = keyword.trim().toLowerCase();
  return rows.filter(row =>
    (localized === 'all' || Boolean(row.name_zh) === (localized === 'localized')) &&
    (!search || [recordKey(row), row.name_zh].some(value => value?.toLowerCase().includes(search)))
  );
});
const pagination = computed(() => ({
  current: current.value.page,
  pageSize: current.value.pageSize,
  total: items.value.length,
  showSizeChanger: true,
  showTotal: total => `共 ${total} 条`,
}));

function recordKey(row) {
  return row.name || row.keyword;
}

async function loadData(type) {
  const state = states[type];
  if (state.loading) return;
  state.loading = true;
  state.error = '';
  try {
    const { data } = await admin.getApiCache(type);
    state.rows = data.data || [];
    state.total = data.total ?? state.rows.length;
    state.syncedAt = data.syncedAt;
    state.loaded = true;
  } catch (error) {
    state.error = error.message;
  } finally {
    state.loading = false;
  }
}

function setPage(pager) {
  current.value.page = pager.current;
  current.value.pageSize = pager.pageSize;
}

watch(activeType, type => {
  if (!states[type].loaded && !states[type].error) loadData(type);
}, { immediate: true });
for (const state of Object.values(states)) {
  watch(() => [state.keyword, state.localized], () => { state.page = 1; });
}

const editorOpen = ref(false);
const target = ref(null);
const nameZh = ref('');
const saving = ref(false);

function openEdit(record) {
  target.value = { type: activeType.value, key: recordKey(record), nameZh: record.name_zh || '' };
  nameZh.value = target.value.nameZh;
  editorOpen.value = true;
}

async function saveName(remove) {
  if (!canEdit.value || saving.value || !target.value) return;
  const { type, key, nameZh: original } = target.value;
  const value = nameZh.value.trim();
  if (!remove && (!value || value === original)) return;
  saving.value = true;
  try {
    if (remove) await admin.deleteMetaLocalized({ type, key });
    else await admin.updateMetaLocalized({ type, key, name_zh: value });
    const state = states[type];
    state.rows = state.rows.map(row => recordKey(row) === key ? { ...row, name_zh: remove ? null : value } : row);
    editorOpen.value = false;
    message.success(remove ? '已移除中文名' : '中文名称已保存');
  } catch (error) {
    message.error(error.message || '保存失败');
  } finally {
    saving.value = false;
  }
}

const associatedOpen = ref(false);
const associated = ref(null);
const associatedRows = ref([]);
const associatedLoading = ref(false);
const associatedError = ref('');
const associatedPager = reactive({ current: 1, pageSize: 20, total: 0 });
const associatedPagination = computed(() => ({
  ...associatedPager, showSizeChanger: true, showTotal: total => `共 ${total} 个应用`,
}));
const associatedColumns = [
  { title: '应用', key: 'name', width: 210 },
  { title: '简介', key: 'summary', ellipsis: true },
];
let drawerRequest = 0;

function openAssociatedApps(record) {
  associated.value = { type: activeType.value, key: recordKey(record) };
  associatedRows.value = [];
  Object.assign(associatedPager, { current: 1, total: 0 });
  associatedOpen.value = true;
  loadAssociatedApps();
}

async function loadAssociatedApps() {
  if (!associated.value) return;
  const request = ++drawerRequest;
  associatedLoading.value = true;
  associatedError.value = '';
  try {
    const { data } = await admin.getMetaAssociatedApps({
      ...associated.value, page: associatedPager.current, pageSize: associatedPager.pageSize,
    });
    if (request !== drawerRequest) return;
    associatedRows.value = data?.list || [];
    associatedPager.total = data?.total || 0;
  } catch (error) {
    if (request === drawerRequest) associatedError.value = error.message;
  } finally {
    if (request === drawerRequest) associatedLoading.value = false;
  }
}

function changeAssociatedPage(pager) {
  Object.assign(associatedPager, { current: pager.current, pageSize: pager.pageSize });
  loadAssociatedApps();
}

watch(associatedOpen, open => { if (!open) drawerRequest++; });
</script>

<style scoped>
.meta-search { width: min(100%, 300px); }
.meta-count { color: #595959; }
.meta-name { max-width: 100%; height: auto; padding-inline: 0; white-space: normal; text-align: start; }
</style>
