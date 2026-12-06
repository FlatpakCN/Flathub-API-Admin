<template>
  <a-card :bordered="false">
    <a-tabs v-model:active-key="activeType">
      <a-tab-pane key="day" tab="每日精选" />
      <a-tab-pane key="week" tab="每周精选" />
    </a-tabs>

    <a-skeleton v-if="loading" active />
    <a-alert v-else-if="loadError" show-icon type="error" message="加载精选应用失败" :description="loadError">
      <template #action><a-button size="small" @click="loadPicks">重试</a-button></template>
    </a-alert>
    <template v-else-if="current">
      <div class="admin-toolbar">
        <a-tag :color="current.app_ids ? 'blue' : undefined">{{ current.app_ids ? '当前生效：手动设置' : '当前生效：同步默认' }}</a-tag>
        <span>{{ current.synced_at ? '同步于 ' + new Date(current.synced_at).toLocaleString() : '尚未同步' }}</span>
        <a-tag v-if="dirtyTypes.includes(activeType)" color="orange">有未保存更改</a-tag>
      </div>

      <div class="admin-toolbar">
        <a-button v-if="canEdit && canSearch && activeType === 'day' && !showPicker"
          :disabled="saving" @click="showPicker = true">{{ apps.length ? '更换应用' : '选择应用' }}</a-button>
        <AppPicker v-if="canEdit && canSearch && (activeType === 'week' || showPicker)" :key="activeType"
          :exclude="apps.map(app => app.app_id)" :disabled="saving"
          :placeholder="activeType === 'day' ? '搜索应用并替换' : '搜索并添加应用'" @select="addApp" />
        <a-button @click="previewOpen = true">预览精选</a-button>
      </div>

      <template v-if="activeType === 'day'">
        <a-card v-if="apps.length" size="small" class="daily-pick-card">
          <a-space direction="vertical" size="small">
            <strong class="pick-name">{{ apps[0].name_zh || apps[0].name_en || apps[0].app_id }}</strong>
            <span class="admin-app-id">{{ apps[0].app_id }}</span>
            <span v-if="apps[0].summary_zh || apps[0].summary_en">{{ apps[0].summary_zh || apps[0].summary_en }}</span>
            <a-tag v-if="apps[0].unavailable" color="red">前台不可用</a-tag>
          </a-space>
        </a-card>
        <a-empty v-else description="暂无每日精选" />
      </template>

      <a-list v-else item-layout="horizontal" :data-source="apps" row-key="app_id" :locale="{ emptyText: '暂无每周精选' }">
        <template #header><strong>{{ dirtyTypes.includes(activeType) ? '待保存顺序' : '前台展示顺序' }}</strong></template>
        <template #renderItem="{ item, index }">
          <a-list-item class="admin-ordered-row">
            <span class="admin-position">{{ index + 1 }}</span>
            <div class="admin-app-name">
              <strong>{{ item.name_zh || item.name_en || item.app_id }}</strong>
              <span class="admin-app-id">{{ item.app_id }}</span>
            </div>
            <div class="admin-row-meta"><a-tag v-if="item.unavailable" color="red">前台不可用</a-tag></div>
            <div v-if="canEdit" class="admin-row-actions">
              <a-button size="small" :disabled="saving || index === 0" @click="moveApp(index, -1)">上移</a-button>
              <a-button size="small" :disabled="saving || index === apps.length - 1" @click="moveApp(index, 1)">下移</a-button>
              <a-button size="small" type="link" :disabled="saving" @click="removeApp(item)">移除</a-button>
            </div>
          </a-list-item>
        </template>
      </a-list>

      <a-alert v-if="canEdit && activeDraft?.custom && (!apps.length || hasUnavailable)" type="warning" show-icon
        class="pick-warning" :message="hasUnavailable ? '请移除或更换前台不可用的应用' : '请选择至少一个应用，或恢复同步默认'" />
      <div v-if="canEdit" class="admin-toolbar admin-list-footer">
        <a-button v-if="activeDraft?.custom ?? Boolean(current.app_ids)" :disabled="saving" @click="restoreDefaults">恢复同步默认</a-button>
        <a-button v-if="dirtyTypes.includes(activeType)" :disabled="saving" @click="discardCurrent">撤销修改</a-button>
        <a-button type="primary" :loading="saving" :disabled="!canSave" @click="save">
          {{ activeType === 'day' ? '保存每日精选' : '保存每周精选' }}
        </a-button>
      </div>
    </template>

    <a-modal v-model:open="previewOpen" title="前台精选预览" :footer="null">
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
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { message } from 'ant-design-vue';
import admin from '../api/admin';
import AppPicker from '../components/AppPicker.vue';
import { useUnsavedChanges } from '../composables/useUnsavedChanges';
import { hasAdminPermission } from '../store/adminSession';

