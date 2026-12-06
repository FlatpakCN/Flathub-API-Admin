<template>
  <div class="user-collection-manage">
    <a-card :bordered="false">
      <div class="admin-toolbar">
        <a-input-search v-model:value="searchKeyword" placeholder="搜索名称、说明或作者" enter-button="查询"
          allow-clear class="collection-search" aria-label="搜索应用集" @search="search" />
        <a-button v-if="keyword" @click="search('')">清除筛选</a-button>
        <a-button :loading="loading" @click="load">刷新</a-button>
      </div>

      <a-alert v-if="loadError" show-icon type="error" message="加载应用集失败" :description="loadError">
        <template #action><a-button size="small" @click="load">重试</a-button></template>
      </a-alert>
      <a-table v-else :columns="columns" :data-source="collections" :loading="loading" :pagination="pagination"
        row-key="id" size="middle" :scroll="{ x: 680 }" @change="changePage"
        :locale="{ emptyText: keyword ? '没有符合筛选条件的应用集' : '暂无应用集' }">
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'name'">
            <a-button type="link" class="collection-name" @click="openCollection(record)">{{ record.name }}</a-button>
            <div v-if="record.description" class="collection-description">{{ record.description }}</div>
          </template>
          <template v-else-if="column.key === 'owner'">
            {{ record.owner?.displayName || record.owner?.username || '—' }}
            <span v-if="record.owner?.username && record.owner?.displayName !== record.owner.username"
              class="admin-app-id">@{{ record.owner.username }}</span>
          </template>
          <template v-else-if="column.key === 'appCount'">{{ record.appCount }} 个应用</template>
          <template v-else-if="column.key === 'updatedAt'">{{ formatTime(record.updatedAt) }}</template>
          <template v-else-if="column.key === 'action'">
            <a-space wrap>
              <a-button type="link" size="small" @click="openCollection(record)">查看详情</a-button>
              <a-button v-if="canDelete" type="link" size="small" danger :loading="deleting.has(record.id)"
                @click="confirmDelete(record)">删除</a-button>
            </a-space>
          </template>
        </template>
      </a-table>
    </a-card>

    <a-drawer v-model:open="detailOpen" :width="'min(660px, 100vw)'" :title="detail?.name || '应用集详情'">
      <template v-if="detail">
        <div class="admin-toolbar">
          <span>{{ detail.owner?.displayName || detail.owner?.username }}</span>
          <span>更新于 {{ formatTime(detail.updatedAt) }}</span>
          <a-button :href="frontUrl(detail.id)" target="_blank" rel="noopener noreferrer">前台查看</a-button>
        </div>
        <p v-if="detail.description" class="detail-description">{{ detail.description }}</p>
        <a-alert v-if="detailError" show-icon type="error" message="加载成员应用失败" :description="detailError">
          <template #action><a-button size="small" @click="loadDetail">重试</a-button></template>
        </a-alert>
        <a-list v-else item-layout="horizontal" :data-source="members" :loading="detailLoading"
          :pagination="members.length > 20 ? { pageSize: 20, size: 'small' } : false"
          :locale="{ emptyText: '暂无前台可见应用' }">
          <template #header><strong>{{ members.length }} 个前台可见应用</strong></template>
          <template #renderItem="{ item }">
            <a-list-item>
              <a-list-item-meta>
                <template #title>{{ item.name || item.app_id }}</template>
                <template #description>
                  <span class="admin-app-id">{{ item.app_id }}</span>
                  <span>{{ item.summary }}</span>
                </template>
              </a-list-item-meta>
            </a-list-item>
          </template>
        </a-list>
      </template>
    </a-drawer>
  </div>
</template>

