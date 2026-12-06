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
            <span :style="{ color: record.status === 'failed' ? '#ff4d4f' : undefined }">
              {{ record.message }}
            </span>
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

const columns = [
  { title: 'ID', dataIndex: 'id', key: 'id', width: 60 },
  { title: '任务', dataIndex: 'task_name', key: 'task_name', width: 120 },
  { title: '状态', key: 'status', width: 110 },
  { title: '信息', key: 'message', ellipsis: true },
  { title: '耗时', key: 'duration', width: 80 },
  { title: '执行时间', key: 'created_at', width: 180 },
];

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
