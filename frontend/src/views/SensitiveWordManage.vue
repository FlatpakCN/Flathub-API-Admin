<template>
  <div class="sensitive-word-manage">
    <!-- 统计卡片 -->
    <a-row :gutter="[12, 12]" style="margin-bottom: 16px">
      <a-col :xs="8" :md="3">
        <a-card size="small"><a-statistic title="词库总数" :value="stats.total" /></a-card>
      </a-col>
      <a-col :xs="8" :md="3">
        <a-card size="small"><a-statistic title="已启用" :value="stats.enabled" :value-style="{ color: '#52c41a' }" /></a-card>
      </a-col>
      <a-col :xs="8" :md="3">
        <a-card size="small"><a-statistic title="已停用" :value="stats.total - stats.enabled" /></a-card>
      </a-col>
      <a-col :xs="16" :md="7">
        <a-card size="small">
          <a-statistic title="匹配引擎" :value="stats.engine?.loaded ? '运行中' : '未加载'"
                       :value-style="{ color: stats.engine?.loaded ? '#52c41a' : '#cf1322', fontSize: '16px' }" />
          <div class="muted small mt-1">已加载 {{ stats.engine?.wordCount ?? 0 }} 词</div>
        </a-card>
      </a-col>
      <a-col :xs="24" :md="8">
        <a-card size="small">
          <div class="muted small">预设词库 {{ stats.preset }} · 自定义 {{ stats.custom }}</div>
          <div class="mt-1">
            <a-space wrap :size="[8, 8]">
              <a-button type="primary" size="small" @click="showAdd = true">添加敏感词</a-button>
              <a-popconfirm title="重新导入预设词库？只补齐缺失词，不影响已有词的启停状态。" @confirm="doImport">
                <a-button size="small" :loading="importing">重新导入词库</a-button>
              </a-popconfirm>
              <a-popconfirm
                title="确定清空词库？将删除全部预设与自定义敏感词，清空后可重新导入。"
                ok-text="确认清空"
                cancel-text="取消"
                @confirm="doClear"
              >
                <a-button danger size="small" :loading="clearing">清空词库</a-button>
              </a-popconfirm>
              <a-button size="small" @click="showTest = true">匹配测试</a-button>
            </a-space>
          </div>
        </a-card>
      </a-col>
    </a-row>

    <!-- 筛选栏 -->
    <a-card :bordered="false" style="margin-bottom: 16px">
      <!-- 筛选栏：flex 自动换行，避免下拉框被挤压截断 -->
      <div class="filter-bar">
        <a-select v-model:value="filterCategory" placeholder="分类" allow-clear show-search
                  :options="categoryOptions" class="filter-select filter-select-wide" @change="handleSearch" />
        <a-select v-model:value="filterSource" placeholder="来源" allow-clear class="filter-select" @change="handleSearch">
          <a-select-option value="preset">预设词库</a-select-option>
          <a-select-option value="custom">自定义</a-select-option>
        </a-select>
        <a-select v-model:value="filterEnabled" placeholder="状态" allow-clear class="filter-select" @change="handleSearch">
          <a-select-option value="true">已启用</a-select-option>
          <a-select-option value="false">已停用</a-select-option>
        </a-select>
        <a-input-search v-model:value="searchKeyword" placeholder="搜索敏感词" allow-clear
                        class="filter-search" @search="handleSearch" @press-enter="handleSearch" />
        <a-space class="filter-actions">
          <a-button type="primary" @click="handleSearch">查询</a-button>
          <a-button @click="handleReset">重置</a-button>
        </a-space>
      </div>
    </a-card>

    <!-- 数据表格 -->
    <a-card :bordered="false">
      <a-table
        :columns="columns"
        :data-source="words"
        :loading="loading"
        :pagination="pagination"
        row-key="id"
        size="middle"
        @change="handleTableChange"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'word'">
            <span class="word-text">{{ record.word }}</span>
          </template>
          <template v-if="column.key === 'category'">
            <a-tag color="blue">{{ record.category }}</a-tag>
          </template>
          <template v-if="column.key === 'source'">
            <a-tag :color="record.source === 'preset' ? 'purple' : 'green'">
              {{ record.source === 'preset' ? '预设词库' : '自定义' }}
            </a-tag>
          </template>
          <template v-if="column.key === 'enabled'">
            <a-switch :checked="record.enabled" size="small"
                      :loading="togglingId === record.id"
                      @change="(checked) => toggleEnabled(record, checked)" />
          </template>
          <template v-if="column.key === 'created_at'">
            {{ record.createdAt ? new Date(record.createdAt).toLocaleString() : '-' }}
          </template>
          <template v-if="column.key === 'action'">
            <a-space>
              <a-button type="link" size="small" @click="openEdit(record)">编辑</a-button>
              <a-popconfirm title="确定删除该敏感词吗？" ok-text="删除" cancel-text="取消" @confirm="removeWord(record.id)">
                <a-button type="link" size="small" danger>删除</a-button>
              </a-popconfirm>
            </a-space>
          </template>
        </template>
      </a-table>
    </a-card>

    <!-- 添加敏感词弹窗 -->
    <a-modal v-model:open="showAdd" title="添加敏感词" @ok="doAdd" :confirm-loading="saving">
      <a-form layout="vertical">
        <a-form-item label="敏感词（每行一个，支持中英文逗号分隔批量添加）">
          <a-textarea v-model:value="addWords" :rows="6" placeholder="敏感词1&#10;敏感词2" />
        </a-form-item>
        <a-form-item label="分类">
          <a-input v-model:value="addCategory" placeholder="默认：自定义" allow-clear />
        </a-form-item>
      </a-form>
    </a-modal>

    <!-- 编辑弹窗 -->
    <a-modal v-model:open="showEdit" title="编辑敏感词" @ok="doEdit" :confirm-loading="saving">
      <a-form layout="vertical">
        <a-form-item label="敏感词">
          <a-input v-model:value="editWord" />
        </a-form-item>
        <a-form-item label="分类">
          <a-input v-model:value="editCategory" />
        </a-form-item>
        <a-form-item label="启用">
          <a-switch v-model:checked="editEnabled" />
        </a-form-item>
      </a-form>
    </a-modal>

    <!-- 匹配测试弹窗 -->
    <a-modal v-model:open="showTest" title="匹配测试" :footer="null">
      <a-textarea v-model:value="testText" :rows="4" placeholder="输入一段文本测试是否命中敏感词" />
      <div class="mt-2">
        <a-button type="primary" size="small" :loading="testing" @click="doTest">检测</a-button>
      </div>
      <a-alert v-if="testResult !== null" class="mt-2" :type="testResult.hit ? 'error' : 'success'"
               :message="testResult.hit ? `命中敏感词（分类：${testResult.category || '未知'}）` : '未命中敏感词'" show-icon />
    </a-modal>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue';
