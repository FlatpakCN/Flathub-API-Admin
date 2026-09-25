<template>
  <div class="sensitive-word-manage">
    <!-- 统计卡片 -->
    <n-grid cols="2 s:3 l:24" responsive="screen" :x-gap="12" :y-gap="12" class="mb-card">
      <n-gi span="1 s:1 l:3">
        <n-card size="small">
          <n-statistic label="词库总数">{{ stats.total }}</n-statistic>
        </n-card>
      </n-gi>
      <n-gi span="1 s:1 l:3">
        <n-card size="small">
          <n-statistic label="已启用">
            <span style="color: var(--success)">{{ stats.enabled }}</span>
          </n-statistic>
        </n-card>
      </n-gi>
      <n-gi span="1 s:1 l:3">
        <n-card size="small">
          <n-statistic label="已停用">{{ stats.total - stats.enabled }}</n-statistic>
        </n-card>
      </n-gi>
      <n-gi span="2 s:1 l:7">
        <n-card size="small">
          <n-statistic label="匹配引擎">
            <span
              :style="{ color: stats.engine?.loaded ? 'var(--success)' : 'var(--danger)', fontSize: '16px' }"
            >
              {{ stats.engine?.loaded ? '运行中' : '未加载' }}
            </span>
          </n-statistic>
          <div class="muted small mt-1">已加载 {{ stats.engine?.wordCount ?? 0 }} 词</div>
        </n-card>
      </n-gi>
      <n-gi span="2 s:3 l:8">
        <n-card size="small">
          <div class="muted small">预设词库 {{ stats.preset }} · 自定义 {{ stats.custom }}</div>
          <n-flex class="mt-1" wrap :size="[8, 8]">
            <n-button type="primary" size="small" @click="showAdd = true">添加敏感词</n-button>
            <n-popconfirm @positive-click="doImport">
              <template #trigger>
                <n-button size="small" :loading="importing">重新导入词库</n-button>
              </template>
              重新导入预设词库？只补齐缺失词，不影响已有词的启停状态。
            </n-popconfirm>
            <n-popconfirm @positive-click="doClear">
              <template #trigger>
                <n-button type="error" secondary size="small" :loading="clearing">清空词库</n-button>
              </template>
              确认清空词库？将删除全部预设与自定义敏感词，清空后可重新导入。
            </n-popconfirm>
            <n-button size="small" @click="showTest = true">匹配测试</n-button>
          </n-flex>
        </n-card>
      </n-gi>
    </n-grid>

    <!-- 筛选栏 -->
    <n-card class="mb-card">
      <!-- 筛选栏：flex 自动换行，避免下拉框被挤压截断 -->
      <div class="filter-bar">
        <n-select
          v-model:value="filterCategory"
          placeholder="分类"
          clearable
          filterable
          :options="categoryOptions"
          class="filter-select filter-select-wide"
          @update:value="handleSearch"
        />
        <n-select
          v-model:value="filterSource"
          placeholder="来源"
          clearable
          class="filter-select"
          :options="sourceOptions"
          @update:value="handleSearch"
        />
        <n-select
          v-model:value="filterEnabled"
          placeholder="状态"
          clearable
          class="filter-select"
          :options="enabledOptions"
          @update:value="handleSearch"
        />
        <n-input
          v-model:value="searchKeyword"
          placeholder="搜索敏感词"
          clearable
          class="filter-search"
          @keyup.enter="handleSearch"
          @clear="handleSearch"
        />
        <n-flex class="filter-actions">
          <n-button type="primary" @click="handleSearch">查询</n-button>
          <n-button @click="handleReset">重置</n-button>
        </n-flex>
      </div>
    </n-card>

    <!-- 数据表格 -->
    <n-card>
      <n-data-table
        :columns="columns"
        :data="words"
        :loading="loading"
        :pagination="pagination"
        row-key="id"
        size="small"
        @update:page="handlePageChange"
        @update:page-size="handlePageSizeChange"
      />
    </n-card>

    <!-- 添加敏感词弹窗 -->
    <n-modal
      v-model:show="showAdd"
      preset="dialog"
      title="添加敏感词"
      positive-text="确定"
      negative-text="取消"
      :loading="saving"
      @positive-click="doAdd"
    >
      <n-form label-placement="top">
        <n-form-item label="敏感词（每行一个，支持中英文逗号分隔批量添加）">
          <n-input
            v-model:value="addWords"
            type="textarea"
            :rows="6"
            placeholder="敏感词1&#10;敏感词2"
          />
        </n-form-item>
        <n-form-item label="分类">
          <n-input v-model:value="addCategory" placeholder="默认：自定义" clearable />
        </n-form-item>
      </n-form>
    </n-modal>

    <!-- 编辑弹窗 -->
    <n-modal
      v-model:show="showEdit"
      preset="dialog"
      title="编辑敏感词"
      positive-text="确定"
      negative-text="取消"
      :loading="saving"
      @positive-click="doEdit"
    >
      <n-form label-placement="top">
        <n-form-item label="敏感词">
          <n-input v-model:value="editWord" />
        </n-form-item>
        <n-form-item label="分类">
          <n-input v-model:value="editCategory" />
        </n-form-item>
        <n-form-item label="启用">
          <n-switch v-model:value="editEnabled" />
        </n-form-item>
      </n-form>
    </n-modal>

    <!-- 匹配测试弹窗 -->
    <n-modal v-model:show="showTest" preset="card" title="匹配测试" style="width: 520px; max-width: 92vw">
      <n-input
        v-model:value="testText"
        type="textarea"
        :rows="4"
        placeholder="输入一段文本测试是否命中敏感词"
      />
      <div class="mt-2">
        <n-button type="primary" size="small" :loading="testing" @click="doTest">检测</n-button>
      </div>
      <n-alert
        v-if="testResult !== null"
        class="mt-2"
        :type="testResult.hit ? 'error' : 'success'"
        :show-icon="true"
      >
        {{ testResult.hit ? `命中敏感词（分类：${testResult.category || '未知'}）` : '未命中敏感词' }}
      </n-alert>
    </n-modal>
  </div>
