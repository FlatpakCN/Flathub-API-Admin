<template>
  <div class="app-list">
    <!-- 筛选和操作栏 -->
    <a-card :bordered="false" style="margin-bottom: 16px">
      <!-- 第一行：筛选下拉框、搜索框和操作按钮 -->
      <a-row :gutter="[12, 12]" align="middle">
        <a-col :xs="12" :sm="6" :md="2">
          <a-select
            v-model:value="filterLocalized"
            placeholder="汉化状态"
            allow-clear
            style="width: 100%"
            @change="handleSearch"
          >
            <a-select-option value="yes">已汉化</a-select-option>
            <a-select-option value="no">未汉化</a-select-option>
          </a-select>
        </a-col>
        <a-col :xs="12" :sm="6" :md="2">
          <a-select
            v-model:value="filterRecommended"
            placeholder="推荐筛选"
            allow-clear
            style="width: 100%"
            @change="handleSearch"
          >
            <a-select-option value="true">已推荐</a-select-option>
            <a-select-option value="false">未推荐</a-select-option>
          </a-select>
        </a-col>
        <a-col :xs="12" :sm="6" :md="2">
          <a-select
            v-model:value="filterHidden"
            placeholder="隐藏筛选"
            allow-clear
            style="width: 100%"
            @change="handleSearch"
          >
            <a-select-option value="yes">已隐藏</a-select-option>
            <a-select-option value="no">未隐藏</a-select-option>
          </a-select>
        </a-col>
        <a-col :xs="24" :sm="12" :md="6">
          <a-input-search
            v-model:value="searchKeyword"
            placeholder="搜索 app_id / 英文名 / 中文名"
            allow-clear
            @search="handleSearch"
            @press-enter="handleSearch"
          />
        </a-col>
        <a-col :xs="12" :sm="6" :md="4">
          <a-space>
            <a-button type="primary" @click="handleSearch">查询</a-button>
            <a-button @click="handleReset">重置</a-button>
          </a-space>
        </a-col>
      </a-row>

      <!-- 第二行：批量操作按钮 -->
      <a-row :gutter="[12, 12]" align="middle" style="margin-top: 12px">
        <a-col :xs="24" :sm="12" :md="6">
          <a-space>
            <a-button
              danger
              :disabled="selectedRowKeys.length === 0"
              @click="handleBatchReset"
            >
              批量重置 ({{ selectedRowKeys.length }})
            </a-button>
            <a-button
              class="btn-orange"
              :disabled="selectedRowKeys.length === 0"
              @click="handleBatchToggleHidden(true)"
            >
              批量隐藏 ({{ selectedRowKeys.length }})
            </a-button>
            <a-button
              type="primary"
              :disabled="selectedRowKeys.length === 0"
              class="btn-green"
              @click="handleBatchToggleHidden(false)"
            >
              批量显示 ({{ selectedRowKeys.length }})
            </a-button>
          </a-space>
        </a-col>
      </a-row>
    </a-card>

    <!-- 数据表格 -->
    <a-card :bordered="false">
      <a-table
        :columns="columns"
        :data-source="appStore.apps"
        :loading="appStore.loading"
        :pagination="pagination"
        row-key="app_id"
        :row-selection="{
          selectedRowKeys: selectedRowKeys,
          onChange: (keys) => { selectedRowKeys = keys; },
        }"
        @change="handleTableChange"
        size="middle"
        :scroll="{ x: 1400 }"
      >
        <!-- 汉化状态 -->
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'localized_status'">
            <a-tag :color="record.name_zh ? 'green' : 'orange'">
              {{ record.name_zh ? '已汉化' : '未汉化' }}
            </a-tag>
          </template>
          <!-- 名称：优先本地化名称，无则使用同步数据 -->
          <template v-if="column.key === 'name'">
            <span
              v-if="record.name_zh && record.name_zh !== record.name_en"
              :title="record.name_en"
              style="color: #52c41a;"
            >
              {{ record.name_zh }}
              <span style="color: #999; font-size: 11px; margin-left: 4px;">({{ record.name_en }})</span>
            </span>
            <span v-else :title="record.name_zh || record.name_en || ''">
              {{ record.name_zh || record.name_en || '-' }}
            </span>
          </template>
          <!-- LOGO -->
          <template v-if="column.key === 'logo'">
            <img
              v-if="record.icon"
              :src="resolveUrl(record.icon)"
              alt="logo"
              style="width: 32px; height: 32px; object-fit: contain; border-radius: 4px;"
              @error="(e) => e.target.style.display = 'none'"
            />
            <span v-else style="color: #999; font-size: 12px">-</span>
          </template>
          <!-- 推荐 -->
          <template v-if="column.key === 'is_recommended'">
            <a-tag :color="record.is_recommended ? 'gold' : 'default'">
              {{ record.is_recommended ? '推荐' : '-' }}
            </a-tag>
          </template>
          <!-- 隐藏 -->
          <template v-if="column.key === 'is_hidden'">
            <a-tag :color="record.is_hidden ? 'red' : 'default'">
              {{ record.is_hidden ? '已隐藏' : '-' }}
            </a-tag>
          </template>
          <!-- 同步时间 -->
          <template v-if="column.key === 'synced_at'">
            {{ record.synced_at ? new Date(record.synced_at).toLocaleString() : '-' }}
          </template>
          <!-- 操作 -->
          <template v-if="column.key === 'action'">
            <a-dropdown>
              <a-button type="primary" size="small">
                操作
                <down-outlined />
              </a-button>
              <template #overlay>
                <a-menu>
                  <a-menu-item @click="editApp(record.app_id)">
                    编辑
                  </a-menu-item>
                  <a-menu-divider />
                  <a-menu-item @click="confirmReset(record.app_id)">
                    <span style="color: #faad14">重置</span>
                  </a-menu-item>
                  <a-menu-divider />
                  <a-menu-item @click="confirmToggleHidden(record)">
                    <span :style="{ color: record.is_hidden ? '#52c41a' : '#ff4d4f' }">
                      {{ record.is_hidden ? '显示' : '隐藏' }}
                    </span>
                  </a-menu-item>
                  <a-menu-divider />
                  <a-menu-item @click="viewDetail(record.app_id)">
                    详情
                  </a-menu-item>
                </a-menu>
              </template>
            </a-dropdown>
          </template>
        </template>
      </a-table>
    </a-card>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import { useAppStore } from '../store/app';
