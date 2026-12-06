<template>
  <div class="app-picker">
    <a-select
      v-model:search-value="searchText"
      :value="undefined"
      :filter-option="false"
      :virtual="false"
      :options="options"
      :loading="loading"
      :disabled="disabled"
      :placeholder="placeholder"
      :aria-label="placeholder"
      show-search
      @search="search"
      @select="select"
    >
      <template #notFoundContent>
        <a-spin v-if="loading" size="small" />
        <span v-else-if="error">搜索失败，请重试</span>
        <span v-else>{{ searchText.trim() ? '没有符合条件的应用' : '输入关键词搜索' }}</span>
      </template>
    </a-select>
    <a-button v-if="error" size="small" @click="search(searchText)">重试</a-button>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, ref } from 'vue';
import admin from '../api/admin';

const props = defineProps({
  exclude: { type: Array, default: () => [] },
  disabled: Boolean,
  placeholder: { type: String, default: '搜索 App ID 或应用名称' },
});
const emit = defineEmits(['select']);

const searchText = ref('');
const results = ref([]);
const loading = ref(false);
const error = ref(false);
let timer;
let request = 0;

const options = computed(() => {
  const excluded = new Set(props.exclude);
  return results.value.filter(app => !app.is_hidden && !excluded.has(app.app_id)).map(app => ({
    value: app.app_id,
    label: `${app.name_zh || app.name_en || app.app_id} · ${app.app_id}`,
  }));
});

function search(text) {
  searchText.value = text;
  const keyword = text.trim();
  const version = ++request;
  clearTimeout(timer);
  results.value = [];
  error.value = false;
  loading.value = Boolean(keyword);
  if (!keyword) return;
  timer = setTimeout(async () => {
    try {
      const { data } = await admin.listApps({ keyword, pageSize: 20, dataFilter: 'public' });
      if (version === request) results.value = data?.list || [];
    } catch {
      if (version === request) error.value = true;
    } finally {
      if (version === request) loading.value = false;
    }
  }, 250);
}

function select(id) {
  const app = results.value.find(app => app.app_id === id);
  if (app) emit('select', app);
  search('');
}

onBeforeUnmount(() => {
  clearTimeout(timer);
  request++;
});
</script>

<style scoped>
.app-picker {
  display: flex;
  align-items: center;
  gap: 8px;
  width: min(100%, 420px);
  min-width: 0;
}
.app-picker .ant-select { width: 100%; min-width: 0; }
</style>