import admin from '../api/admin';
import { message } from 'ant-design-vue';

// ====== 数据 ======
const words = ref([]);
const loading = ref(false);
const currentPage = ref(1);
const pageSize = ref(20);
const total = ref(0);
const searchKeyword = ref('');
const filterCategory = ref(undefined);
const filterSource = ref(undefined);
const filterEnabled = ref(undefined);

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
  { title: 'ID', dataIndex: 'id', key: 'id', width: 70 },
  { title: '敏感词', dataIndex: 'word', key: 'word', ellipsis: true },
  { title: '分类', key: 'category', width: 160 },
  { title: '来源', key: 'source', width: 100 },
  { title: '启用', key: 'enabled', width: 80, align: 'center' },
  { title: '添加时间', key: 'created_at', width: 170 },
  { title: '操作', key: 'action', width: 130 },
];

// ====== 分页 ======
const pagination = computed(() => ({
  current: currentPage.value,
  pageSize: pageSize.value,
  total: total.value,
  showSizeChanger: true,
  showTotal: (t) => `共 ${t} 条`,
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
  filterCategory.value = undefined;
  filterSource.value = undefined;
  filterEnabled.value = undefined;
  currentPage.value = 1;
  loadWords();
}

function handleTableChange(p) {
  currentPage.value = p.current;
  pageSize.value = p.pageSize;
  loadWords();
}

// ====== 操作 ======
async function doAdd() {
  if (!addWords.value.trim()) {
    message.warning('请输入敏感词');
    return;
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
  color: #bfbfbf;
}
.small {
  font-size: 12px;
}
.word-text {
  font-family: monospace;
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
