<template>
  <div class="app-list">
    <!-- 筛选和操作栏 -->
    <a-card :bordered="false" style="margin-bottom: 16px">
      <!-- 筛选栏：flex 自动换行，避免下拉框被挤压截断 -->
      <div class="filter-bar">
        <a-select
          v-model:value="filterLocalized"
          placeholder="汉化状态"
          allow-clear
          class="filter-select"
          @change="handleSearch"
        >
          <a-select-option value="yes">已汉化</a-select-option>
          <a-select-option value="no">未汉化</a-select-option>
        </a-select>
        <a-select
          v-model:value="filterRecommended"
          placeholder="推荐筛选"
          allow-clear
          class="filter-select"
          @change="handleSearch"
        >
          <a-select-option value="true">已推荐</a-select-option>
          <a-select-option value="false">未推荐</a-select-option>
        </a-select>
        <a-select
          v-model:value="filterHidden"
          placeholder="隐藏筛选"
          allow-clear
          class="filter-select"
          @change="handleSearch"
        >
          <a-select-option value="yes">已隐藏</a-select-option>
          <a-select-option value="no">未隐藏</a-select-option>
        </a-select>
        <a-select
          v-model:value="filterNameLocalized"
          placeholder="名称汉化"
          allow-clear
          class="filter-select"
          @change="handleSearch"
        >
          <a-select-option value="yes">名称已汉化</a-select-option>
          <a-select-option value="no">名称未汉化</a-select-option>
        </a-select>
        <a-select
          v-model:value="filterLogo"
          placeholder="Logo筛选"
          allow-clear
          class="filter-select"
          @change="handleSearch"
        >
          <a-select-option value="yes">已有Logo</a-select-option>
          <a-select-option value="no">无Logo</a-select-option>
        </a-select>
        <a-select
          v-model:value="filterScreenshot"
          placeholder="截图筛选"
          allow-clear
          class="filter-select"
          @change="handleSearch"
        >
          <a-select-option value="has">已有截图</a-select-option>
          <a-select-option value="incomplete">截图不全</a-select-option>
        </a-select>
        <a-input-search
          v-model:value="searchKeyword"
          placeholder="搜索 app_id / 英文名 / 中文名"
          allow-clear
          class="filter-search"
          @search="handleSearch"
          @press-enter="handleSearch"
        />
        <a-space class="filter-actions">
          <a-button type="primary" @click="handleSearch">查询</a-button>
          <a-button @click="handleReset">重置</a-button>
        </a-space>
      </div>

      <!-- 第二行：批量操作按钮 -->
      <a-row :gutter="[12, 12]" align="middle" style="margin-top: 12px">
        <a-col :xs="24" :sm="24" :md="12">
          <a-space wrap>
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
            <a-button
              :disabled="selectedRowKeys.length === 0"
              class="btn-gold"
              @click="handleBatchToggleRecommended(true)"
            >
              ⭐ 批量推荐 ({{ selectedRowKeys.length }})
            </a-button>
            <a-button
              :disabled="selectedRowKeys.length === 0"
              @click="handleBatchToggleRecommended(false)"
            >
              取消推荐 ({{ selectedRowKeys.length }})
            </a-button>
            <a-button
              type="primary"
              ghost
              :disabled="selectedRowKeys.length === 0"
              @click="handleBatchAiTranslate"
            >
              🤖 批量生成 ({{ selectedRowKeys.length }})
            </a-button>
            <a-button
              type="primary"
              @click="handleTranslateAll"
            >
              🤖 翻译全部
            </a-button>
            <a-button @click="goTranslateLogs">
              📋 翻译日志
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
            <a-tag :color="record.name_zh || record.summary_zh || record.description_zh ? 'green' : 'orange'">
              {{ record.name_zh || record.summary_zh || record.description_zh ? '已汉化' : '未汉化' }}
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
                  <a-menu-item @click="openApiDetail(record.app_id)">
                    API
                  </a-menu-item>
                  <a-menu-item @click="openAppPage(record.app_id)">
                    查看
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

const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:3000';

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
const filterNameLocalized = ref(undefined);
const filterLogo = ref(undefined);
const filterScreenshot = ref(undefined);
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
  if (filterNameLocalized.value !== undefined) query.nameLocalized = filterNameLocalized.value;
  if (filterRecommended.value !== undefined) query.recommended = filterRecommended.value;
  if (filterHidden.value !== undefined) query.hidden = filterHidden.value;
  if (filterLogo.value !== undefined) query.hasLogo = filterLogo.value;
  if (filterScreenshot.value !== undefined) query.screenshotStatus = filterScreenshot.value;
  if (sortField.value) query.sortField = sortField.value;
  if (sortOrder.value) query.sortOrder = sortOrder.value;
  router.replace({ query });
}

// 从 URL 查询字符串恢复分页/筛选参数
// 注意：筛选值保持字符串原样（与 a-select-option 的 value 一致），
// 不要转换为 boolean，否则下拉框无法回显且后端 'yes'/'no' 匹配失效
function readParamsFromUrl() {
  const q = route.query;
  if (q.page) currentPage.value = Number(q.page);
  if (q.pageSize) pageSize.value = Number(q.pageSize);
  if (q.keyword) searchKeyword.value = q.keyword;
  if (q.localized) filterLocalized.value = q.localized;
  if (q.nameLocalized) filterNameLocalized.value = q.nameLocalized;
  if (q.recommended) filterRecommended.value = q.recommended;
  if (q.hidden) filterHidden.value = q.hidden;
  if (q.hasLogo) filterLogo.value = q.hasLogo;
  if (q.screenshotStatus) filterScreenshot.value = q.screenshotStatus;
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
  { title: '同步时间', dataIndex: 'synced_at', key: 'synced_at', sorter: true, width: 180 },
  { title: '操作', key: 'action' },
];