</template>

<script setup>
import { ref, computed, h, onMounted } from 'vue';
import {
  NGrid,
  NGi,
  NCard,
  NStatistic,
  NFlex,
  NButton,
  NPopconfirm,
  NSelect,
  NInput,
  NDataTable,
  NModal,
  NForm,
  NFormItem,
  NSwitch,
  NTag,
  NAlert,
  useMessage,
} from 'naive-ui';
import admin from '../api/admin';

const message = useMessage();

// ====== 数据 ======
const words = ref([]);
const loading = ref(false);
const currentPage = ref(1);
const pageSize = ref(20);
const total = ref(0);
const searchKeyword = ref('');
const filterCategory = ref(null);
const filterSource = ref(null);
const filterEnabled = ref(null);

const sourceOptions = [
  { label: '预设词库', value: 'preset' },
  { label: '自定义', value: 'custom' },
];
const enabledOptions = [
  { label: '已启用', value: 'true' },
  { label: '已停用', value: 'false' },
];

const stats = ref({ total: 0, enabled: 0, preset: 0, custom: 0, engine: null, categories: [] });

const showAdd = ref(false);
const addWords = ref('');
const addCategory = ref('');
const saving = ref(false);

const showEdit = ref(false);
const editId = ref(null);
const editWord = ref('');
const editCategory = ref('');
const editEnabled = ref(true);

const showTest = ref(false);
const testText = ref('');
const testResult = ref(null);
const testing = ref(false);

const importing = ref(false);
const clearing = ref(false);
const togglingId = ref(null);

// ====== 表格列定义 ======
const columns = [
  { title: 'ID', key: 'id', width: 70 },
  {
    title: '敏感词',
    key: 'word',
    ellipsis: { tooltip: true },
    render(row) {
      return h('span', { class: 'word-text' }, row.word);
    },
  },
  {
    title: '分类',
    key: 'category',
    width: 160,
    render(row) {
      return h(NTag, { type: 'info', size: 'small', bordered: false }, { default: () => row.category });
    },
  },
  {
    title: '来源',
    key: 'source',
    width: 100,
    render(row) {
      return h(
        NTag,
        { type: row.source === 'preset' ? 'warning' : 'success', size: 'small', bordered: false },
        { default: () => (row.source === 'preset' ? '预设词库' : '自定义') }
      );
    },
  },
  {
    title: '启用',
    key: 'enabled',
    width: 80,
    align: 'center',
    render(row) {
      return h(NSwitch, {
        value: row.enabled,
        size: 'small',
        loading: togglingId.value === row.id,
        'onUpdate:value': (checked) => toggleEnabled(row, checked),
      });
    },
  },
  {
    title: '添加时间',
    key: 'created_at',
    width: 170,
    render(row) {
      return row.createdAt ? new Date(row.createdAt).toLocaleString() : '-';
    },
  },
  {
    title: '操作',
    key: 'action',
    width: 140,
    render(row) {
      return h('div', { class: 'action-cell' }, [
        h(
          NButton,
          { quaternary: true, type: 'primary', size: 'small', onClick: () => openEdit(row) },
          { default: () => '编辑' }
        ),
        h(
          NPopconfirm,
          { onPositiveClick: () => removeWord(row.id) },
          {
            trigger: () =>
              h(
                NButton,
                { quaternary: true, type: 'error', size: 'small' },
                { default: () => '删除' }
              ),
            default: () => '确定删除该敏感词吗？',
          }
        ),
      ]);
    },
  },
];

// ====== 分页 ======
const pagination = computed(() => ({
  page: currentPage.value,
  pageSize: pageSize.value,
  itemCount: total.value,
  showSizePicker: true,
  pageSizes: [10, 20, 50, 100],
  prefix: ({ itemCount }) => `共 ${itemCount} 条`,
}));