import admin from '../api/admin';
import { message, Modal } from 'ant-design-vue';
import { DownOutlined } from '@ant-design/icons-vue';

const API_BASE = 'http://localhost:3000'; // 后端地址，生产需从配置获取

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

// 搜索筛选
const searchKeyword = ref('');
const filterLocalized = ref(undefined);
const filterRecommended = ref(undefined);
const filterHidden = ref(undefined);
const selectedRowKeys = ref([]);

// 当前页码 & 排序
const currentPage = ref(1);
const pageSize = ref(20);
const sortField = ref(undefined);
const sortOrder = ref(undefined);

const pagination = computed(() => ({
  current: currentPage.value,
  pageSize: pageSize.value,
  total: appStore.total,
  showSizeChanger: true,
  showTotal: (total) => `共 ${total} 条`,
}));

// 同步分页/筛选参数到 URL 查询字符串
function syncParamsToUrl() {
  const query = {};
  if (currentPage.value > 1) query.page = currentPage.value;
  if (pageSize.value !== 20) query.pageSize = pageSize.value;
  if (searchKeyword.value) query.keyword = searchKeyword.value;
  if (filterLocalized.value !== undefined) query.localized = filterLocalized.value;
  if (filterRecommended.value !== undefined) query.recommended = filterRecommended.value;
  if (filterHidden.value !== undefined) query.hidden = filterHidden.value;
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
  if (q.localized !== undefined) filterLocalized.value = q.localized === 'true' ? true : q.localized === 'false' ? false : undefined;
  if (q.recommended !== undefined) filterRecommended.value = q.recommended === 'true' ? true : q.recommended === 'false' ? false : undefined;
  if (q.hidden !== undefined) filterHidden.value = q.hidden === 'true' ? true : q.hidden === 'false' ? false : undefined;
  if (q.sortField) sortField.value = q.sortField;
  if (q.sortOrder) sortOrder.value = q.sortOrder;
}

