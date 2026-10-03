<template>
  <div class="user-collection-manage">
    <!-- 筛选栏 -->
    <a-card :bordered="false" style="margin-bottom: 16px">
      <div class="filter-bar">
        <a-input-search
          v-model:value="searchKeyword"
          placeholder="搜索应用集名称 / 说明 / 作者"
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
        :data-source="collections"
        :loading="loading"
        :pagination="pagination"
        row-key="id"
        @change="handleTableChange"
        size="middle"
        :scroll="{ x: 1000 }"
      >
        <template #bodyCell="{ column, record }">
          <!-- 名称 + 说明 -->
          <template v-if="column.key === 'name'">
            <div class="collection-name">{{ record.name }}</div>
            <div v-if="record.description" class="muted small collection-desc">{{ record.description }}</div>
            <div v-else class="muted small">暂无说明</div>
          </template>
          <!-- 作者 -->
          <template v-if="column.key === 'owner'">
            <span>{{ record.owner?.displayName || record.owner?.username || '-' }}</span>
            <div v-if="record.owner?.username" class="muted small">@{{ record.owner.username }}</div>
          </template>
          <!-- 应用数 -->
          <template v-if="column.key === 'appCount'">
            <a-tag>{{ record.appCount }} 个应用</a-tag>
          </template>
          <!-- 更新时间 -->
          <template v-if="column.key === 'updated_at'">
            {{ record.updatedAt ? new Date(record.updatedAt).toLocaleString() : '-' }}
            <div class="muted small">创建：{{ record.createdAt ? new Date(record.createdAt).toLocaleDateString() : '-' }}</div>
          </template>
          <!-- 操作 -->
          <template v-if="column.key === 'action'">
            <a-space>
              <a-button type="link" size="small" @click="openFront(record.id)">前台查看</a-button>
              <a-popconfirm
                title="确定删除该应用集吗？其中的应用引用会一并移除，应用本身不受影响。"
                ok-text="确认删除"
                cancel-text="取消"
                @confirm="removeCollection(record)"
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
/**
 * 用户应用集管理：查看 / 搜索 / 删除违规应用集
 * 权限：collection:view 查看、collection:edit 删除（超管放行）
 */
import { ref, reactive, onMounted } from 'vue';
import { message } from 'ant-design-vue';
import admin from '../api/admin.js';

const loading = ref(false);
const collections = ref([]);
const searchKeyword = ref('');
// 表格分页回传的当前页码 / 每页条数（查询时带上，避免翻页丢筛选）
const pageInfo = reactive({ page: 1, pageSize: 20 });

const pagination = reactive({
  current: 1,
  pageSize: 20,
  total: 0,
  showSizeChanger: true,
  showTotal: (total) => `共 ${total} 个应用集`,
});

const columns = [
  { title: '名称 / 说明', key: 'name', width: 320 },
  { title: '作者', key: 'owner', width: 160 },
  { title: '应用数', key: 'appCount', width: 100, align: 'center' },
  { title: '更新时间', key: 'updated_at', width: 200 },
  { title: '操作', key: 'action', width: 170, fixed: 'right' },
];

async function load() {
  loading.value = true;
  try {
    const params = {
      page: pageInfo.page,
      pageSize: pageInfo.pageSize,
    };
    if (searchKeyword.value.trim()) params.keyword = searchKeyword.value.trim();
    // 拦截器返回完整响应体 { code, message, data }，列表在 res.data 里
    const res = await admin.listUserCollections(params);
    collections.value = res.data?.list || [];
    pagination.total = res.data?.total || 0;
    pagination.current = res.data?.page || pageInfo.page;
    pagination.pageSize = res.data?.pageSize || pageInfo.pageSize;
  } catch (e) {
    message.error(e?.message || '获取应用集列表失败');
  } finally {
    loading.value = false;
  }
}

function handleSearch() {
  pageInfo.page = 1;
  load();
}

function handleReset() {
  searchKeyword.value = '';
  pageInfo.page = 1;
  load();
}

function handleTableChange(pager) {
  pageInfo.page = pager.current;
  pageInfo.pageSize = pager.pageSize;
  load();
}

/** 前台应用集详情页地址（apps 站） */
function openFront(id) {
  window.open(`https://apps.flatpak.cn/collections/${id}`, '_blank', 'noopener');
}

async function removeCollection(record) {
  try {
    await admin.deleteUserCollection(record.id);
    message.success(`已删除应用集「${record.name}」`);
    // 删除后当前页可能只剩这一条：回退一页再加载
    if (collections.value.length === 1 && pageInfo.page > 1) pageInfo.page -= 1;
    load();
  } catch (e) {
    message.error(e?.message || '删除失败');
  }
}

onMounted(load);
</script>

<style scoped>
.filter-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
}

.filter-search {
  width: 320px;
}

.filter-actions {
  margin-left: auto;
}

.collection-name {
  font-weight: 500;
}

.collection-desc {
  max-width: 300px;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.muted {
  color: rgba(0, 0, 0, 0.45);
}

.small {
  font-size: 12px;
}
</style>