const categoryOptions = computed(() =>
  (stats.value.categories || []).map((c) => ({ label: `${c.category} (${c.count})`, value: c.category }))
);

// ====== 加载数据 ======
async function loadWords() {
  loading.value = true;
  try {
    const params = {
      page: currentPage.value,
      pageSize: pageSize.value,
      keyword: searchKeyword.value || undefined,
      category: filterCategory.value,
      source: filterSource.value,
      enabled: filterEnabled.value,
    };
    const res = await admin.listSensitiveWords(params);
    words.value = res.data.list || [];
    total.value = res.data.total || 0;
  } catch (err) {
    message.error('加载敏感词列表失败: ' + err.message);
  } finally {
    loading.value = false;
  }
}

async function loadStats() {
  try {
    const res = await admin.getSensitiveWordStats();
    stats.value = res.data;
  } catch {
    // 统计加载失败不阻塞列表
  }
}

function handleSearch() {
  currentPage.value = 1;
  loadWords();
}

function handleReset() {
  searchKeyword.value = '';
  filterCategory.value = null;
  filterSource.value = null;
  filterEnabled.value = null;
  currentPage.value = 1;
  loadWords();
}

function handlePageChange(page) {
  currentPage.value = page;
  loadWords();
}

function handlePageSizeChange(pageSizeVal) {
  pageSize.value = pageSizeVal;
  currentPage.value = 1;
  loadWords();
}

// ====== 操作 ======
async function doAdd() {
  if (!addWords.value.trim()) {
    message.warning('请输入敏感词');
    return false;
  }
  saving.value = true;
  try {
    const res = await admin.createSensitiveWords({ words: addWords.value, category: addCategory.value || '自定义' });
    message.success(res.message || '添加成功');
    showAdd.value = false;
    addWords.value = '';
    loadWords();
    loadStats();
  } catch (err) {
    message.error(err.message || '添加失败');
  } finally {
    saving.value = false;
  }
  return true;
}

function openEdit(record) {
  editId.value = record.id;
  editWord.value = record.word;
  editCategory.value = record.category;
  editEnabled.value = record.enabled;
  showEdit.value = true;
}

async function doEdit() {
  saving.value = true;
  try {
    await admin.updateSensitiveWord(editId.value, {
      word: editWord.value,
      category: editCategory.value,
      enabled: editEnabled.value,
    });
    message.success('已更新');
    showEdit.value = false;
    loadWords();
    loadStats();
  } catch (err) {
    message.error(err.message || '更新失败');
  } finally {
    saving.value = false;
  }
  return true;
}

async function toggleEnabled(record, checked) {
  togglingId.value = record.id;
  try {
    await admin.updateSensitiveWord(record.id, { enabled: checked });
    record.enabled = checked;
    loadStats();
  } catch (err) {
    message.error(err.message || '操作失败');
  } finally {
    togglingId.value = null;
  }
}

async function removeWord(id) {
  try {
    await admin.deleteSensitiveWord(id);
    message.success('已删除');
    loadWords();
    loadStats();
  } catch (err) {
    message.error(err.message || '删除失败');
  }
}

async function doImport() {
  importing.value = true;
  try {
    const res = await admin.importSensitiveWords();
    message.success(res.message || '导入完成');
    loadWords();
    loadStats();
  } catch (err) {
    message.error(err.message || '导入失败');
  } finally {
    importing.value = false;
  }
}

async function doClear() {
  clearing.value = true;
  try {
    const res = await admin.clearSensitiveWords();
    message.success(res.message || '已清空');
    loadWords();
    loadStats();
  } catch (err) {
    message.error(err.message || '清空失败');
  } finally {
    clearing.value = false;
  }
}

async function doTest() {
  if (!testText.value.trim()) {
    message.warning('请输入待检测文本');
    return;
  }
  testing.value = true;
  try {
    const res = await admin.testSensitiveWord({ text: testText.value });
    testResult.value = res.data;
  } catch (err) {
    message.error(err.message || '检测失败');
  } finally {
    testing.value = false;
  }
}

onMounted(() => {
  loadWords();
  loadStats();
});
</script>

<style scoped>
.sensitive-word-manage {
  height: 100%;
}
.muted {
  color: var(--text-3);
}
.small {
  font-size: 12px;
}
.mt-1 {
  margin-top: 4px;
}
.mt-2 {
  margin-top: 8px;
}
.mb-card {
  margin-bottom: 16px;
}
.word-text {
  font-family: monospace;
}
.action-cell {
  display: flex;
  align-items: center;
  gap: 2px;
}
.filter-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: center;
}
.filter-select {
  width: 128px;
  flex: 0 0 auto;
}
.filter-select-wide {
  width: 168px;
}
.filter-search {
  flex: 1 1 240px;
  min-width: 200px;
  max-width: 420px;
}
.filter-actions {
  margin-left: auto;
}
</style>
