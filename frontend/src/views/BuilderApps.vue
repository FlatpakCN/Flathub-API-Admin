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
            <a-button
              v-if="record.app_id"
              size="small"
              :type="record.enrolled ? 'default' : 'primary'"
              @click="openFields(record)"
            >{{ record.enrolled ? '字段' : '收录' }}</a-button>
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

    <!-- 收录 / 字段编辑弹窗 -->
    <a-modal v-model:open="fldOpen" :title="fldTitle" width="640px" :confirm-loading="fldSaving" @ok="saveFields">
      <a-form layout="vertical">
        <a-row :gutter="12">
          <a-col :span="12"><a-form-item label="名称（中文）"><a-input v-model:value="fld.name_zh" placeholder="微信" /></a-form-item></a-col>
          <a-col :span="12"><a-form-item label="名称（英文）"><a-input v-model:value="fld.name_en" placeholder="WeChat" /></a-form-item></a-col>
        </a-row>
        <a-form-item label="摘要（一句话介绍）"><a-input v-model:value="fld.summary_zh" /></a-form-item>
        <a-form-item label="详细描述"><a-textarea v-model:value="fld.description_en" :rows="4" placeholder="应用详细介绍（支持纯文本）" /></a-form-item>
        <a-form-item label="分类">
          <a-select v-model:value="fld.categories" mode="multiple" placeholder="选择分类（可多选）"
            :options="CATEGORY_OPTIONS" />
        </a-form-item>
        <a-alert v-if="fldIcon" type="info" style="margin-bottom: 12px">
          <template #message><img :src="fldIcon" style="height: 32px; vertical-align: middle" /> 图标已从流水线自动上传</template>
        </a-alert>
      </a-form>
      <a-divider orientation="left">截图（应用页展示，≤6 张，1280x720 最佳）</a-divider>
      <a-spin v-if="fldShotsLoading" />
      <div v-else>
        <div v-for="(u, i) in fld.screenshots" :key="u" style="margin-bottom: 8px">
          <a-space>
            <img :src="u" style="height: 40px; border: 1px solid #eee" />
            <span style="font-size: 12px; color: #666; max-width: 320px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap">{{ u }}</span>
            <a-button size="small" danger @click="fld.screenshots.splice(i, 1)">移除</a-button>
          </a-space>
        </div>
        <a-space>
          <a-upload
            accept=".png"
            :show-upload-list="false"
            :before-upload="(f) => { shotFiles.push(f); return false }"
          >
            <a-button size="small">+ 添加本地图（png）</a-button>
          </a-upload>
          <span style="font-size: 12px; color: #999">已选 {{ shotFiles.length }} 张，保存时上传</span>
        </a-space>
        <a-alert v-if="pipelineShots.length" type="info" style="margin-top: 8px"
          :message="`流水线自动截图 ${pipelineShots.length} 张可用（冒烟启动时抓取）`" />
      </div>
      <p style="color: #999; font-size: 12px; margin-top: 12px">
        收录后应用进入公共目录，自动获得：点击统计 · 分类 · 应用集 · 收藏 · 搜索。之后可随时回此弹窗修改。
      </p>
    </a-modal>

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
const fldOpen = ref(false);
const fldTitle = ref('');
const fldSaving = ref(false);
const fld = ref({ name_zh: '', name_en: '', summary_zh: '', description_en: '', categories: [] });
const fldRecord = ref(null);
const CATEGORY_OPTIONS = ['AudioVideo', 'Development', 'Education', 'Game', 'Graphics',
  'Network', 'Office', 'Science', 'System', 'Utility', 'Productivity'].map((c) => ({ value: c, label: c }));
const fldIcon = computed(() => (fldRecord.value?.app_id ? `https://dl.flatpak.cn/icons/${fldRecord.value.app_id}.png` : ''));
const fldShotsLoading = ref(false);
const pipelineShots = ref([]);
const shotFiles = ref([]);

async function loadPipelineShots(appId) {
  pipelineShots.value = [];
  try {
    const { data } = await builder.getFields(appId);
    pipelineShots.value = data.pipeline_screenshots || [];
    // 预填已保存截图 + 未上传的流水线截图（有则默认选中）
    const saved = data.saved_screenshots || [];
    const pre = [...saved, ...pipelineShots.value.filter((u) => !saved.includes(u))];
    fld.value.screenshots = pre.slice(0, 6);
  } catch { /* 忽略 */ }
}

async function saveFields() {
  fldSaving.value = true;
  try {
    if (shotFiles.value.length) {
      const { data } = await builder.uploadScreenshots(fldRecord.value.app_id, shotFiles.value);
      data.urls?.forEach((u) => { if (!fld.value.screenshots.includes(u)) fld.value.screenshots.push(u); });
      shotFiles.value = [];
    }
    await builder.saveFields(fldRecord.value.key, fld.value);
    message.success(fldRecord.value.enrolled ? '字段已保存' : '已收录到应用库');
    fldOpen.value = false;
    load();
  } catch (e) {
    message.error(`保存失败: ${e.response?.data?.error || e.message}`);
  } finally {
    fldSaving.value = false;
  }
}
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

const CATEGORY_KEYS = ['AudioVideo', 'Development', 'Education', 'Game', 'Graphics',
  'Network', 'Office', 'Science', 'System', 'Utility', 'Productivity'];

async function openFields(record) {
  fldRecord.value = record;
  fldTitle.value = record.enrolled
    ? `补充字段 · ${record.app_id}`
    : `收录到应用库 · ${record.app_id}`;
  fld.value = { name_zh: '', name_en: record.name || '', summary_zh: '', description_en: '', categories: [], screenshots: [] };
  shotFiles.value = [];
  fldOpen.value = true;
  loadPipelineShots(record.key);
  if (record.enrolled) {
    try {
      const { data } = await builder.getFields(record.key);
      const f = data.fields || {};
      fld.value = {
        name_zh: f.name_zh || '', name_en: f.name_en || record.name || '',
        summary_zh: f.summary_zh || '', description_en: f.description_en || '',
        categories: f.categories_zh || f.categories || [],
        screenshots: fld.value.screenshots,
      };
    } catch { /* 首次编辑无数据 */ }
  }
}

onMounted(load);
</script>
