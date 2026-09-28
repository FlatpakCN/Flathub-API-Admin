<template>
  <div class="translate-log">
    <a-card :bordered="false">
      <template #title>
        <a-space>
          <robot-outlined />
          <span>翻译日志</span>
          <a-tag v-if="runningCount > 0" color="processing">运行中 {{ runningCount }}</a-tag>
        </a-space>
      </template>
      <template #extra>
        <a-space>
          <a-switch
            v-model:checked="autoRefresh"
            checked-children="自动刷新"
            un-checked-children="自动刷新"
          />
          <a-button @click="loadJobs" :loading="loading">
            <reload-outlined /> 刷新
          </a-button>
        </a-space>
      </template>

      <a-alert
        style="margin-bottom: 12px"
        type="info"
        show-icon
        message="后台翻译任务（应用列表「批量生成 / 翻译全部」与流水线自动翻译）的进度在此查看；任务在服务端后台执行，可关闭本页面。"
      />

      <a-table
        :columns="columns"
        :data-source="jobs"
        :loading="loading"
        row-key="job_id"
        :pagination="{
          current: page,
          pageSize: pageSize,
          total,
          showTotal: (t) => `共 ${t} 条`,
        }"
        @change="handleTableChange"
        size="middle"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'job_id'">
            <a-typography-text code style="font-size: 12px">{{ record.job_id }}</a-typography-text>
          </template>
          <template v-if="column.key === 'source'">
            <a-tag :color="sourceMeta[record.source]?.color || 'default'">
              {{ sourceMeta[record.source]?.label || record.source }}
            </a-tag>
          </template>
          <template v-if="column.key === 'status'">
            <a-tag :color="statusMeta[record.status]?.color || 'default'">
              {{ statusMeta[record.status]?.label || record.status }}
            </a-tag>
          </template>
          <template v-if="column.key === 'progress'">
            <div style="min-width: 140px">
              <a-progress
                :percent="percentOf(record)"
                :status="record.status === 'failed' ? 'exception' : record.status === 'completed' ? 'success' : 'active'"
                size="small"
              />
              <span style="color: #999; font-size: 12px">
                {{ record.processed }}/{{ record.total }}
                <span style="color: #52c41a; margin-left: 6px">成 {{ record.success_count }}</span>
                <span v-if="record.error_count > 0" style="color: #ff4d4f; margin-left: 6px">败 {{ record.error_count }}</span>
              </span>
            </div>
          </template>
          <template v-if="column.key === 'created_at'">
            {{ formatTime(record.created_at) }}
          </template>
          <template v-if="column.key === 'finished_at'">
            {{ formatTime(record.finished_at) }}
          </template>
          <template v-if="column.key === 'action'">
            <a-space>
              <a-button size="small" @click="showDetail(record.job_id)">详情</a-button>
              <a-button
                v-if="record.status === 'pending' || record.status === 'running'"
                size="small"
                danger
                @click="handleCancel(record.job_id)"
              >
                取消
              </a-button>
            </a-space>
          </template>
        </template>
      </a-table>
    </a-card>

    <!-- 任务详情弹窗 -->
    <a-modal
      v-model:open="detailVisible"
      :title="`翻译任务详情 ${detail?.jobId || ''}`"
      width="720px"
      :footer="null"
    >
      <a-descriptions :column="2" size="small" bordered style="margin-bottom: 12px">
        <a-descriptions-item label="来源">{{ sourceMeta[detail?.source]?.label || detail?.source }}</a-descriptions-item>
        <a-descriptions-item label="状态">{{ statusMeta[detail?.status]?.label || detail?.status }}</a-descriptions-item>
        <a-descriptions-item label="总数">{{ detail?.total }}</a-descriptions-item>
        <a-descriptions-item label="进度">{{ detail?.processed }}（{{ detail?.percent }}%）</a-descriptions-item>
        <a-descriptions-item label="成功">{{ detail?.successCount }}</a-descriptions-item>
        <a-descriptions-item label="失败">{{ detail?.errorCount }}</a-descriptions-item>
        <a-descriptions-item label="创建时间" :span="2">{{ formatTime(detail?.createdAt) }}</a-descriptions-item>
        <a-descriptions-item label="完成时间" :span="2">{{ formatTime(detail?.finishedAt) }}</a-descriptions-item>
        <a-descriptions-item label="备注" :span="2">{{ detail?.message || '-' }}</a-descriptions-item>
      </a-descriptions>

      <template v-if="detailErrors.length > 0">
        <a-divider style="font-size: 13px">失败明细（前 {{ detailErrors.length }} 条）</a-divider>
        <div class="error-list">
          <div v-for="(e, i) in detailErrors" :key="i" class="error-item">
            <a-typography-text code style="font-size: 12px">{{ e.app_id }}</a-typography-text>
            <div style="color: #ff4d4f; font-size: 12px; margin-top: 2px">{{ e.message }}</div>
          </div>
        </div>
      </template>
      <a-empty v-else-if="detail && detail.errorCount > 0" description="错误明细未落库" />
    </a-modal>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, onUnmounted } from 'vue';
