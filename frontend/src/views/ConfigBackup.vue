<template>
  <div class="config-backup">
    <a-card title="数据备份与恢复" :bordered="false">
      <a-row :gutter="[12, 12]" align="middle" style="margin-bottom: 16px">
        <a-col>
          <a-button
            type="primary"
            :loading="backupCreating"
            @click="handleCreateBackup"
          >
            {{ backupCreating ? '提交中...' : '创建备份' }}
          </a-button>
          <a-button
            style="margin-left: 8px"
            @click="handleUploadClick"
            :loading="backupUploading"
          >
            {{ backupUploading ? '上传中...' : '上传备份' }}
          </a-button>
          <input
            ref="fileInputRef"
            type="file"
            accept=".tar.gz"
            style="display: none"
            @change="handleFileSelected"
          />
          <a-button
            style="margin-left: 8px"
            @click="loadBackups"
          >
            刷新列表
          </a-button>
        </a-col>
      </a-row>

      <!-- 任务面板 -->
      <a-card
        v-if="backupTasks.length > 0"
        title="备份任务"
        size="small"
        style="margin-bottom: 16px; background: #fafafa"
      >
        <a-list :data-source="backupTasks" size="small">
          <template #renderItem="{ item }">
            <a-list-item>
              <a-list-item-meta>
                <template #title>
                  <span>
                    <a-tag :color="statusColor(item.status)">{{ statusLabel(item) }}</a-tag>
                    <span>{{ item.type === 'backup' ? '备份' : '恢复' }}</span>
                    <span style="color: #999; font-size: 12px; margin-left: 8px">
                      {{ new Date(item.created_at).toLocaleString() }}
                    </span>
                  </span>
                </template>
                <template #description>
                  <div style="display: flex; align-items: center; gap: 12px">
                    <a-progress
                      v-if="item.status === 'running' || item.status === 'pending'"
                      :percent="item.progress"
                      size="small"
                      style="width: 200px; margin: 0"
                    />
                    <span v-else style="font-size: 12px">{{ item.message }}</span>
                    <span v-if="item.result?.filename" style="font-size: 12px; color: #666">
                      文件: {{ item.result.filename }}
                      （{{ item.result.sizeText }}）
                    </span>
                    <a-button
                      v-if="item.status === 'failed' || item.status === 'completed'"
                      type="link"
                      size="small"
                      danger
                      @click="handleDeleteTask(item.id)"
                    >
                      删除记录
                    </a-button>
                  </div>
                </template>
              </a-list-item-meta>
            </a-list-item>
          </template>
        </a-list>
      </a-card>

      <!-- 上传进度条 -->
      <a-row v-if="uploadProgress > 0 && uploadProgress < 100" :gutter="[12, 12]" style="margin-bottom: 16px">
        <a-col :span="12">
          <a-progress :percent="uploadProgress" :status="uploadError ? 'exception' : 'active'" />
        </a-col>
      </a-row>

      <a-table
        :data-source="backupList"
        :columns="backupColumns"
        :loading="backupLoading"
        row-key="filename"
        size="middle"
        :pagination="{ pageSize: 10 }"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'filename'">
            <span :title="record.filename">{{ record.filename }}</span>
          </template>
          <template v-if="column.key === 'size'">
            {{ record.sizeText }}
          </template>
          <template v-if="column.key === 'createdAt'">
            {{ new Date(record.createdAt).toLocaleString() }}
          </template>
          <template v-if="column.key === 'action'">
            <a-space>
              <a-button size="small" @click="handleDownloadBackup(record.filename)">
                下载
              </a-button>
              <a-popconfirm
                title="确定要恢复此备份吗？当前数据将被覆盖！"
                @confirm="handleRestoreBackup(record.filename)"
              >
                <a-button type="primary" size="small" :loading="restoringFilename === record.filename">
                  恢复
                </a-button>
              </a-popconfirm>
              <a-popconfirm
                title="确定要删除此备份吗？"
                @confirm="handleDeleteBackup(record.filename)"
              >
                <a-button danger size="small">删除</a-button>
              </a-popconfirm>
            </a-space>
          </template>
        </template>
      </a-table>
    </a-card>
  </div>
</template>

<script setup>
import { ref, onMounted, onUnmounted } from 'vue';
import admin from '../api/admin';
import { message } from 'ant-design-vue';

// ===== 任务面板 =====
const backupTasks = ref([]);
let taskPollTimer = null;

function statusColor(status) {
  const map = { pending: 'default', running: 'processing', completed: 'success', failed: 'error' };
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
  { title: '备份文件', key: 'filename', ellipsis: true },
  { title: '文件大小', key: 'size', width: 120 },
  { title: '创建时间', key: 'createdAt', width: 180 },
  { title: '操作', key: 'action', width: 240 },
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
  // 生产环境前端与 API 不同域，必须用 axios 同款的 API 基址拼 URL（相对路径会 404）
  const base = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');
  const url = `${base}/api/admin/backup/download/${encodeURIComponent(filename)}?token=${encodeURIComponent(token)}`;
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
</script>
