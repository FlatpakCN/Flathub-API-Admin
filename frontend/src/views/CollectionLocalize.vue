<template>
  <a-card :bordered="false">
    <a-tabs :active-key="activeType" @change="selectCollection">
      <a-tab-pane v-for="collection in collectionTypes" :key="collection.key" :tab="collection.label" />
    </a-tabs>

    <a-skeleton v-if="loading && !current" active />
    <a-alert v-else-if="loadError" type="error" show-icon message="加载收藏集失败" :description="loadError">
      <template #action><a-button size="small" @click="loadCollections">重试</a-button></template>
    </a-alert>
    <template v-else-if="current">
      <div class="admin-toolbar">
        <a-tag :color="current.app_ids ? 'blue' : undefined">{{ sourceLabel(current) }}</a-tag>
        <span v-if="current.synced_at">同步于 {{ new Date(current.synced_at).toLocaleString() }}</span>
        <span v-else-if="current.default_source === 'sync'">尚未同步</span>
        <span>{{ visibleApps.length }} 个可展示应用</span>
        <a-tag v-if="dirtyTypes.includes(activeType)" color="orange">有未保存更改</a-tag>
      </div>

      <div class="admin-toolbar">
        <AppPicker v-if="canEdit && canSearch" :key="activeType" :exclude="draftApps.map(app => app.app_id)"
          :disabled="saving" placeholder="搜索并添加应用" @select="addApp" />
        <a-select v-if="canEdit && omittedOptions.length" :value="undefined" :options="omittedOptions"
          :disabled="saving" aria-label="添加默认名单中的应用" placeholder="添加默认名单中的应用"
          class="default-app-picker" @select="restoreApp" />
        <a-button @click="previewOpen = true">预览名单</a-button>
      </div>

      <a-list item-layout="horizontal" :data-source="pageApps" row-key="app_id" :locale="{ emptyText: '当前名单为空' }">
        <template #header><strong>{{ dirtyTypes.includes(activeType) ? '待保存顺序' : '前台展示顺序' }}</strong></template>
        <template #renderItem="{ item, index }">
          <a-list-item class="admin-ordered-row">
            <span class="admin-position">{{ (currentPage - 1) * pageSize + index + 1 }}</span>
            <div class="admin-app-name">
              <strong>{{ item.name_zh || item.name_en || item.app_id }}</strong>
              <span class="admin-app-id">{{ item.app_id }}</span>
            </div>
            <div class="admin-row-meta">
              <a-tag>{{ defaultIds.has(item.app_id) ? defaultLabel(current.default_source) : '手动添加' }}</a-tag>
              <a-tag v-if="item.unavailable" color="red">前台不可用</a-tag>
            </div>
            <div v-if="canEdit" class="admin-row-actions">
              <a-button size="small" :disabled="saving || item.app_id === draftApps[0]?.app_id" aria-label="上移" @click="moveApp(item, -1)">上移</a-button>
              <a-button size="small" :disabled="saving || item.app_id === draftApps.at(-1)?.app_id" aria-label="下移" @click="moveApp(item, 1)">下移</a-button>
              <a-button size="small" type="link" :disabled="saving" @click="removeApp(item)">移出</a-button>
            </div>
          </a-list-item>
        </template>
      </a-list>

      <div class="admin-toolbar admin-list-footer">
        <a-pagination v-if="draftApps.length > pageSize" :current="currentPage" :total="draftApps.length"
          :page-size="pageSize" :show-size-changer="false" size="small" @change="setPage" />
        <template v-if="canEdit">
          <a-button v-if="draftIsCustom" :disabled="saving" @click="restoreDefaults">恢复默认名单</a-button>
          <a-button v-if="dirtyTypes.includes(activeType)" :disabled="saving" @click="discardCurrent">撤销修改</a-button>
          <a-button type="primary" :loading="saving" :disabled="!dirtyTypes.includes(activeType)" @click="save">保存收藏集</a-button>
        </template>
      </div>
    </template>

    <a-modal v-model:open="previewOpen" title="前台名单预览" :footer="null">
      <a-empty v-if="!visibleApps.length" description="当前没有可展示的应用" />
      <ol v-else class="admin-preview-list">
        <li v-for="app in visibleApps" :key="app.app_id">
          {{ app.name_zh || app.name_en || app.app_id }}
          <span class="admin-app-id">{{ app.app_id }}</span>
        </li>
      </ol>
    </a-modal>
  </a-card>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { message } from 'ant-design-vue';
import AppPicker from '../components/AppPicker.vue';
import { useUnsavedChanges } from '../composables/useUnsavedChanges';
import { hasAdminPermission } from '../store/adminSession';
import admin from '../api/admin';

