<template>
  <div class="sync-log">
    <a-card :bordered="false">
      <template #title>
        <a-space>
          <file-text-outlined />
          <span>同步日志</span>
        </a-space>
      </template>
      <template #extra>
        <a-button @click="loadLogs" :loading="loading">
          <reload-outlined /> 刷新
        </a-button>
      </template>

      <a-table
        :columns="columns"
        :data-source="logs"
        :loading="loading"
        row-key="id"
        table-layout="fixed"
        :pagination="{
          current: page,
          pageSize: pageSize,
          total,
          showTotal: (total) => `共 ${total} 条`,
        }"
        @change="handleTableChange"
        size="middle"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'status'">
            <a-tag :color="statuses[record.status]?.color">
              {{ statuses[record.status]?.text || record.status }}
            </a-tag>
          </template>
          <template v-if="column.key === 'duration'">
            {{ record.duration ? `${record.duration}s` : '-' }}
          </template>
          <template v-if="column.key === 'created_at'">
            {{ record.created_at ? new Date(record.created_at).toLocaleString() : '-' }}
          </template>
          <template v-if="column.key === 'message'">
            <div
              class="message-cell"
              :class="{
                'message-cell-expanded': expandedIds[record.id],
                'message-cell-failed': record.status === 'failed',
              }"
            >
              <span class="message-text">{{ record.message }}</span>
              <a
                v-if="isExpandable(record.message)"
                class="message-toggle"
                @click.stop="toggleExpand(record.id)"
              >
                {{ expandedIds[record.id] ? '收起' : '展开' }}
              </a>
            </div>
          </template>
        </template>
      </a-table>
    </a-card>
  </div>
</template>

<script setup>
import { ref, onMounted } from 'vue';
import admin from '../api/admin';
import { FileTextOutlined, ReloadOutlined } from '@ant-design/icons-vue';

const statuses = {
  success: { color: 'green', text: '成功' },
  partial: { color: 'orange', text: '部分失败' },
  failed: { color: 'red', text: '失败' },
  cancelled: { color: 'default', text: '已取消' },
};
const loading = ref(false);
const logs = ref([]);
const total = ref(0);
const page = ref(1);
const pageSize = ref(20);
// 超过该长度的日志信息折叠为单行，可点击展开/收起
const EXPAND_LENGTH = 50;
const expandedIds = ref({});

const columns = [
  { title: 'ID', dataIndex: 'id', key: 'id', width: 60 },
  { title: '任务', dataIndex: 'task_name', key: 'task_name', width: 120 },
  { title: '状态', key: 'status', width: 110 },
  { title: '信息', key: 'message' },
  { title: '耗时', key: 'duration', width: 80 },
  { title: '执行时间', key: 'created_at', width: 180 },
];

function isExpandable(message) {
  return typeof message === 'string' && message.length > EXPAND_LENGTH;
}

function toggleExpand(id) {
  expandedIds.value[id] = !expandedIds.value[id];
}

async function loadLogs() {
  loading.value = true;
  try {
    const res = await admin.getSyncLogs({ page: page.value, pageSize: pageSize.value });
    logs.value = res.data.list;
    total.value = res.data.total;
  } catch (err) {
    console.error('加载同步日志失败:', err.message);
  } finally {
    loading.value = false;
  }
}

function handleTableChange(pagination) {
  page.value = pagination.current;
  pageSize.value = pagination.pageSize;
  loadLogs();
}

onMounted(() => {
  loadLogs();
});
</script>

<style scoped>
.message-cell {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  min-width: 0;
}

.message-cell-failed {
  color: #ff4d4f;
}

.message-text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.message-cell-expanded .message-text {
  overflow: visible;
  white-space: pre-wrap;
  word-break: break-word;
}

.message-toggle {
  flex: none;
  white-space: nowrap;
}
</style>
