<template>
  <div class="comment-manage">
    <!-- 筛选栏 -->
    <n-card class="mb-card">
      <!-- 筛选栏：flex 自动换行，避免下拉框被挤压截断 -->
      <div class="filter-bar">
        <n-select
          v-model:value="filterTargetType"
          placeholder="评论对象"
          clearable
          class="filter-select"
          :options="targetTypeOptions"
          @update:value="handleSearch"
        />
        <n-select
          v-model:value="filterStatus"
          placeholder="状态"
          clearable
          class="filter-select"
          :options="statusOptions"
          @update:value="handleSearch"
        />
        <n-input
          v-model:value="searchKeyword"
          placeholder="搜索内容 / 评论者"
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
        :data="comments"
        :loading="loading"
        :pagination="pagination"
        row-key="id"
        @update:page="handlePageChange"
        @update:page-size="handlePageSizeChange"
        size="small"
        :scroll-x="1100"
      />
    </n-card>
  </div>
</template>

<script setup>
import { ref, computed, h, onMounted } from 'vue';
import {
  NCard,
  NSelect,
  NInput,
  NButton,
  NFlex,
  NTag,
  NDataTable,
  NPopconfirm,
  NTooltip,
  useMessage,
} from 'naive-ui';
import admin from '../api/admin';

const message = useMessage();

// ====== 数据 ======
const comments = ref([]);
const loading = ref(false);
const currentPage = ref(1);
const pageSize = ref(20);
const total = ref(0);
const searchKeyword = ref('');
const filterStatus = ref(null);
const filterTargetType = ref(null);

const targetTypeOptions = [
  { label: '发行版配置', value: 'distro' },
  { label: '文档', value: 'docs' },
  { label: '应用详情', value: 'app' },
];
const statusOptions = [
  { label: '显示中', value: 'visible' },
  { label: '已隐藏', value: 'hidden' },
];

