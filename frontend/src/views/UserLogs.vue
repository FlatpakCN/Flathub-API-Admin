<template>
  <div class="user-logs">
    <!-- 搜索/筛选栏 -->
    <n-card class="mb-card">
      <n-grid cols="1 s:2 m:4" responsive="screen" :x-gap="12" :y-gap="12">
        <n-gi>
          <n-form-item label="关键词" :show-feedback="false" class="filter-item">
            <n-input
              v-model:value="filters.keyword"
              placeholder="搜索用户、操作、详情…"
              clearable
              @keyup.enter="loadLogs(1)"
            />
          </n-form-item>
        </n-gi>
        <n-gi>
          <n-form-item label="操作类型" :show-feedback="false" class="filter-item">
            <n-auto-complete
              v-model:value="filters.action"
              :options="actionOptions"
              placeholder="全部操作"
              clearable
            />
          </n-form-item>
        </n-gi>
        <n-gi>
          <n-form-item label="时间范围" :show-feedback="false" class="filter-item">
            <n-date-picker
              v-model:formatted-value="dateRange"
              type="daterange"
              value-format="yyyy-MM-dd"
              clearable
              :start-placeholder="'开始日期'"
              :end-placeholder="'结束日期'"
              style="width: 100%"
            />
          </n-form-item>
        </n-gi>
        <n-gi>
          <n-form-item label=" " :show-feedback="false" class="filter-item">
            <n-flex>
              <n-button type="primary" @click="loadLogs(1)">查询</n-button>
              <n-button @click="handleReset">重置</n-button>
              <n-button :loading="loading" @click="loadLogs(1)">
                <template #icon>
                  <n-icon><reload-outlined /></n-icon>
                </template>
              </n-button>
            </n-flex>
          </n-form-item>
        </n-gi>
      </n-grid>
    </n-card>

    <!-- 数据表格 -->
    <n-card>
      <n-data-table
        :columns="columns"
        :data="logs"
        :loading="loading"
        row-key="id"
        size="small"
        :pagination="paginationProps"
        :scroll-x="900"
        :max-height="'calc(100vh - 320px)'"
        @update:page="handlePageChange"
        @update:page-size="handlePageSizeChange"
      />
    </n-card>

    <!-- 详情 Drawer -->
    <n-drawer v-model:show="drawerVisible" :width="560" placement="right">
      <n-drawer-content title="操作日志详情">
        <n-descriptions v-if="detailRecord" :column="1" bordered size="small" label-placement="left">
          <n-descriptions-item label="ID">{{ detailRecord.id }}</n-descriptions-item>
          <n-descriptions-item label="用户">{{ detailRecord.username || '-' }}</n-descriptions-item>
          <n-descriptions-item label="操作">
            <n-tag size="small" :bordered="false">{{ detailRecord.action }}</n-tag>
          </n-descriptions-item>
          <n-descriptions-item label="目标类型">{{ detailRecord.target_type || '-' }}</n-descriptions-item>
          <n-descriptions-item label="目标 ID">{{ detailRecord.target_id || '-' }}</n-descriptions-item>
          <n-descriptions-item label="详情">
            <pre class="detail-pre">{{ detailRecord.detail || '-' }}</pre>
          </n-descriptions-item>
          <n-descriptions-item label="IP 地址">{{ detailRecord.ip || '-' }}</n-descriptions-item>
          <n-descriptions-item label="User-Agent">
            <div class="ua-wrap">{{ detailRecord.user_agent || '-' }}</div>
          </n-descriptions-item>
          <n-descriptions-item label="操作时间">{{ detailRecord.created_at }}</n-descriptions-item>
        </n-descriptions>
      </n-drawer-content>
    </n-drawer>
  </div>
</template>

<script setup>
import { ref, reactive, computed, h, onMounted } from 'vue';
import {
  NCard,
  NGrid,
  NGi,
  NFormItem,
  NInput,
  NAutoComplete,
  NDatePicker,
  NFlex,
  NButton,
  NIcon,
  NDataTable,
  NDrawer,
  NDrawerContent,
  NDescriptions,
  NDescriptionsItem,
  NTag,
  useMessage,
} from 'naive-ui';
import { ReloadOutlined } from '@ant-design/icons-vue';
import admin from '../api/admin';

const message = useMessage();

const logs = ref([]);
const loading = ref(false);

const filters = reactive({
  keyword: '',
  action: '',
  startDate: '',
  endDate: '',
});

const dateRange = ref(null);

const pagination = reactive({
  page: 1,
  pageSize: 20,
  total: 0,
});

const paginationProps = computed(() => ({
  page: pagination.page,
  pageSize: pagination.pageSize,
  itemCount: pagination.total,
  showSizePicker: true,
  pageSizes: [20, 50, 100, 200],
  prefix: ({ itemCount }) => `共 ${itemCount} 条`,
}));

// 详情 Drawer
const drawerVisible = ref(false);
const detailRecord = ref(null);

// 自动完成的操作类型选项（从已加载的数据中提取）
const actionOptions = ref([]);

