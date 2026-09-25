<template>
  <div class="user-permissions">
    <!-- 页面头部 -->
    <n-card class="mb-card">
      <n-flex justify="space-between" align="center" wrap>
        <n-flex align="center">
          <span class="section-label">权限定义列表</span>
          <n-tag v-if="allPermissions.length" size="small" :bordered="false">
            {{ allPermissions.length }} 项
          </n-tag>
        </n-flex>
        <n-input
          v-model:value="searchKeyword"
          placeholder="搜索名称或编码"
          clearable
          class="search-input"
        />
      </n-flex>
    </n-card>

    <!-- 权限分组展示 -->
    <n-spin :show="loading">
      <template v-for="group in filteredGroups" :key="group.group_name">
        <n-card class="perm-group-card">
          <template #header>
            <div class="group-header" @click="toggleGroup(group.group_name)">
              <n-icon
                class="group-arrow"
                :class="{ collapsed: collapsedGroups.has(group.group_name) }"
                :size="14"
              >
                <caret-down-outlined />
              </n-icon>
              <span class="group-title">{{ group.group_name }}</span>
              <n-tag size="small" :bordered="false" class="group-count">
                {{ group.permissions.length }}
              </n-tag>
            </div>
          </template>
          <div v-show="!collapsedGroups.has(group.group_name)">
            <n-data-table
              :data="group.permissions"
              :columns="permColumns"
              :pagination="false"
              row-key="id"
              size="small"
              :scroll-x="700"
            />
          </div>
        </n-card>
      </template>
      <n-empty v-if="!loading && filteredGroups.length === 0" description="无匹配权限" class="perm-empty" />
    </n-spin>
  </div>
</template>

<script setup>
import { ref, computed, h, onMounted } from 'vue';
import { NCard, NFlex, NTag, NInput, NSpin, NIcon, NDataTable, NEmpty } from 'naive-ui';
import { CaretDownOutlined } from '@ant-design/icons-vue';
import admin from '../api/admin';

const allPermissions = ref([]);
const loading = ref(false);
const searchKeyword = ref('');
const collapsedGroups = ref(new Set());

const permColumns = [
  {
    title: '编码',
    key: 'code',
    width: 200,
    render(row) {
      return h('code', { class: 'perm-code' }, row.code);
    },
  },
  { title: '名称', key: 'name', width: 180 },
  {
    title: '描述',
    key: 'description',
    render(row) {
      return row.description || '-';
    },
  },
];

const filteredGroups = computed(() => {
  const kw = searchKeyword.value.trim().toLowerCase();
  const groups = {};
  for (const perm of allPermissions.value) {
    if (kw && !perm.name.toLowerCase().includes(kw) && !perm.code.toLowerCase().includes(kw)) {
      continue;
    }
    const key = perm.group_name || '其他';
    if (!groups[key]) groups[key] = { group_name: key, permissions: [] };
    groups[key].permissions.push(perm);
  }
  return Object.values(groups);
});

function toggleGroup(name) {
  const s = new Set(collapsedGroups.value);
  if (s.has(name)) s.delete(name);
  else s.add(name);
  collapsedGroups.value = s;
}

async function loadData() {
  loading.value = true;
  try {
    const res = await admin.listPermissions();
    allPermissions.value = res.data || [];
  } catch (err) {
    console.error('加载权限列表失败:', err);
  } finally {
    loading.value = false;
  }
}

onMounted(loadData);
</script>

<style scoped>
.user-permissions {
  height: 100%;
}
.mb-card {
  margin-bottom: 16px;
}
.section-label {
  font-size: 15px;
  font-weight: 500;
}
.search-input {
  width: 260px;
  max-width: 100%;
}
.perm-group-card {
  margin-bottom: 12px;
}
.group-header {
  display: flex;
  align-items: center;
  cursor: pointer;
  user-select: none;
}
.group-arrow {
  margin-right: 8px;
  transition: transform 0.2s;
}
.group-arrow.collapsed {
  transform: rotate(-90deg);
}
.group-title {
  font-weight: 600;
  font-size: 14px;
}
.group-count {
  margin-left: 8px;
}
.perm-code {
  background: var(--page-bg);
  padding: 1px 6px;
  border-radius: 3px;
  font-size: 12px;
  color: var(--text-2);
}
.perm-empty {
  padding: 60px 0;
}
</style>
