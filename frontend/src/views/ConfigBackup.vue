<template>
  <div class="config-backup">
    <n-card title="数据备份与恢复">
      <n-flex class="toolbar">
        <n-button
          type="primary"
          :loading="backupCreating"
          @click="handleCreateBackup"
        >
          {{ backupCreating ? '提交中...' : '创建备份' }}
        </n-button>
        <n-button :loading="backupUploading" @click="handleUploadClick">
          {{ backupUploading ? '上传中...' : '上传备份' }}
        </n-button>
        <input
          ref="fileInputRef"
          type="file"
          accept=".tar.gz"
          style="display: none"
          @change="handleFileSelected"
        />
        <n-button @click="loadBackups">刷新列表</n-button>
      </n-flex>

      <!-- 任务面板 -->
      <n-card
        v-if="backupTasks.length > 0"
        title="备份任务"
        size="small"
        embedded
        class="task-panel"
      >
        <n-list>
          <n-list-item v-for="item in backupTasks" :key="item.id">
            <div class="task-item">
              <div class="task-title">
                <n-tag :type="statusType(item.status)" size="small">{{ statusLabel(item) }}</n-tag>
                <span>{{ item.type === 'backup' ? '备份' : '恢复' }}</span>
                <span class="task-time">{{ new Date(item.created_at).toLocaleString() }}</span>
              </div>
              <div class="task-desc">
                <n-progress
                  v-if="item.status === 'running' || item.status === 'pending'"
                  type="line"
                  :percentage="item.progress || 0"
                  :show-indicator="false"
                  class="task-progress"
                />
                <span v-else class="task-msg">{{ item.message }}</span>
                <span v-if="item.result?.filename" class="task-file">
                  文件: {{ item.result.filename }}（{{ item.result.sizeText }}）
                </span>
                <n-button
                  v-if="item.status === 'failed' || item.status === 'completed'"
                  quaternary
                  type="error"
                  size="tiny"
                  @click="handleDeleteTask(item.id)"
                >
                  删除记录
                </n-button>
              </div>
            </div>
          </n-list-item>
        </n-list>
      </n-card>

      <!-- 上传进度条 -->
      <div v-if="uploadProgress > 0 && uploadProgress < 100" class="upload-progress">
        <n-progress
          type="line"
          :percentage="uploadProgress"
          :status="uploadError ? 'error' : 'default'"
        />
      </div>

      <n-data-table
        :columns="backupColumns"
        :data="backupList"
        :loading="backupLoading"
        :row-key="(row) => row.filename"
        :pagination="{ pageSize: 10 }"
        size="small"
        :scroll-x="720"
      />
    </n-card>
  </div>
</template>

<script setup>
import { ref, h, onMounted, onUnmounted } from 'vue';
import {
  NCard,
  NList,
  NListItem,
  NTag,
  NProgress,
  NButton,
  NFlex,
  NDataTable,
  NPopconfirm,
  NSpace,
  useMessage,
} from 'naive-ui';
import admin from '../api/admin';

const message = useMessage();

// ===== 任务面板 =====
const backupTasks = ref([]);
let taskPollTimer = null;

function statusType(status) {
  const map = { pending: 'default', running: 'info', completed: 'success', failed: 'error' };
  return map[status] || 'default';
}

function statusLabel(item) {
  const statusMap = {
    pending: '等待中',
    running: `${item.progress}%`,
    completed: '已完成',
    failed: '失败',
  };
  return statusMap[item.status] || item.status;
}

async function loadBackupTasks() {
  try {
    const res = await admin.listBackupTasks();
    if (res?.code === 0) {
      backupTasks.value = res.data || [];

      // 检查是否有正在执行的任务
      const hasActive = backupTasks.value.some(t => t.status === 'running' || t.status === 'pending');
      if (hasActive) {
        startTaskPolling();
      } else {
        stopTaskPolling();
      }
    }
  } catch (err) {
    console.error('获取任务列表失败:', err.message);
  }
}

function startTaskPolling() {
  if (taskPollTimer) return;
  taskPollTimer = setInterval(async () => {
    await loadBackupTasks();

    // 检查是否所有任务都结束了
    const hasActive = backupTasks.value.some(t => t.status === 'running' || t.status === 'pending');
    if (!hasActive) {
      stopTaskPolling();
      // 如果有新完成的备份任务，刷新文件列表
      const hasNewCompleted = backupTasks.value.some(
        t => t.type === 'backup' && t.status === 'completed'
      );
      if (hasNewCompleted) {
        await loadBackups();
      }
    }
  }, 2000);
}

function stopTaskPolling() {
  if (taskPollTimer) {
    clearInterval(taskPollTimer);
    taskPollTimer = null;
  }
}

async function handleDeleteTask(id) {
  try {
    const res = await admin.deleteBackupTask(id);
    if (res?.code === 0) {
      backupTasks.value = backupTasks.value.filter(t => t.id !== id);
    }
  } catch (err) {
    console.error('删除任务失败:', err.message);
  }
}

onMounted(() => {
  loadBackups();
  loadBackupTasks();
});

onUnmounted(() => {
  stopTaskPolling();
});

