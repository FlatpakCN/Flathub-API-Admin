<template>
  <div class="comment-manage">
    <!-- 筛选栏 -->
    <a-card :bordered="false" style="margin-bottom: 16px">
      <!-- 筛选栏：flex 自动换行，避免下拉框被挤压截断 -->
      <div class="filter-bar">
        <a-select
          v-model:value="filterTargetType"
          placeholder="评论对象"
          allow-clear
          class="filter-select"
          @change="handleSearch"
        >
          <a-select-option value="distro">发行版配置</a-select-option>
          <a-select-option value="docs">文档</a-select-option>
          <a-select-option value="app">应用详情</a-select-option>
        </a-select>
        <a-select
          v-model:value="filterStatus"
          placeholder="状态"
          allow-clear
          class="filter-select"
          @change="handleSearch"
        >
          <a-select-option value="visible">显示中</a-select-option>
          <a-select-option value="hidden">已隐藏</a-select-option>
        </a-select>
        <a-input-search
          v-model:value="searchKeyword"
          placeholder="搜索内容 / 评论者"
          allow-clear
          class="filter-search"
          @search="handleSearch"
          @press-enter="handleSearch"
        />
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
        :data-source="comments"
        :loading="loading"
        :pagination="pagination"
        row-key="id"
        @change="handleTableChange"
        size="middle"
        :scroll="{ x: 1100 }"
      >
        <template #bodyCell="{ column, record }">
          <!-- 评论对象 -->
          <template v-if="column.key === 'target'">
            <a-tag :color="targetTypeColor(record.targetType)">{{ targetTypeLabel(record.targetType) }}</a-tag>
            <span class="target-key" :title="record.targetKey">{{ record.targetKey }}</span>
          </template>
          <!-- 作者 -->
          <template v-if="column.key === 'author'">
            <span>{{ record.author?.displayName || record.author?.username || '-' }}</span>
            <div v-if="record.author?.email" class="muted small">{{ record.author.email }}</div>
          </template>
          <!-- 内容 -->
          <template v-if="column.key === 'content'">
            <a-tooltip :title="record.content" placement="topLeft">
              <div class="comment-content">
                <a-tag v-if="record.parentId" class="mr-1">回复</a-tag>{{ record.content }}
              </div>
            </a-tooltip>
          </template>
          <!-- 状态 -->
          <template v-if="column.key === 'status'">
            <a-badge :status="record.status === 'visible' ? 'success' : 'default'"
                     :text="record.status === 'visible' ? '显示中' : '已隐藏'" />
          </template>
          <!-- 置顶 -->
          <template v-if="column.key === 'is_pinned'">
            <a-tag v-if="record.isPinned" color="gold">置顶</a-tag>
            <span v-else class="muted">-</span>
          </template>
          <!-- 时间 -->
          <template v-if="column.key === 'created_at'">
            {{ record.createdAt ? new Date(record.createdAt).toLocaleString() : '-' }}
          </template>
          <!-- 操作 -->
          <template v-if="column.key === 'action'">
            <a-space>
              <a-button
                type="link" size="small" danger
                v-if="record.status === 'visible'"
                @click="setStatus(record, 'hidden')"
              >隐藏</a-button>
              <a-button
                type="link" size="small"
                v-else
                @click="setStatus(record, 'visible')"
              >恢复</a-button>
              <a-button
                v-if="!record.parentId && !record.isPinned"
                type="link" size="small"
                @click="setPin(record, true)"
              >置顶</a-button>
              <a-button
                v-else-if="!record.parentId && record.isPinned"
                type="link" size="small"
                @click="setPin(record, false)"
              >取消置顶</a-button>
              <a-popconfirm
                title="确定删除该评论吗？其下的回复也会一并删除。"
                ok-text="确认删除"
                cancel-text="取消"
                @confirm="removeComment(record.id)"
              >
                <a-button type="link" size="small" danger>删除</a-button>
              </a-popconfirm>
            </a-space>
          </template>
        </template>
      </a-table>
    </a-card>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue';
import admin from '../api/admin';
import { message } from 'ant-design-vue';

// ====== 数据 ======
const comments = ref([]);
const loading = ref(false);
const currentPage = ref(1);
const pageSize = ref(20);
const total = ref(0);
const searchKeyword = ref('');
const filterStatus = ref(undefined);
const filterTargetType = ref(undefined);

// ====== 表格列定义 ======
const columns = [
  { title: 'ID', dataIndex: 'id', key: 'id', width: 70 },
  { title: '评论对象', key: 'target', width: 200, ellipsis: true },
  { title: '评论者', key: 'author', width: 160 },
  { title: '内容', dataIndex: 'content', key: 'content', ellipsis: true },
  { title: '状态', key: 'status', width: 100 },
  { title: '置顶', key: 'is_pinned', width: 80, align: 'center' },
  { title: '发表时间', key: 'created_at', width: 170 },
  { title: '操作', key: 'action', fixed: 'right', width: 200 },
];

// ====== 分页 ======
const pagination = computed(() => ({
  current: currentPage.value,
  pageSize: pageSize.value,
  total: total.value,
  showSizeChanger: true,
  showTotal: (t) => `共 ${t} 条`,
}));

// ====== 对象类型展示 ======
function targetTypeLabel(type) {
  return { distro: '发行版', docs: '文档', app: '应用' }[type] || type;
}
function targetTypeColor(type) {
  return { distro: 'blue', docs: 'green', app: 'purple' }[type] || 'default';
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
  filterStatus.value = undefined;
  filterTargetType.value = undefined;
  currentPage.value = 1;
  loadComments();
}

function handleTableChange(pagination) {
  currentPage.value = pagination.current;
  pageSize.value = pagination.pageSize;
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
  color: #bfbfbf;
}
.small {
  font-size: 12px;
}
.target-key {
  margin-left: 6px;
  font-size: 12px;
  color: #666;
}
.comment-content {
  max-width: 420px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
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