const activeType = ref('day');
const savedPicks = ref({});
const drafts = reactive({});
const loading = ref(false);
const saving = ref(false);
const loadError = ref('');
const showPicker = ref(false);
const previewOpen = ref(false);
const canEdit = computed(() => hasAdminPermission('apppicks:edit'));
const canSearch = computed(() => hasAdminPermission('app:list'));
const current = computed(() => savedPicks.value[activeType.value]);
const activeDraft = computed(() => drafts[activeType.value]);
const apps = computed(() => activeDraft.value?.apps || current.value?.apps || []);
const visibleApps = computed(() => apps.value.filter(app => !app.unavailable));
const hasUnavailable = computed(() => apps.value.some(app => app.unavailable));
const dirtyTypes = computed(() => Object.keys(drafts).filter(type => {
  const saved = savedPicks.value[type]?.app_ids ?? null;
  const pending = drafts[type].custom ? drafts[type].apps.map(app => app.app_id) : null;
  return JSON.stringify(saved) !== JSON.stringify(pending);
}));
const dirty = computed(() => dirtyTypes.value.length > 0 || saving.value);
const canSave = computed(() => dirtyTypes.value.includes(activeType.value) &&
  (!activeDraft.value?.custom || (apps.value.length > 0 && !hasUnavailable.value)));

useUnsavedChanges(dirty);
watch(activeType, () => {
  showPicker.value = false;
  previewOpen.value = false;
});

async function loadPicks() {
  if (loading.value) return;
  loading.value = true;
  loadError.value = '';
  try {
    const { data } = await admin.getAppPicksLocalized();
    savedPicks.value = Object.fromEntries(data.map(pick => [pick.pick_type, pick]));
  } catch (error) {
    loadError.value = error.message;
  } finally {
    loading.value = false;
  }
}

function setManual(items) {
  drafts[activeType.value] = { custom: true, apps: items };
}

function addApp(app) {
  setManual(activeType.value === 'day' ? [app] : [...apps.value, app]);
  showPicker.value = false;
}

function moveApp(index, delta) {
  const items = [...apps.value];
  const target = index + delta;
  if (target < 0 || target >= items.length) return;
  [items[index], items[target]] = [items[target], items[index]];
  setManual(items);
}

function removeApp(app) {
  setManual(apps.value.filter(item => item.app_id !== app.app_id));
}

function restoreDefaults() {
  drafts[activeType.value] = { custom: false, apps: current.value.default_apps || [] };
}

function discardCurrent() {
  delete drafts[activeType.value];
}

async function save() {
  if (!canEdit.value || !canSave.value || saving.value) return;
  const type = activeType.value;
  const draft = drafts[type];
  const ids = draft.custom ? draft.apps.map(app => app.app_id) : null;
  saving.value = true;
  try {
    await admin.updateAppPicksLocalized({ pick_type: type, app_ids: ids });
    savedPicks.value[type] = { ...savedPicks.value[type], app_ids: ids, apps: draft.apps };
    delete drafts[type];
    message.success(type === 'day' ? '每日精选已保存' : '每周精选已保存');
  } catch (error) {
    message.error(error.message || '保存精选应用失败');
  } finally {
    saving.value = false;
  }
}

onMounted(loadPicks);
</script>

<style scoped>
.daily-pick-card { max-width: 600px; overflow-wrap: anywhere; }
.pick-name { font-size: 18px; }
.pick-warning { margin-top: 16px; }
</style>