// ===== 备份功能 =====
const backupList = ref([]);
const backupLoading = ref(false);
const backupCreating = ref(false);
const backupUploading = ref(false);
const uploadProgress = ref(0);
const uploadError = ref(false);
const restoringFilename = ref('');
const fileInputRef = ref(null);

const backupColumns = [
  { title: '备份文件', key: 'filename', ellipsis: { tooltip: true } },
  { title: '文件大小', key: 'size', width: 110, render: (row) => row.sizeText },
  { title: '创建时间', key: 'createdAt', width: 180, render: (row) => new Date(row.createdAt).toLocaleString() },
  {
    title: '操作',
    key: 'action',
    width: 230,
    render(row) {
      return h(NSpace, { size: 'small', wrap: false }, () => [
        h(
          NButton,
          { size: 'small', onClick: () => handleDownloadBackup(row.filename) },
          () => '下载'
        ),
        h(
          NPopconfirm,
          { onPositiveClick: () => handleRestoreBackup(row.filename) },
          {
            trigger: () =>
              h(
                NButton,
                { type: 'primary', size: 'small', loading: restoringFilename.value === row.filename },
                () => '恢复'
              ),
            default: () => '确定要恢复此备份吗？当前数据将被覆盖！',
          }
        ),
        h(
          NPopconfirm,
          { onPositiveClick: () => handleDeleteBackup(row.filename) },
          {
            trigger: () => h(NButton, { type: 'error', secondary: true, size: 'small' }, () => '删除'),
            default: () => '确定要删除此备份吗？',
          }
        ),
      ]);
    },
  },
];

async function loadBackups() {
  backupLoading.value = true;
  try {
    const res = await admin.listBackups();
    backupList.value = res?.data || [];
  } catch (err) {
    message.error('获取备份列表失败: ' + (err.message || '未知错误'));
  } finally {
    backupLoading.value = false;
  }
}

async function handleCreateBackup() {
  backupCreating.value = true;
  try {
    const res = await admin.createBackup();
    if (res?.code === 0) {
      message.success('备份任务已提交，正在后台执行...');
      // 添加到任务列表并开始轮询
      await loadBackupTasks();
    } else {
      message.error(res?.message || '备份任务提交失败');
    }
  } catch (err) {
    message.error('备份任务提交失败: ' + (err.message || '未知错误'));
  } finally {
    backupCreating.value = false;
  }
}

function handleUploadClick() {
  fileInputRef.value?.click();
}

async function handleFileSelected(event) {
  const file = event.target.files?.[0];
  if (!file) return;

  if (!file.name.endsWith('.tar.gz')) {
    message.error('请选择 .tar.gz 格式的备份文件');
    event.target.value = '';
    return;
  }

  backupUploading.value = true;
  uploadProgress.value = 0;
  uploadError.value = false;

  const formData = new FormData();
  formData.append('backup', file);

  try {
    const res = await admin.uploadBackup(formData, (progressEvent) => {
      if (progressEvent.total > 0) {
        uploadProgress.value = Math.round((progressEvent.loaded / progressEvent.total) * 100);
      }
    });

    if (res?.code === 0) {
      uploadProgress.value = 100;
      message.success('备份上传成功');
      await loadBackups();
    } else {
      uploadError.value = true;
      message.error(res?.message || '上传失败');
    }
  } catch (err) {
    uploadError.value = true;
    message.error('上传备份失败: ' + (err.message || '未知错误'));
  } finally {
    backupUploading.value = false;
    // 延迟重置进度条，让用户看到 100%
    setTimeout(() => {
      uploadProgress.value = 0;
      uploadError.value = false;
    }, 2000);
    event.target.value = '';
  }
}

async function handleRestoreBackup(filename) {
  restoringFilename.value = filename;
  try {
    const res = await admin.restoreBackup(filename);
    if (res?.code === 0) {
      message.success('恢复任务已提交，正在后台执行...');
      await loadBackupTasks();
    } else {
      message.error(res?.message || '数据恢复任务提交失败');
    }
  } catch (err) {
    message.error('数据恢复任务提交失败: ' + (err.message || '未知错误'));
  } finally {
    restoringFilename.value = '';
  }
}

async function handleDeleteBackup(filename) {
  try {
    const res = await admin.deleteBackup(filename);
    if (res?.code === 0) {
      message.success('备份文件已删除');
      await loadBackups();
    } else {
      message.error(res?.message || '删除失败');
    }
  } catch (err) {
    message.error('删除备份失败: ' + (err.message || '未知错误'));
  }
}

function handleDownloadBackup(filename) {
  const token = localStorage.getItem('admin_token');
  if (!token) {
    message.error('未登录，请重新登录');
    return;
  }
  const url = `/api/admin/backup/download/${encodeURIComponent(filename)}?token=${encodeURIComponent(token)}`;
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
</script>

<style scoped>
.toolbar {
  margin-bottom: 16px;
}
.task-panel {
  margin-bottom: 16px;
}
.task-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
  width: 100%;
}
.task-title {
  display: flex;
  align-items: center;
  gap: 8px;
}
.task-time {
  color: var(--text-3);
  font-size: 12px;
}
.task-desc {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}
.task-progress {
  width: 200px;
}
.task-msg,
.task-file {
  font-size: 12px;
  color: var(--text-2);
}
.upload-progress {
  margin-bottom: 16px;
}
</style>