import admin from '../api/admin';
import { message, Modal } from 'ant-design-vue';
import { RobotOutlined, ReloadOutlined } from '@ant-design/icons-vue';

const loading = ref(false);
const jobs = ref([]);
const total = ref(0);
const page = ref(1);
const pageSize = ref(20);
const autoRefresh = ref(true);
let refreshTimer = null;

const detailVisible = ref(false);
const detail = ref(null);

// 来源展示
const sourceMeta = {
  'admin-batch': { label: '后台批量翻译', color: 'blue' },
  'admin-all': { label: '翻译全部', color: 'geekblue' },
  pipeline: { label: '流水线自动翻译', color: 'purple' },
};

// 状态展示
const statusMeta = {
  pending: { label: '排队中', color: 'default' },
  running: { label: '运行中', color: 'processing' },
  completed: { label: '已完成', color: 'success' },
  cancelled: { label: '已取消', color: 'warning' },
  failed: { label: '失败/中断', color: 'error' },
};

const columns = [
  { title: '任务 ID', key: 'job_id', width: 200, ellipsis: true },
  { title: '来源', key: 'source', width: 130 },
  { title: '状态', key: 'status', width: 100 },
  { title: '进度', key: 'progress', width: 200 },
  { title: '创建时间', key: 'created_at', width: 170 },
  { title: '完成时间', key: 'finished_at', width: 170 },
  { title: '操作', key: 'action', width: 140 },
];

const runningCount = computed(() =>
  jobs.value.filter(j => j.status === 'pending' || j.status === 'running').length
);

const detailErrors = computed(() => (Array.isArray(detail.value?.errors) ? detail.value.errors : []));

function percentOf(record) {
  return record.total > 0 ? Math.round((record.processed / record.total) * 100) : 0;
}

function formatTime(t) {
  return t ? new Date(t).toLocaleString() : '-';
}

async function loadJobs() {
  loading.value = true;
  try {
    const res = await admin.listTranslateJobs({ page: page.value, pageSize: pageSize.value });
    jobs.value = res.data.list || [];
    total.value = res.data.total || 0;
  } catch (err) {
    console.error('加载翻译任务列表失败:', err.message);
  } finally {
    loading.value = false;
  }
}

function handleTableChange(pagination) {
  page.value = pagination.current;
  pageSize.value = pagination.pageSize;
  loadJobs();
}

async function showDetail(jobId) {
  try {
    const res = await admin.getTranslateJob(jobId);
    detail.value = res.data;
    detailVisible.value = true;
  } catch (err) {
    message.error(err.message || '获取任务详情失败');
  }
}

function handleCancel(jobId) {
  Modal.confirm({
    title: '确认取消翻译任务',
    content: '取消后未翻译的应用将不再处理，下次可重新发起。已翻译保存的内容不受影响。',
    okText: '确认取消',
    okType: 'danger',
    cancelText: '返回',
    onOk: async () => {
      try {
        await admin.cancelAiTranslate(jobId);
        message.success('已提交取消请求，任务将在当前批次完成后停止');
        loadJobs();
      } catch (err) {
        message.error(err.message || '取消失败');
      }
    },
  });
}

onMounted(() => {
  loadJobs();
  // 存在运行中的任务时轮询刷新进度（静默，不显示 loading）
  refreshTimer = setInterval(() => {
    if (autoRefresh.value && runningCount.value > 0) {
      admin.listTranslateJobs({ page: page.value, pageSize: pageSize.value })
        .then((res) => {
          jobs.value = res.data.list || [];
          total.value = res.data.total || 0;
        })
        .catch(() => {});
    }
  }, 5000);
});

onUnmounted(() => {
  if (refreshTimer) {
    clearInterval(refreshTimer);
    refreshTimer = null;
  }
});
</script>

<style scoped>
.error-list {
  max-height: 360px;
  overflow-y: auto;
  padding-right: 8px;
}
.error-item {
  padding: 8px 10px;
  border: 1px solid #f0f0f0;
  border-radius: 6px;
  margin-bottom: 8px;
  background: #fafafa;
}
</style>