<script setup>
import { computed, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { message, Modal } from 'ant-design-vue';
import admin from '../api/admin.js';
import { hasAdminPermission } from '../store/adminSession';

const route = useRoute();
const router = useRouter();
const searchKeyword = ref('');
const keyword = computed(() => typeof route.query.keyword === 'string' ? route.query.keyword : '');
const page = computed(() => Math.max(1, parseInt(route.query.page, 10) || 1));
const pageSize = computed(() => Math.min(100, Math.max(1, parseInt(route.query.pageSize, 10) || 20)));
const canDelete = computed(() => hasAdminPermission('collection:edit'));
const collections = ref([]);
const total = ref(0);
const loading = ref(false);
const loadError = ref('');
const deleting = reactive(new Set());
let listRequest = 0;

const pagination = computed(() => ({
  current: page.value, pageSize: pageSize.value, total: total.value,
  showSizeChanger: true, showTotal: count => `共 ${count} 个应用集`,
}));

const columns = computed(() => [
  { title: '应用集', key: 'name' },
  { title: '作者', key: 'owner', width: 115 },
  { title: '成员数', key: 'appCount', width: 90 },
  { title: '更新时间', key: 'updatedAt', width: 155 },
  { title: '操作', key: 'action', width: canDelete.value ? 145 : 100 },
]);

function formatTime(time) {
  return time ? new Date(time).toLocaleString() : '—';
}

function frontUrl(id) {
  return `https://apps.flatpak.cn/collections/${encodeURIComponent(id)}`;
}

async function load() {
  const request = ++listRequest;
  loading.value = true;
  loadError.value = '';
  try {
    const { data } = await admin.listUserCollections({
      keyword: keyword.value || undefined, page: page.value, pageSize: pageSize.value,
    });
    if (request !== listRequest) return;
    total.value = data?.total || 0;
    const maxPage = Math.max(1, Math.ceil(total.value / pageSize.value));
    if (page.value > maxPage) {
      await updateQuery(keyword.value, maxPage, pageSize.value);
      return;
    }
    collections.value = data?.list || [];
  } catch (error) {
    if (request === listRequest) loadError.value = error.message;
  } finally {
    if (request === listRequest) loading.value = false;
  }
}

function updateQuery(search, nextPage, size) {
  return router.replace({ query: {
    ...(search ? { keyword: search } : {}),
    ...(nextPage > 1 ? { page: nextPage } : {}),
    ...(size !== 20 ? { pageSize: size } : {}),
  } });
}

function search(text) {
  const value = text.trim();
  searchKeyword.value = value;
  if (keyword.value === value && page.value === 1) load();
  else updateQuery(value, 1, pageSize.value);
}

function changePage(pager) {
  updateQuery(keyword.value, pager.pageSize === pageSize.value ? pager.current : 1, pager.pageSize);
}

watch(keyword, value => { searchKeyword.value = value; }, { immediate: true });
watch([keyword, page, pageSize], load, { immediate: true });

const detail = ref(null);
const detailOpen = ref(false);
const members = ref([]);
const detailLoading = ref(false);
const detailError = ref('');
let detailRequest = 0;

function openCollection(record) {
  detail.value = record;
  members.value = [];
  detailOpen.value = true;
  loadDetail();
}

async function loadDetail() {
  const request = ++detailRequest;
  detailLoading.value = true;
  detailError.value = '';
  try {
    const { data } = await admin.getUserCollectionApps(detail.value.id);
    if (request === detailRequest) members.value = data.list || [];
  } catch (error) {
    if (request === detailRequest) detailError.value = error.message;
  } finally {
    if (request === detailRequest) detailLoading.value = false;
  }
}

watch(detailOpen, open => { if (!open) detailRequest++; });

function confirmDelete(record) {
  if (!canDelete.value || deleting.has(record.id)) return;
  Modal.confirm({
    title: `删除「${record.name}」？`,
    content: `将移除该应用集及其中 ${record.appCount} 条应用引用。应用本身仍可使用。`,
    okText: '确认删除',
    okType: 'danger',
    cancelText: '取消',
    async onOk() {
      if (deleting.has(record.id)) return;
      deleting.add(record.id);
      try {
        await admin.deleteUserCollection(record.id);
        if (detail.value?.id === record.id) detailOpen.value = false;
        message.success('应用集已删除');
        await load();
      } catch (error) {
        message.error(error.message || '删除应用集失败');
      } finally {
        deleting.delete(record.id);
      }
    },
  });
}
</script>

<style scoped>
.collection-search { width: min(100%, 360px); }
.collection-name { height: auto; padding-inline: 0; text-align: start; white-space: normal; }
.collection-description { color: #595959; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
.detail-description { white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