const columns = [
  { title: 'LOGO', key: 'logo', width: 60, align: 'center' },
  { title: 'App ID', dataIndex: 'app_id', key: 'app_id', sorter: true, width: 280, ellipsis: true },
  { title: '名称', key: 'name', ellipsis: true },
  { title: '汉化状态', key: 'localized_status', width: 100 },
  { title: '推荐', key: 'is_recommended', width: 80, align: 'center' },
  { title: '隐藏', key: 'is_hidden', width: 80, align: 'center' },
  { title: '同步时间', key: 'synced_at', sorter: true, width: 180 },
  { title: '操作', key: 'action' },
];

// 加载数据
function loadData() {
  const params = {
    page: currentPage.value,
    pageSize: pageSize.value,
    keyword: searchKeyword.value || undefined,
    localized: filterLocalized.value,
    recommended: filterRecommended.value,
    hidden: filterHidden.value,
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
  filterLocalized.value = undefined;
  filterRecommended.value = undefined;
  filterHidden.value = undefined;
  currentPage.value = 1;
  loadData();
}

function handleTableChange(pagination, _filters, sorter) {
  currentPage.value = pagination.current;
  pageSize.value = pagination.pageSize;
  if (sorter.field) {
    sortField.value = sorter.field;
    sortOrder.value = sorter.order;
  } else {
    sortField.value = undefined;
    sortOrder.value = undefined;
  }
  loadData();
}

function editApp(appId) {
  router.push({ name: 'AppEdit', params: { appId } });
}

function confirmReset(appId) {
  Modal.confirm({
    title: '确定要重置为原始数据吗？',
    content: '此操作将清除该应用的所有汉化内容，恢复为原始数据。',
    okText: '确认重置',
    okType: 'danger',
    cancelText: '取消',
    onOk: () => resetApp(appId),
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
  Modal.confirm({
    title: record.is_hidden ? '确定要显示此应用吗？' : '确定要隐藏此应用吗？',
    content: record.is_hidden ? '' : '隐藏后用户无法在 API 中找到此应用。',
    okText: '确认',
    cancelText: '取消',
    onOk: () => toggleHidden(record),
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

function viewDetail(appId) {
  window.open(`/api/v2/appstream/${encodeURIComponent(appId)}`, '_blank');
}

async function toggleHidden(record) {
   try {
     // 修正逻辑：record.is_hidden 是当前值，切换时需取反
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
</script>

<style scoped>
.btn-green {
 background-color: #52c41a;
 border-color: #52c41a;
 color: #fff;
}
.btn-green:hover,
.btn-green:focus {
 background-color: #73d13d;
 border-color: #73d13d;
 color: #fff;
}
.btn-green:active {
 background-color: #2b8a13;
 border-color: #2b8a13;
 color: #fff;
}
.btn-green:disabled {
 background-color: #f5f5f5;
 border-color: #d9d9d9;
 color: #bfbfbf;
 cursor: not-allowed;
}
.btn-orange {
 background-color: #faad14;
 border-color: #faad14;
 color: #fff;
}
.btn-orange:hover,
.btn-orange:focus {
 background-color: #ffc53d;
 border-color: #ffc53d;
 color: #fff;
}
.btn-orange:active {
 background-color: #ad6804;
 border-color: #ad6804;
 color: #fff;
}
.btn-orange:disabled {
 background-color: #f5f5f5;
 border-color: #d9d9d9;
 color: #bfbfbf;
 cursor: not-allowed;
}
</style>
