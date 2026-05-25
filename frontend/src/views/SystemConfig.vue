<template>
  <div class="system-config">
    <a-card title="系统配置" :bordered="false">
      <a-form :model="configForm" layout="vertical" style="max-width: 600px">
        <a-form-item label="数据库连接地址">
          <a-input v-model:value="configForm.dbHost" placeholder="localhost" disabled>
            <template #addonBefore>主机</template>
          </a-input>
        </a-form-item>
        <a-form-item label="数据库端口">
          <a-input-number v-model:value="configForm.dbPort" :min=1 :max=65535 disabled style="width: 100%">
            <template #addonBefore>端口</template>
          </a-input-number>
        </a-form-item>
        <a-form-item label="数据库名称">
          <a-input v-model:value="configForm.dbName" disabled>
            <template #addonBefore>DB</template>
          </a-input>
        </a-form-item>
        <a-form-item label="Flathub 官方 API 地址">
          <a-input v-model:value="configForm.apiBase" disabled>
            <template #addonBefore>API</template>
          </a-input>
        </a-form-item>
        <a-form-item label="服务端口">
          <a-input-number v-model:value="configForm.port" :min=1 :max=65535 disabled style="width: 100%">
            <template #addonBefore>端口</template>
          </a-input-number>
        </a-form-item>

        <a-divider />

        <h4>同步配置 <a-tag v-if="configForm.syncEnabled" color="green">已启用</a-tag><a-tag v-else color="red">已禁用</a-tag></h4>
        <a-descriptions :column="1" size="small">
          <a-descriptions-item label="定时同步">
            <a-tag :color="configForm.syncEnabled ? 'green' : 'red'">{{ configForm.syncEnabled ? '已启用' : '已禁用' }}</a-tag>
          </a-descriptions-item>
          <a-descriptions-item label="Cron 表达式">{{ configForm.syncCron }}</a-descriptions-item>
          <a-descriptions-item label="并发同步数">{{ configForm.syncConcurrency }}</a-descriptions-item>
          <a-descriptions-item label="下次运行时间">{{ configForm.syncNextRun || '未设置' }}</a-descriptions-item>
        </a-descriptions>

        <a-divider />

        <h4>系统信息</h4>
        <a-descriptions :column="1" size="small">
          <a-descriptions-item label="系统版本">v1.0.0</a-descriptions-item>
          <a-descriptions-item label="运行环境">Node.js + Express + PostgreSQL</a-descriptions-item>
          <a-descriptions-item label="数据模式">双表分离（apps_original + apps_localized）</a-descriptions-item>
          <a-descriptions-item label="同步策略">定时拉取，仅覆盖原始表，不碰本地化表</a-descriptions-item>
        </a-descriptions>
      </a-form>
    </a-card>

    <!-- 数据备份与恢复 -->
    <a-card title="数据备份与恢复" :bordered="false" style="margin-top: 16px">
      <a-row :gutter="[12, 12]" align="middle" style="margin-bottom: 16px">
        <a-col>
          <a-button
            type="primary"
            :loading="backupCreating"
            @click="handleCreateBackup"
          >
            创建备份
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
import { reactive, ref, onMounted } from 'vue';
import admin from '../api/admin';
import { message } from 'ant-design-vue';

const configForm = reactive({
  dbHost: 'localhost',
  dbPort: 5432,
  dbName: 'flathub',
  apiBase: 'https://flathub.org/api/v2',
  port: 3000,
  // 同步配置（从后端加载）
  syncCron: '',
  syncEnabled: false,
  syncConcurrency: 3,
  syncNextRun: null,
});

onMounted(async () => {
  try {
    const res = await admin.getSyncConfig();
    if (res?.data) {
      configForm.syncCron = res.data.cron || '';
      configForm.syncEnabled = !!res.data.enabled;
      configForm.syncConcurrency = res.data.concurrency || 3;
      configForm.syncNextRun = res.data.nextRun || null;
    }
  } catch (err) {
    console.error('加载配置失败:', err.message);
  }
  loadBackups();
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
      message.success('备份创建成功');
      await loadBackups();
    } else {
      message.error(res?.message || '备份创建失败');
    }
  } catch (err) {
    message.error('备份创建失败: ' + (err.message || '未知错误'));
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
      message.success('数据恢复成功，应用管理页面数据已恢复为备份版本');
    } else {
      message.error(res?.message || '数据恢复失败');
    }
  } catch (err) {
    message.error('数据恢复失败: ' + (err.message || '未知错误'));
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