// ====== 表格列定义 ======
const columns = [
  { title: 'ID', key: 'id', width: 70 },
  {
    title: '评论对象',
    key: 'target',
    width: 200,
    ellipsis: { tooltip: true },
    render(row) {
      return h('span', { class: 'target-cell' }, [
        h(
          NTag,
          { type: targetTypeTagType(row.targetType), size: 'small', bordered: false },
          { default: () => targetTypeLabel(row.targetType) }
        ),
        h('span', { class: 'target-key', title: row.targetKey }, row.targetKey),
      ]);
    },
  },
  {
    title: '评论者',
    key: 'author',
    width: 160,
    render(row) {
      const name = row.author?.displayName || row.author?.username || '-';
      const children = [h('div', null, name)];
      if (row.author?.email) {
        children.push(h('div', { class: 'muted small' }, row.author.email));
      }
      return h('div', null, children);
    },
  },
  {
    title: '内容',
    key: 'content',
    ellipsis: { tooltip: false },
    render(row) {
      return h(
        NTooltip,
        { placement: 'top-left', trigger: 'hover', style: 'max-width: 480px' },
        {
          trigger: () =>
            h('div', { class: 'comment-content' }, [
              row.parentId
                ? h(NTag, { size: 'small', bordered: false, class: 'mr-1' }, { default: () => '回复' })
                : null,
              row.content,
            ]),
          default: () => row.content,
        }
      );
    },
  },
  {
    title: '状态',
    key: 'status',
    width: 100,
    render(row) {
      return h(
        NTag,
        { type: row.status === 'visible' ? 'success' : 'default', size: 'small', bordered: false },
        { default: () => (row.status === 'visible' ? '显示中' : '已隐藏') }
      );
    },
  },
  {
    title: '置顶',
    key: 'is_pinned',
    width: 80,
    align: 'center',
    render(row) {
      if (row.isPinned) {
        return h(
          NTag,
          { type: 'warning', size: 'small', bordered: false },
          { default: () => '置顶' }
        );
      }
      return h('span', { class: 'muted' }, '-');
    },
  },
  {
    title: '发表时间',
    key: 'created_at',
    width: 170,
    render(row) {
      return row.createdAt ? new Date(row.createdAt).toLocaleString() : '-';
    },
  },
  {
    title: '操作',
    key: 'action',
    fixed: 'right',
    width: 210,
    render(row) {
      const btns = [];
      if (row.status === 'visible') {
        btns.push(
          h(
            NButton,
            { type: 'error', quaternary: true, size: 'small', onClick: () => setStatus(row, 'hidden') },
            { default: () => '隐藏' }
          )
        );
      } else {
        btns.push(
          h(
            NButton,
            { quaternary: true, size: 'small', type: 'primary', onClick: () => setStatus(row, 'visible') },
            { default: () => '恢复' }
          )
        );
      }
      if (!row.parentId) {
        btns.push(
          row.isPinned
            ? h(
                NButton,
                { quaternary: true, size: 'small', type: 'primary', onClick: () => setPin(row, false) },
                { default: () => '取消置顶' }
              )
            : h(
                NButton,
                { quaternary: true, size: 'small', type: 'primary', onClick: () => setPin(row, true) },
                { default: () => '置顶' }
              )
        );
      }
      btns.push(
        h(
          NPopconfirm,
          {
            onPositiveClick: () => removeComment(row.id),
          },
          {
            trigger: () =>
              h(
                NButton,
                { type: 'error', quaternary: true, size: 'small' },
                { default: () => '删除' }
              ),
            default: () => '确定删除该评论吗？其下的回复也会一并删除。',
          }
        )
      );
      return h('div', { class: 'action-cell' }, btns);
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

// ====== 对象类型展示 ======
function targetTypeLabel(type) {
  return { distro: '发行版', docs: '文档', app: '应用' }[type] || type;
}
function targetTypeTagType(type) {
  return { distro: 'info', docs: 'success', app: 'warning' }[type] || 'default';
}

// ====== 加载数据 ======
async function loadComments() {
  loading.value = true;
  try {
    const params = {
      page: currentPage.value,
      pageSize: pageSize.value,
      keyword: searchKeyword.value || undefined,
      status: filterStatus.value,
      targetType: filterTargetType.value,
    };
    const res = await admin.listComments(params);
    comments.value = res.data.list || [];
    total.value = res.data.total || 0;
  } catch (err) {
    message.error('加载评论列表失败: ' + err.message);
  } finally {
    loading.value = false;
  }
}

function handleSearch() {
  currentPage.value = 1;
  loadComments();
}

function handleReset() {
  searchKeyword.value = '';
  filterStatus.value = null;
  filterTargetType.value = null;
  currentPage.value = 1;
  loadComments();
}

function handlePageChange(page) {
  currentPage.value = page;
  loadComments();
}

function handlePageSizeChange(pageSizeVal) {
  pageSize.value = pageSizeVal;
  currentPage.value = 1;
  loadComments();
}

// ====== 操作 ======
async function setStatus(record, status) {
  try {
    await admin.setCommentStatus(record.id, status);
    message.success(status === 'hidden' ? '评论已隐藏' : '评论已恢复显示');
    loadComments();
  } catch (err) {
    message.error(err.message || '操作失败');
  }
}

async function setPin(record, pinned) {
  try {
    await admin.setCommentPin(record.id, pinned);
    message.success(pinned ? '已置顶' : '已取消置顶');
    loadComments();
  } catch (err) {
    message.error(err.message || '操作失败');
  }
}

async function removeComment(id) {
  try {
    await admin.deleteComment(id);
    message.success('评论已删除');
    loadComments();
  } catch (err) {
    message.error(err.message || '删除失败');
  }
}

onMounted(loadComments);
</script>

<style scoped>
.comment-manage {
  height: 100%;
}
.muted {
  color: var(--text-3);
}
.small {
  font-size: 12px;
}
.target-cell {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.target-key {
  font-size: 12px;
  color: var(--text-3);
}
.comment-content {
  max-width: 420px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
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
  width: 148px;
  flex: 0 0 auto;
}
.filter-search {
  flex: 1 1 240px;
  min-width: 220px;
  max-width: 420px;
}
.filter-actions {
  margin-left: auto;
}
</style>