const collectionTypes = [
  { key: 'popular', label: '热门应用' },
  { key: 'trending', label: '趋势应用' },
  { key: 'recently-added', label: '最新应用' },
  { key: 'recently-updated', label: '最近更新' },
  { key: 'mobile', label: '手机应用' },
  { key: 'domestic', label: '国产应用' },
  { key: 'recommended', label: '推荐应用' },
];
const route = useRoute();
const router = useRouter();
const pageSize = 20;
const savedCollections = ref({});
const drafts = reactive({});
const pages = reactive({});
const loading = ref(false);
const loadError = ref('');
const saving = ref(false);
const previewOpen = ref(false);
const canEdit = computed(() => hasAdminPermission('collection:edit'));
const canSearch = computed(() => hasAdminPermission('app:list'));
const activeType = computed(() => collectionTypes.some(({ key }) => key === route.query.tab) ? route.query.tab : 'popular');
const current = computed(() => savedCollections.value[activeType.value]);
const draft = computed(() => drafts[activeType.value]);
const draftApps = computed(() => draft.value?.apps || current.value?.apps || []);
const draftIsCustom = computed(() => draft.value ? draft.value.custom : Array.isArray(current.value?.app_ids));
const visibleApps = computed(() => draftApps.value.filter(app => !app.unavailable));
const defaultIds = computed(() => new Set(current.value?.cache_apps.map(app => app.app_id)));
const omittedOptions = computed(() => {
  const displayed = new Set(draftApps.value.map(app => app.app_id));
  return (current.value?.cache_apps || []).filter(app => !displayed.has(app.app_id)).map(app => ({
    value: app.app_id, label: app.name_zh || app.name_en || app.app_id,
  }));
});
const initialPage = parseInt(route.query.page, 10) || parseInt(route.query.cachePage, 10) ||
  parseInt(route.query.customPage, 10) || 1;
pages[activeType.value] = initialPage;
const currentPage = computed(() => Math.max(1, Math.min(
  pages[activeType.value] || 1, Math.ceil(draftApps.value.length / pageSize)
)));
const pageApps = computed(() => draftApps.value.slice((currentPage.value - 1) * pageSize, currentPage.value * pageSize));
const dirtyTypes = computed(() => Object.keys(drafts).filter(type => {
  const saved = savedCollections.value[type]?.app_ids ?? null;
  const pending = drafts[type].custom ? drafts[type].apps.map(app => app.app_id) : null;
  return JSON.stringify(saved) !== JSON.stringify(pending);
}));
const dirty = computed(() => dirtyTypes.value.length > 0 || saving.value);

useUnsavedChanges(dirty);

function defaultLabel(source) {
  return source === 'recommendations' ? '应用推荐标记' : source === 'none' ? '无默认名单' : '同步名单';
}

function sourceLabel(collection) {
  return Array.isArray(collection.app_ids) ? '当前生效：手动名单' : '当前生效：' + defaultLabel(collection.default_source);
}

async function loadCollections() {
  if (loading.value) return;
  loading.value = true;
  loadError.value = '';
  try {
    const { data } = await admin.getCollectionLocalized();
    savedCollections.value = Object.fromEntries(data.map(collection => [collection.collection_type, collection]));
  } catch (error) {
    loadError.value = error.message;
  } finally {
    loading.value = false;
  }
}

function selectCollection(type) {
  previewOpen.value = false;
  syncLocation(type, pages[type] || 1);
}

function syncLocation(type, page) {
  router.replace({ query: {
    ...(type === 'popular' ? {} : { tab: type }),
    ...(page > 1 ? { page } : {}),
  } });
}

function setPage(page) {
  pages[activeType.value] = page;
  syncLocation(activeType.value, page);
}

function setManual(apps) {
  drafts[activeType.value] = { custom: true, apps };
}

function addApp(app) {
  setManual([...draftApps.value, app]);
  setPage(Math.ceil(draftApps.value.length / pageSize));
}

function restoreApp(id) {
  const app = current.value.cache_apps.find(app => app.app_id === id);
  if (app) addApp(app);
}

function moveApp(app, offset) {
  const apps = [...draftApps.value];
  const from = apps.findIndex(item => item.app_id === app.app_id);
  const to = from + offset;
  if (from < 0 || to < 0 || to >= apps.length) return;
  [apps[from], apps[to]] = [apps[to], apps[from]];
  setManual(apps);
  setPage(Math.floor(to / pageSize) + 1);
}

function removeApp(app) {
  setManual(draftApps.value.filter(item => item.app_id !== app.app_id));
}

function restoreDefaults() {
  drafts[activeType.value] = { custom: false, apps: [...current.value.cache_apps] };
  setPage(1);
}

function discardCurrent() {
  delete drafts[activeType.value];
}

async function save() {
  const type = activeType.value;
  if (saving.value || !canEdit.value || !dirtyTypes.value.includes(type)) return;
  const { custom, apps } = drafts[type];
  const ids = custom ? apps.map(app => app.app_id) : null;
  saving.value = true;
  try {
    await admin.updateCollectionLocalized([{ collection_type: type, app_ids: ids }]);
    savedCollections.value[type] = { ...savedCollections.value[type], app_ids: ids, apps };
    delete drafts[type];
    message.success('收藏集已保存');
  } catch (error) {
    message.error(error.message || '保存收藏集失败');
  } finally {
    saving.value = false;
  }
}

onMounted(loadCollections);
</script>

<style scoped>
.default-app-picker { width: min(100%, 240px); }
</style>
