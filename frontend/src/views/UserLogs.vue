<template>
  <div class="user-logs">
    <!-- 搜索/筛选栏 -->
    <a-card :bordered="false" style="margin-bottom: 16px">
      <a-form layout="inline" :model="filters" @finish="loadLogs(1)">
        <a-row :gutter="[12, 12]" style="width: 100%">
          <a-col :xs="24" :sm="12" :md="6">
            <a-form-item label="关键词" style="width: 100%">
              <a-input
                v-model:value="filters.keyword"
                placeholder="搜索用户、操作、详情…"
                allow-clear
                style="width: 100%"
              />
            </a-form-item>
          </a-col>
          <a-col :xs="24" :sm="12" :md="5">
            <a-form-item label="操作类型" style="width: 100%">
              <a-auto-complete
                v-model:value="filters.action"
                :options="actionOptions"
                placeholder="全部操作"
                allow-clear
                style="width: 100%"
              />
            </a-form-item>
          </a-col>
          <a-col :xs="24" :sm="12" :md="7">
            <a-form-item label="时间范围" style="width: 100%">
              <a-range-picker
                v-model:value="dateRange"
                value-format="YYYY-MM-DD"
                style="width: 100%"
                :placeholder="['开始日期', '结束日期']"
              />
            </a-form-item>
          </a-col>
          <a-col :xs="24" :sm="12" :md="6">
            <a-space>
              <a-button type="primary" html-type="submit">查询</a-button>
              <a-button @click="handleReset">重置</a-button>
              <a-button @click="loadLogs(1)" :loading="loading" :icon="h(ReloadOutlined)" />
            </a-space>
          </a-col>
        </a-row>
      </a-form>
    </a-card>

    <!-- 数据表格 -->
    <a-card :bordered="false">
      <a-table
        :columns="columns"
        :data-source="logs"
        :loading="loading"
        row-key="id"
        size="middle"
        :pagination="{
          current: pagination.page,
          pageSize: pagination.pageSize,
          total: pagination.total,
          showSizeChanger: true,
          pageSizeOptions: ['20', '50', '100', '200'],
          showTotal: (total, range) => `${range[0]}-${range[1]} / 共 ${total} 条`,
        }"
        :scroll="{ x: 900, y: 'calc(100vh - 320px)' }"
        @change="handleTableChange"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'action'">
            <a-tag>{{ record.action }}</a-tag>
          </template>
          <template v-if="column.key === 'target'">
            <span v-if="record.target_type">
              <span class="target-type">{{ record.target_type }}</span>
              <span v-if="record.target_id" class="target-id">#{{ record.target_id }}</span>
            </span>
            <span v-else class="muted">-</span>
          </template>
          <template v-if="column.key === 'detail'">
            <span
              class="detail-text"
              :title="record.detail"
              @click="openDetail(record)"
            >
              {{ record.detail ? record.detail.substring(0, 60) + (record.detail.length > 60 ? '…' : '') : '-' }}
            </span>
          </template>
          <template v-if="column.key === 'ip'">
            <span
              v-if="record.ip"
              class="ip-addr"
              :title="`User-Agent: ${record.user_agent || 'N/A'}`"
            >{{ record.ip }}</span>
            <span v-else class="muted">-</span>
          </template>
          <template v-if="column.key === 'created_at'">
            <span class="log-time">{{ record.created_at }}</span>
          </template>
        </template>
      </a-table>
    </a-card>

    <!-- 详情 Drawer -->
    <a-drawer
      v-model:open="drawerVisible"
      title="操作日志详情"
      :width="560"
      placement="right"
    >
      <a-descriptions v-if="detailRecord" :column="1" bordered size="small">
        <a-descriptions-item label="ID">{{ detailRecord.id }}</a-descriptions-item>
        <a-descriptions-item label="用户">{{ detailRecord.username || '-' }}</a-descriptions-item>
        <a-descriptions-item label="操作">
          <a-tag>{{ detailRecord.action }}</a-tag>
        </a-descriptions-item>
        <a-descriptions-item label="目标类型">{{ detailRecord.target_type || '-' }}</a-descriptions-item>
        <a-descriptions-item label="目标 ID">{{ detailRecord.target_id || '-' }}</a-descriptions-item>
        <a-descriptions-item label="详情">
          <pre class="detail-pre">{{ detailRecord.detail || '-' }}</pre>
        </a-descriptions-item>
        <a-descriptions-item label="IP 地址">{{ detailRecord.ip || '-' }}</a-descriptions-item>
        <a-descriptions-item label="User-Agent">
          <div class="ua-wrap">{{ detailRecord.user_agent || '-' }}</div>
        </a-descriptions-item>
        <a-descriptions-item label="操作时间">{{ detailRecord.created_at }}</a-descriptions-item>
      </a-descriptions>
    </a-drawer>
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted, h } from 'vue';
import admin from '../api/admin';
import { message } from 'ant-design-vue';
import { ReloadOutlined } from '@ant-design/icons-vue';

const logs = ref([]);
const loading = ref(false);

const filters = reactive({
  keyword: '',
  action: '',
  startDate: '',
  endDate: '',
});

const dateRange = ref([]);

const pagination = reactive({
  page: 1,
  pageSize: 20,
  total: 0,
});

// 详情 Drawer
const drawerVisible = ref(false);
const detailRecord = ref(null);

// 自动完成的操作类型选项（从已加载的数据中提取）
const actionOptions = ref([]);

const columns = [
  { title: 'ID', dataIndex: 'id', key: 'id', width: 70, fixed: 'left' },
  { title: '用户', dataIndex: 'username', key: 'username', width: 130, ellipsis: true },
  { title: '操作', dataIndex: 'action', key: 'action', width: 120 },
  { title: '目标', key: 'target', width: 150, ellipsis: true },
  { title: '详情', key: 'detail', ellipsis: true, minWidth: 180 },
  { title: 'IP', key: 'ip', width: 140 },
  { title: '时间', dataIndex: 'created_at', key: 'created_at', width: 175, fixed: 'right' },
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
    const existing = new Set(actionOptions.value.map(o => o.value));
    for (const a of actions) {
      if (!existing.has(a)) {
        actionOptions.value.push({ value: a });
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

function handleTableChange(pag) {
  pagination.page = pag.current;
  pagination.pageSize = pag.pageSize;
  loadLogs(pag.current);
}

function handleReset() {
  filters.keyword = '';
  filters.action = '';
  filters.startDate = '';
  filters.endDate = '';
  dateRange.value = [];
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

/* 目标类型标签 */
.target-type {
  background: #f0f5ff;
  color: #2f54eb;
  padding: 1px 6px;
  border-radius: 3px;
  font-size: 12px;
}
.target-id {
  margin-left: 4px;
  color: #666;
  font-size: 12px;
}

/* 详情文本可点击 */
.detail-text {
  color: #333;
  cursor: pointer;
  transition: color 0.2s;
}
.detail-text:hover {
  color: #1890ff;
}

/* IP 地址 */
.ip-addr {
  cursor: default;
  font-family: monospace;
  font-size: 12px;
  color: #555;
}

/* 操作时间 */
.log-time {
  font-family: monospace;
  font-size: 12px;
  color: #888;
}

/* 详情 Drawer 内的 pre */
.detail-pre {
  background: #f5f5f5;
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
  color: #666;
}

.muted {
  color: #bfbfbf;
}

/* 表单内标签强制靠左 */
:deep(.ant-form-item) {
  margin-bottom: 0;
}
</style>
