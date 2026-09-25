<template>
  <div class="sync-log">
    <n-card>
      <template #header>
        <n-flex align="center">
          <n-icon :component="FileTextOutlined" />
          <span>同步日志</span>
        </n-flex>
      </template>
      <template #header-extra>
        <n-button @click="loadLogs" :loading="loading">
          <template #icon>
            <n-icon :component="ReloadOutlined" />
          </template>
          刷新
        </n-button>
      </template>

      <n-data-table
        :columns="columns"
        :data="logs"
        :loading="loading"
        :row-key="(row) => row.id"
        :pagination="pagination"
        @update:page="handlePageChange"
        @update:page-size="handlePageSizeChange"
        size="small"
        :scroll-x="760"
      />
    </n-card>
  </div>
</template>

<script setup>
import { ref, computed, h, onMounted } from 'vue';
import { NCard, NFlex, NButton, NIcon, NTag, NDataTable } from 'naive-ui';
import { FileTextOutlined, ReloadOutlined } from '@ant-design/icons-vue';
import admin from '../api/admin';

const loading = ref(false);
const logs = ref([]);
const total = ref(0);
const page = ref(1);
const pageSize = ref(20);

const columns = [
  { title: 'ID', key: 'id', width: 60, render: (row) => row.id },
  { title: '任务', key: 'task_name', width: 120, render: (row) => row.task_name },
  {
    title: '状态',
    key: 'status',
    width: 80,
    render: (row) =>
      h(
        NTag,
        { type: row.status === 'success' ? 'success' : 'error', size: 'small' },
        () => (row.status === 'success' ? '成功' : '失败')
      ),
  },
  {
    title: '信息',
    key: 'message',
    ellipsis: { tooltip: true },
    render: (row) =>
      h(
        'span',
        { style: row.status === 'failed' ? 'color: var(--danger)' : '' },
        row.message
      ),
  },
  { title: '耗时', key: 'duration', width: 80, render: (row) => (row.duration ? `${row.duration}s` : '-') },
  {
    title: '执行时间',
    key: 'created_at',
    width: 180,
    render: (row) => (row.created_at ? new Date(row.created_at).toLocaleString() : '-'),
  },
];

const pagination = computed(() => ({
  page: page.value,
  pageSize: pageSize.value,
  itemCount: total.value,
  prefix: ({ itemCount }) => `共 ${itemCount} 条`,
}));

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

function handlePageChange(p) {
  page.value = p;
  loadLogs();
}

function handlePageSizeChange(ps) {
  pageSize.value = ps;
  page.value = 1;
  loadLogs();
}

onMounted(() => {
  loadLogs();
});
</script>
