<template>
  <div>
    <a-card style="margin-bottom: 16px">
      <a-space>
        <a-button @click="load" :loading="loading">刷新</a-button>
        <a-input-search
          v-model:value="keyword"
          placeholder="搜索应用名 / 版本 / 架构"
          style="width: 280px"
          allow-clear
        />
        <a-tag>索引版本: rev {{ indexRev }}</a-tag>
      </a-space>
    </a-card>

    <a-table
      :data-source="filtered"
      :columns="columns"
      :loading="loading"
      row-key="key"
      :pagination="{ pageSize: 15, showSizeChanger: true }"
    >
      <template #bodyCell="{ column, record }">
        <template v-if="column.key === 'name'">
          <b>{{ record.name }}</b>
          <div style="font-size: 12px; color: #999">{{ record.app_id || '—' }}</div>
        </template>
        <template v-else-if="column.key === 'status'">
          <a-tag :color="statusColor(record.status)">{{ statusText(record) }}</a-tag>
          <div v-if="record.fail_reason" style="font-size: 12px; color: #ff4d4f; max-width: 260px">
            {{ record.fail_reason }}
          </div>
        </template>
        <template v-else-if="column.key === 'smoke'">
          <a-tag v-if="record.smoke === 'pass' || record.smoke === 'pass-local'" color="green">{{ record.smoke }}</a-tag>
          <a-tag v-else-if="record.smoke === 'env-limited'" color="orange">env-limited</a-tag>
          <span v-else>—</span>
        </template>
        <template v-else-if="column.key === 'action'">
          <a-space>
            <a-button size="small" :loading="record.key === rebuilding" @click="doRebuild(record)">重建</a-button>
            <a-button size="small" @click="showLog(record)">日志</a-button>
            <a-button
              v-if="record.manifest"
              size="small"
              @click="showManifest(record)"
            >manifest</a-button>
          </a-space>
        </template>
      </template>
    </a-table>

    <!-- 日志抽屉 -->
    <a-drawer v-model:open="logOpen" :title="`构建日志 · ${logKey}`" width="720">
      <a-spin v-if="logLoading" />
      <pre v-else-if="logText" style="white-space: pre-wrap; font-size: 12px; max-height: 70vh; overflow: auto; background: #fafafa; padding: 12px">{{ logText }}</pre>
      <a-empty v-else description="暂无构建日志（构建成功且无失败时可能未产生日志）" />
    </a-drawer>

    <!-- manifest 弹窗 -->
    <a-modal v-model:open="mfOpen" :title="`归档 manifest · ${mfKey}`" width="780px" :footer="null">
      <a-spin v-if="mfLoading" />
      <pre v-else style="white-space: pre-wrap; font-size: 12px; max-height: 65vh; overflow: auto; background: #fafafa; padding: 12px">{{ mfText }}</pre>
    </a-modal>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue';
import { message, Modal } from 'ant-design-vue';
import builder from '../api/builder';

const loading = ref(false);
const apps = ref([]);
const indexRev = ref(0);
const keyword = ref('');
const rebuilding = ref('');
const logOpen = ref(false);
const logKey = ref('');
const logText = ref('');
const logLoading = ref(false);
const mfKey = ref('');
const mfText = ref('');
const mfLoading = ref(false);

const columns = [
  { title: '应用', key: 'name' },
  { title: '版本', dataIndex: 'version', width: 110 },
  { title: '架构', dataIndex: 'arch', width: 90 },
  { title: '格式', dataIndex: 'format', width: 90 },
  { title: '状态', key: 'status', width: 300 },
  { title: '冒烟', key: 'smoke', width: 110 },
  { title: '构建时间', dataIndex: 'built_at', width: 170 },
  { title: '操作', key: 'action', width: 210 },
];

const filtered = computed(() => {
  const k = keyword.value.trim().toLowerCase();
  if (!k) return apps.value;
  return apps.value.filter((a) =>
    [a.name, a.version, a.arch, a.format, a.app_id, a.key].join(' ').toLowerCase().includes(k));
});

function statusColor(s) {
  return { tested: 'green', built: 'blue', manifest: 'cyan', pending: 'default', failed: 'red' }[s] || 'default';
}
function statusText(r) {
  if (r.status === 'tested') return r.smoke === 'env-limited' ? 'tested (env-limited)' : 'tested';
  return { built: '已构建', manifest: 'manifest 就绪', pending: '待构建', failed: '失败' }[r.status] || r.status;
}

async function load() {
  loading.value = true;
  try {
    const { data } = await builder.listApps();
    apps.value = data.apps || [];
    indexRev.value = data.index_rev || 0;
  } catch (e) {
    message.error(`加载失败: ${e.response?.data?.error || e.message}`);
  } finally {
    loading.value = false;
  }
}

async function doRebuild(record) {
  Modal.confirm({
    title: '强制重建？',
    content: `${record.key} 将忽略历史状态重新走完整流水线（AI 调试 + 测试）`,
    onOk: async () => {
      rebuilding.value = record.key;
      try {
        const { data } = await builder.rebuild(record.key);
        message.success(data.message || '已触发');
        setTimeout(load, 1500);
      } catch (e) {
        message.error(`触发失败: ${e.response?.data?.message || e.message}`);
      } finally {
        rebuilding.value = '';
      }
    },
  });
}

async function showLog(record) {
  logOpen.value = true;
  logKey.value = record.key;
  logLoading.value = true;
  logText.value = '';
  try {
    const { data } = await builder.getLog(record.key);
    logText.value = data.exists ? data.log : '';
  } catch (e) {
    message.error(`日志加载失败: ${e.message}`);
  } finally {
    logLoading.value = false;
  }
}

async function showManifest(record) {
  mfOpen.value = true;
  mfKey.value = record.key;
  mfLoading.value = true;
  mfText.value = '';
  try {
    const { data } = await builder.getManifest(record.key);
    mfText.value = JSON.stringify(data.manifest, null, 2);
  } catch (e) {
    // 拦截器 reject 的是 Error(message)，没有 e.response——直接读 e.message 才能拿到后端提示
    message.error(e.message || 'manifest 读取失败');
    mfOpen.value = false;
  } finally {
    mfLoading.value = false;
  }
}


onMounted(load);
</script>