// 加载数据
function loadData() {
  const params = {
    page: currentPage.value,
    pageSize: pageSize.value,
    keyword: searchKeyword.value || undefined,
    localized: filterLocalized.value,
    nameLocalized: filterNameLocalized.value,
    recommended: filterRecommended.value,
    hidden: filterHidden.value,
    hasLogo: filterLogo.value,
    screenshotStatus: filterScreenshot.value,
    sortField: sortField.value,
    sortOrder: sortOrder.value,
  };
  appStore.fetchApps(params);
  syncParamsToUrl();
}

function handleSearch() {
  currentPage.value = 1;
  // 筛选后列表变化，清空行选择：避免批量重置/隐藏作用于已不可见的行
  selectedRowKeys.value = [];
  loadData();
}

function handleReset() {
  searchKeyword.value = '';
  filterLocalized.value = undefined;
  filterRecommended.value = undefined;
  filterHidden.value = undefined;
  filterNameLocalized.value = undefined;
  filterLogo.value = undefined;
  filterScreenshot.value = undefined;
  currentPage.value = 1;
  selectedRowKeys.value = [];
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

/** 跳转翻译日志页面（后台翻译任务进度查看） */
function goTranslateLogs() {
  router.push({ name: 'TranslateLog' });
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
     const count = selectedRowKeys.value.length;
     if (count === 0) return;
     Modal.confirm({
       title: '确认批量重置',
       content: `将清除 ${count} 个应用的所有汉化内容并恢复为官方原始数据，此操作不可撤销，是否继续？`,
       okText: '确认重置',
       okType: 'danger',
       cancelText: '取消',
       onOk: async () => {
         try {
           await admin.batchResetApps(selectedRowKeys.value);
           message.success(`已重置 ${count} 个应用`);
           selectedRowKeys.value = [];
           loadData();
           appStore.fetchStats();
         } catch (err) {
           message.error(err.message || '批量重置失败');
         }
       },
     });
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

 async function handleBatchToggleRecommended(recommended) {
    const count = selectedRowKeys.value.length;
    if (count === 0) return;
    Modal.confirm({
      title: recommended ? '确认批量推荐' : '确认取消推荐',
      content: recommended
        ? `将把 ${count} 个应用设为推荐应用（可在收藏集 recommended 列表中展示），是否继续？`
        : `将取消 ${count} 个应用的推荐标记，是否继续？`,
      okText: '确认',
      cancelText: '取消',
      onOk: async () => {
        try {
          await admin.batchToggleRecommended(selectedRowKeys.value, recommended);
          message.success(recommended ? `已推荐 ${count} 个应用` : `已取消推荐 ${count} 个应用`);
          selectedRowKeys.value = [];
          loadData();
          appStore.fetchStats();
        } catch (err) {
          message.error(err.message || '批量操作失败');
        }
      },
    });
  }

  async function handleBatchAiTranslate() {
    const count = selectedRowKeys.value.length;
    if (count === 0) return;
    Modal.confirm({
      title: '确认批量 AI 翻译',
      content: `将提交 ${count} 个应用的后台翻译任务（自动保存翻译结果），任务提交后即可离开本页，进度可在"翻译日志"页面查看。是否继续？`,
      okText: '提交任务',
      cancelText: '取消',
      onOk: async () => {
        try {
          const res = await admin.batchAiTranslate(selectedRowKeys.value);
          message.success(res.message || '翻译任务已提交，可到"翻译日志"页面查看进度');
          selectedRowKeys.value = [];
        } catch (err) {
          message.error(err.message || '提交批量翻译任务失败');
        }
      },
    });
  }

  // ===== 翻译全部（后台任务，进度在"翻译日志"页面查看） =====

  async function handleTranslateAll() {
    Modal.confirm({
      title: '确认翻译全部未汉化应用',
      content: '将提交后台翻译任务，对所有未汉化的应用执行 AI 翻译并自动保存（分批处理，失败自动单条重试）。任务提交后即可离开本页，进度可在"翻译日志"页面查看。是否继续？',
      okText: '提交任务',
      cancelText: '取消',
      onOk: async () => {
        try {
          const res = await admin.startAllAiTranslate();
          message.success(res.message || '翻译任务已提交，可到"翻译日志"页面查看进度');
        } catch (err) {
          message.error(err.message || '提交翻译任务失败');
        }
      },
    });
  }

/** 公开 API：新窗口查看应用原始 JSON 详情（api.flatpak.cn 前缀） */
function openApiDetail(appId) {
  window.open(`https://api.flatpak.cn/api/v2/appstream/${encodeURIComponent(appId)}`, '_blank');
}

/** Apps 站：新窗口打开应用详情页 */
function openAppPage(appId) {
  window.open(`https://apps.flatpak.cn/app/${encodeURIComponent(appId)}`, '_blank');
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
.filter-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: center;
}
.filter-select {
  width: 148px;
  flex: 0 0 auto;
}
.filter-search {
  flex: 1 1 240px;
  min-width: 220px;
  max-width: 420px;
}
.filter-actions {
  margin-left: auto;
}
.btn-green {
 background-color: #52c41a;
 border-color: #52c41a;
 color: #fff;
}
.btn-gold {
 background-color: #faad14;
 border-color: #faad14;
 color: #fff;
}
.btn-gold:hover,
.btn-gold:focus {
 background-color: #ffc53d;
 border-color: #ffc53d;
 color: #fff;
}
.btn-gold:active {
 background-color: #ad6804;
 border-color: #ad6804;
 color: #fff;
}
.btn-gold:disabled {
 background-color: #f5f5f5;
 border-color: #d9d9d9;
 color: #bfbfbf;
 cursor: not-allowed;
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
