<template>
  <div class="user-permissions">
    <!-- 页面头部 -->
    <a-card :bordered="false" style="margin-bottom: 16px">
      <a-row justify="space-between" align="middle">
        <a-col>
          <a-space>
            <span style="font-size: 15px; font-weight: 500;">权限定义列表</span>
            <a-tag v-if="allPermissions.length">{{ allPermissions.length }} 项</a-tag>
          </a-space>
        </a-col>
        <a-col>
          <a-input-search
            v-model:value="searchKeyword"
            placeholder="搜索名称或编码"
            allow-clear
            style="width: 260px"
            @search="searchKeyword = $event"
          />
        </a-col>
      </a-row>
    </a-card>

    <!-- 权限分组展示 -->
    <a-spin :spinning="loading">
      <template v-for="group in filteredGroups" :key="group.group_name">
        <a-card
          :bordered="false"
          :class="['perm-group-card', { 'group-collapsed': collapsedGroups.has(group.group_name) }]"
        >
          <template #title>
            <div class="group-header" @click="toggleGroup(group.group_name)">
              <caret-down-outlined
                :rotate="collapsedGroups.has(group.group_name) ? -90 : 0"
                style="margin-right: 8px; font-size: 12px; transition: transform 0.2s;"
              />
              <span class="group-title">{{ group.group_name }}</span>
              <a-tag style="margin-left: 8px">{{ group.permissions.length }}</a-tag>
            </div>
          </template>
          <div v-show="!collapsedGroups.has(group.group_name)" class="group-perms">
            <a-table
              :data-source="group.permissions"
              :columns="permColumns"
              :pagination="false"
              row-key="id"
              size="small"
              :scroll="{ x: 700 }"
            >
              <template #bodyCell="{ column, record }">
                <template v-if="column.key === 'code'">
                  <code class="perm-code">{{ record.code }}</code>
                </template>
                <template v-if="column.key === 'description'">
                  {{ record.description || '-' }}
                </template>
              </template>
            </a-table>
          </div>
        </a-card>
      </template>
      <a-empty v-if="!loading && filteredGroups.length === 0" description="无匹配权限" />
    </a-spin>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue';
import admin from '../api/admin';
import { CaretDownOutlined } from '@ant-design/icons-vue';

const allPermissions = ref([]);
const loading = ref(false);
const searchKeyword = ref('');
const collapsedGroups = ref(new Set());

const permColumns = [
  { title: '编码', dataIndex: 'code', key: 'code', width: 200 },
  { title: '名称', dataIndex: 'name', key: 'name', width: 180 },
  { title: '描述', key: 'description' },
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
.perm-group-card {
  margin-bottom: 12px;
}
.perm-group-card.group-collapsed :deep(.ant-card-body) {
  display: none;
}
.perm-group-card :deep(.ant-card-head) {
  padding: 0 16px;
  min-height: 44px;
  cursor: pointer;
  user-select: none;
}
.perm-group-card :deep(.ant-card-head-title) {
  padding: 10px 0;
}
.perm-group-card :deep(.ant-card-body) {
  padding: 0;
}
.group-header {
  display: flex;
  align-items: center;
}
.group-title {
  font-weight: 600;
  font-size: 14px;
}
.group-perms :deep(.ant-table-thead > tr > th) {
  background: #fafafa;
  font-size: 12px;
}
.group-perms :deep(.ant-table-tbody > tr > td) {
  padding: 6px 12px;
}
.perm-code {
  background: #f5f5f5;
  padding: 1px 6px;
  border-radius: 3px;
  font-size: 12px;
  color: #666;
}
</style>