const columns = [
  { title: 'ID', key: 'id', width: 70, fixed: 'left' },
  { title: '用户', key: 'username', width: 130, ellipsis: { tooltip: true } },
  {
    title: '操作',
    key: 'action',
    width: 120,
    render(row) {
      return h(NTag, { size: 'small', bordered: false }, { default: () => row.action });
    },
  },
  {
    title: '目标',
    key: 'target',
    width: 150,
    ellipsis: { tooltip: true },
    render(row) {
      if (row.target_type) {
        return h('span', null, [
          h('span', { class: 'target-type' }, row.target_type),
          row.target_id ? h('span', { class: 'target-id' }, `#${row.target_id}`) : null,
        ]);
      }
      return h('span', { class: 'muted' }, '-');
    },
  },
  {
    title: '详情',
    key: 'detail',
    ellipsis: { tooltip: false },
    minWidth: 180,
    render(row) {
      return h(
        'span',
        {
          class: 'detail-text',
          title: row.detail,
          onClick: () => openDetail(row),
        },
        row.detail ? row.detail.substring(0, 60) + (row.detail.length > 60 ? '…' : '') : '-'
      );
    },
  },
  {
    title: 'IP',
    key: 'ip',
    width: 140,
    render(row) {
      if (row.ip) {
        return h(
          'span',
          {
            class: 'ip-addr',
            title: `User-Agent: ${row.user_agent || 'N/A'}`,
          },
          row.ip
        );
      }
      return h('span', { class: 'muted' }, '-');
    },
  },
  {
    title: '时间',
    key: 'created_at',
    width: 175,
    fixed: 'right',
    render(row) {
      return h('span', { class: 'log-time' }, row.created_at);
    },
  },
];

// 监听 dateRange 变化，同步到 filters
function syncDateRange() {
  if (dateRange.value && dateRange.value.length === 2) {
    filters.startDate = dateRange.value[0];
    filters.endDate = dateRange.value[1];
  } else {
    filters.startDate = '';
    filters.endDate = '';
  }
}

async function loadLogs(page) {
  syncDateRange();

  loading.value = true;
  try {
    const params = {
      page: page || pagination.page,
      pageSize: pagination.pageSize,
    };
    if (filters.keyword) params.keyword = filters.keyword.trim();
    if (filters.action) params.action = filters.action.trim();
    if (filters.startDate) params.startDate = filters.startDate;
    if (filters.endDate) params.endDate = filters.endDate;

    const res = await admin.listOperationLogs(params);
    const pageData = res.data || {};
    logs.value = pageData.list || [];

    // 提取所有 action 用于自动完成
    const actions = new Set();
    for (const log of logs.value) {
      if (log.action) actions.add(log.action);
    }
    // 保留已有选项并合并新出现的
    const existing = new Set(actionOptions.value.map((o) => o.value));
    for (const a of actions) {
      if (!existing.has(a)) {
        actionOptions.value.push({ label: a, value: a });
        existing.add(a);
      }
    }

    pagination.total = pageData.total || 0;
    pagination.page = pageData.page || page || 1;
    pagination.pageSize = pageData.pageSize || pagination.pageSize;
  } catch (err) {
    message.error('加载操作日志失败: ' + err.message);
  } finally {
    loading.value = false;
  }
}

function handlePageChange(page) {
  pagination.page = page;
  loadLogs(page);
}

function handlePageSizeChange(pageSize) {
  pagination.pageSize = pageSize;
  pagination.page = 1;
  loadLogs(1);
}

function handleReset() {
  filters.keyword = '';
  filters.action = '';
  filters.startDate = '';
  filters.endDate = '';
  dateRange.value = null;
  loadLogs(1);
}

function openDetail(record) {
  detailRecord.value = record;
  drawerVisible.value = true;
}

onMounted(() => loadLogs(1));
</script>

<style scoped>
.user-logs {
  height: 100%;
}
.mb-card {
  margin-bottom: 16px;
}
.filter-item {
  width: 100%;
}

/* 目标类型标签 */
.target-type {
  background: rgba(47, 84, 235, 0.12);
  color: var(--primary, #2f54eb);
  padding: 1px 6px;
  border-radius: 3px;
  font-size: 12px;
}
.target-id {
  margin-left: 4px;
  color: var(--text-2);
  font-size: 12px;
}

/* 详情文本可点击 */
.detail-text {
  color: var(--text-1);
  cursor: pointer;
  transition: color 0.2s;
}
.detail-text:hover {
  color: var(--primary, #1677ff);
}

/* IP 地址 */
.ip-addr {
  cursor: default;
  font-family: monospace;
  font-size: 12px;
  color: var(--text-2);
}

/* 操作时间 */
.log-time {
  font-family: monospace;
  font-size: 12px;
  color: var(--text-3);
}

/* 详情 Drawer 内的 pre */
.detail-pre {
  background: var(--page-bg);
  padding: 8px 12px;
  border-radius: 4px;
  font-size: 13px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-all;
  margin: 0;
  max-height: 200px;
  overflow-y: auto;
}

/* User-Agent 包装 */
.ua-wrap {
  max-height: 80px;
  overflow-y: auto;
  word-break: break-all;
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-2);
}

.muted {
  color: var(--text-3);
}
</style>
