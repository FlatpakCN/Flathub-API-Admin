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

        <h4>DeepSeek AI 配置</h4>
        <a-form-item label="API Key">
          <a-input-password v-model:value="configForm.deepseekApiKey" placeholder="sk-..." />
        </a-form-item>
        <a-form-item label="API Base URL">
          <a-input v-model:value="configForm.deepseekApiBase" placeholder="https://api.deepseek.com" />
        </a-form-item>
        <a-form-item label="Model">
          <a-input v-model:value="configForm.deepseekModel" placeholder="deepseek-chat" />
        </a-form-item>
        <a-form-item>
          <a-button type="primary" @click="handleSaveDeepSeek">保存 DeepSeek 配置</a-button>
        </a-form-item>

        <a-divider />

        <h4>腾讯云 COS 对象存储配置</h4>
        <a-form-item label="SecretId">
          <a-input-password v-model:value="configForm.cosSecretId" placeholder="AKID..." />
        </a-form-item>
        <a-form-item label="SecretKey">
          <a-input-password v-model:value="configForm.cosSecretKey" placeholder="..." />
        </a-form-item>
        <a-form-item label="存储桶 (Bucket)">
          <a-input v-model:value="configForm.cosBucket" placeholder="examplebucket-1250000000" />
        </a-form-item>
        <a-form-item label="地域 (Region)">
          <a-input v-model:value="configForm.cosRegion" placeholder="ap-guangzhou" />
          <div style="font-size: 12px; color: #999; margin-top: 4px">
            常见取值：ap-guangzhou（广州）、ap-shanghai（上海）、ap-beijing（北京）、ap-singapore（新加坡）
          </div>
        </a-form-item>
        <a-form-item label="访问域名 (URL)">
          <a-input v-model:value="configForm.cosUrl" placeholder="https://cdn.example.com" />
          <div style="font-size: 12px; color: #999; margin-top: 4px">
            留空则使用默认 COS 域名
          </div>
        </a-form-item>
        <a-form-item>
          <a-space>
            <a-button type="primary" @click="handleSaveCos">保存 COS 配置</a-button>
            <a-button :loading="cosTesting" @click="handleTestCos">测试连接</a-button>
          </a-space>
          <div v-if="cosTestResult" :style="{ marginTop: '8px', color: cosTestResult.success ? '#52c41a' : '#ff4d4f' }">
            {{ cosTestResult.message }}
          </div>
        </a-form-item>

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
import { reactive, ref, onMounted, onUnmounted } from 'vue';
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
  // DeepSeek 配置
  deepseekApiKey: '',
  deepseekApiBase: '',
  deepseekModel: '',
  // COS 配置
  cosSecretId: '',
  cosSecretKey: '',
  cosBucket: '',
  cosRegion: '',
  cosUrl: '',
});

// ===== COS 测试连接状态 =====
const cosTesting = ref(false);
const cosTestResult = ref(null);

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

// ===== DeepSeek 配置保存 =====
async function handleSaveDeepSeek() {
  try {
    const res = await admin.updateSystemConfig({
      deepseek_api_key: configForm.deepseekApiKey,
      deepseek_api_base: configForm.deepseekApiBase,
      deepseek_model: configForm.deepseekModel,
    });
    if (res?.code === 0) {
      // 用返回的完整配置更新表单
      if (res.data) {
        updateFormFromConfig(res.data);
      }
      message.success('DeepSeek 配置保存成功');
    } else {
      message.error(res?.message || '保存失败');
    }
  } catch (err) {
    message.error('保存 DeepSeek 配置失败: ' + (err.message || '未知错误'));
  }
}

// ===== COS 配置保存 =====
async function handleSaveCos() {
  try {
    const res = await admin.updateSystemConfig({
      cos_secret_id: configForm.cosSecretId,
      cos_secret_key: configForm.cosSecretKey,
      cos_bucket: configForm.cosBucket,
      cos_region: configForm.cosRegion,
      cos_url: configForm.cosUrl,
    });
    if (res?.code === 0) {
      // 用返回的完整配置更新表单
      if (res.data) {
        updateFormFromConfig(res.data);
      }
      message.success('COS 配置保存成功');
    } else {
      message.error(res?.message || '保存失败');
    }
  } catch (err) {
    message.error('保存 COS 配置失败: ' + (err.message || '未知错误'));
  }
}

// ===== COS 测试连接 =====
async function handleTestCos() {
  if (!configForm.cosSecretId || !configForm.cosSecretKey || !configForm.cosBucket || !configForm.cosRegion) {
    cosTestResult.value = { success: false, message: '请先填写完整的 COS 配置再测试' };
    return;
  }
  cosTesting.value = true;
  cosTestResult.value = null;
  try {
    const res = await admin.testCosConnection({
      cos_secret_id: configForm.cosSecretId,
      cos_secret_key: configForm.cosSecretKey,
      cos_bucket: configForm.cosBucket,
      cos_region: configForm.cosRegion,
      cos_url: configForm.cosUrl,
    });
    if (res?.code === 0) {
      cosTestResult.value = { success: true, message: `✅ 连接成功！存储桶 ${configForm.cosBucket} 可正常访问` };
    } else {
      cosTestResult.value = { success: false, message: `❌ ${res?.message || '连接失败'}` };
    }
  } catch (err) {
    cosTestResult.value = { success: false, message: '❌ 连接测试异常: ' + (err.message || '未知错误') };
  } finally {
    cosTesting.value = false;
  }
}

/**
 * 从系统配置数据更新表单字段
 */
function updateFormFromConfig(data) {
  if (!data) return;
  configForm.deepseekApiKey = data.deepseek_api_key || '';
  configForm.deepseekApiBase = data.deepseek_api_base || '';
  configForm.deepseekModel = data.deepseek_model || '';
  configForm.cosSecretId = data.cos_secret_id || '';
  configForm.cosSecretKey = data.cos_secret_key || '';
  configForm.cosBucket = data.cos_bucket || '';
  configForm.cosRegion = data.cos_region || '';
  configForm.cosUrl = data.cos_url || '';
}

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
    console.error('加载同步配置失败:', err.message);
  }

  // 加载 DeepSeek + COS 配置
  try {
    const sysRes = await admin.getSystemConfig();
    if (sysRes?.data) {
      updateFormFromConfig(sysRes.data);
    }
  } catch (err) {
    console.error('加载系统配置失败:', err.message);
  }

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
  const url = `/api/admin/backup/download/${encodeURIComponent(filename)}?token=${encodeURIComponent(token)}`;
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
</script>
