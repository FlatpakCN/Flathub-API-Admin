<template>
  <div class="user-roles">
    <!-- 操作栏 -->
    <n-card class="mb-card">
      <n-flex justify="space-between" align="center">
        <n-flex align="center">
          <span class="section-label">角色列表</span>
          <n-tag v-if="roles.length" size="small" :bordered="false">{{ roles.length }} 个角色</n-tag>
        </n-flex>
        <n-button type="primary" @click="openCreateModal">
          <template #icon>
            <n-icon><plus-outlined /></n-icon>
          </template>
          新建角色
        </n-button>
      </n-flex>
    </n-card>

    <!-- 角色表格（全宽） -->
    <n-card class="table-card">
      <n-data-table
        :columns="columns"
        :data="roles"
        :loading="loading"
        row-key="id"
        size="small"
        :pagination="{ pageSize: 50 }"
        :max-height="'calc(100vh - 280px)'"
        :scroll-x="700"
      />
    </n-card>

    <!-- 权限分配 Modal -->
    <n-modal
      v-model:show="permModalVisible"
      preset="dialog"
      :title="permEditingRole ? `权限分配 — ${permEditingRole.name}` : '权限分配'"
      positive-text="保存权限"
      negative-text="关闭"
      :loading="savingPermissions"
      style="width: 680px; max-width: 92vw"
      @positive-click="savePermissions"
    >
      <!-- 系统角色 -->
      <div v-if="permEditingRole?.is_system">
        <n-alert type="info" :show-icon="true">
          <template #header>系统内置角色</template>
          超级管理员拥有全部权限，无需手动分配。此角色不可删除。
        </n-alert>
      </div>
      <!-- 自定义角色 -->
      <template v-else>
        <div v-if="loadingPermissions" style="text-align: center; padding: 40px">
          <n-spin size="medium" />
        </div>
        <template v-else>
          <n-flex class="mb-2">
            <n-button size="small" @click="toggleSelectAll">
              {{ allSelected ? '取消全选' : '全选' }}
            </n-button>
          </n-flex>
          <div v-for="group in permissionGroups" :key="group.group_name" class="perm-group">
            <div class="perm-group-title">{{ group.group_name || '其他' }}</div>
            <n-checkbox-group v-model:value="selectedPermissionIds">
              <n-grid cols="1 s:2 m:3" responsive="screen" :x-gap="8" :y-gap="8">
                <n-gi v-for="perm in group.permissions" :key="perm.id">
                  <n-checkbox :value="perm.id">
                    <n-tooltip v-if="perm.description" trigger="hover">
                      <template #trigger>
                        {{ perm.display_name || perm.name }}
                      </template>
                      {{ perm.description }}
                    </n-tooltip>
                    <template v-else>{{ perm.display_name || perm.name }}</template>
                  </n-checkbox>
                </n-gi>
              </n-grid>
            </n-checkbox-group>
          </div>
          <div v-if="permissionGroups.length === 0" class="perm-empty">
            暂无可用权限
          </div>
        </template>
      </template>
    </n-modal>

    <!-- 新建 / 编辑 Modal -->
    <n-modal
      v-model:show="modalVisible"
      preset="dialog"
      :title="isEditing ? '编辑角色' : '新建角色'"
      positive-text="保存"
      negative-text="取消"
      :loading="modalLoading"
      style="width: 420px; max-width: 92vw"
      @positive-click="handleModalOk"
    >
      <n-form ref="formRef" :model="form" :rules="rules" label-placement="top">
        <n-form-item label="角色名称" path="name">
          <n-input v-model:value="form.name" placeholder="如：编辑、审核员" :maxlength="50" />
        </n-form-item>
        <n-form-item label="描述" path="description">
          <n-input
            v-model:value="form.description"
            type="textarea"
            placeholder="角色描述（选填）"
            :rows="3"
            :maxlength="200"
          />
        </n-form-item>
      </n-form>
    </n-modal>
  </div>
</template>

<script setup>
import { ref, computed, h, onMounted } from 'vue';
import {
  NCard,
  NFlex,
  NTag,
  NButton,
  NIcon,
  NDataTable,
  NModal,
  NAlert,
  NSpin,
  NGrid,
  NGi,
  NCheckboxGroup,
  NCheckbox,
  NTooltip,
  NForm,
  NFormItem,
  NInput,
  NPopconfirm,
  useMessage,
} from 'naive-ui';
import { PlusOutlined } from '@ant-design/icons-vue';
import admin from '../api/admin';

const message = useMessage();

// ====== 角色列表 ======
const roles = ref([]);
const loading = ref(false);

// ====== 权限 ======
const allPermissions = ref([]);
const selectedPermissionIds = ref([]);
const loadingPermissions = ref(false);
const savingPermissions = ref(false);
const permModalVisible = ref(false);
const permEditingRole = ref(null);

// ====== Modal ======
const modalVisible = ref(false);
const modalLoading = ref(false);
const isEditing = ref(false);
const editingId = ref(null);
const formRef = ref(null);

const defaultForm = { name: '', description: '' };
const form = ref({ ...defaultForm });

const rules = {
  name: [
    { required: true, message: '请输入角色名称', trigger: ['input', 'blur'] },
    { max: 50, message: '名称不超过50个字符', trigger: ['input', 'blur'] },
  ],
  description: [{ max: 200, message: '描述不超过200个字符', trigger: ['input', 'blur'] }],
};

// ====== 表格列 ======
const columns = [
  { title: '名称', key: 'name', width: 160, ellipsis: { tooltip: true } },
  { title: '描述', key: 'description', ellipsis: { tooltip: true } },
  {
    title: '用户数',
    key: 'user_count',
    width: 80,
    align: 'center',
    render(row) {
      return h('span', { class: 'user-count' }, row.user_count ?? 0);
    },
  },
  {
    title: '类型',
    key: 'is_system',
    width: 80,
    align: 'center',
    render(row) {
      if (row.is_system) {
        return h(NTag, { type: 'warning', size: 'small', bordered: false }, { default: () => '系统' });
      }
      return h('span', { class: 'muted' }, '自定义');
    },
  },
  {
    title: '创建时间',
    key: 'created_at',
    width: 110,
    render(row) {
      return row.created_at ? new Date(row.created_at).toLocaleDateString() : '-';
    },
  },
  {
    title: '操作',
    key: 'action',
    width: 150,
    fixed: 'right',
    render(row) {
      if (row.name === '超级管理员') return null;
      return h('div', { class: 'action-cell' }, [
        h(
          NButton,
          { quaternary: true, type: 'primary', size: 'small', onClick: () => openPermissionModal(row) },
          { default: () => '权限' }
        ),
        h(
          NButton,
          { quaternary: true, type: 'primary', size: 'small', onClick: () => openEditModal(row) },
          { default: () => '编辑' }
        ),
        h(
          NPopconfirm,
          { onPositiveClick: () => handleDelete(row) },
          {
            trigger: () =>
              h(
                NButton,
                { quaternary: true, type: 'error', size: 'small' },
                { default: () => '删除' }
              ),
            default: () => '确定要删除此角色吗？',
          }
        ),
      ]);
    },
  },
];

// ====== 权限按分组归类 ======
const permissionGroups = computed(() => {
  const groups = {};
  for (const perm of allPermissions.value) {
    const key = perm.group_name || '其他';
    if (!groups[key]) groups[key] = { group_name: key, permissions: [] };
    groups[key].permissions.push(perm);
  }
  return Object.values(groups);
});

const allSelected = computed(() => {
  if (allPermissions.value.length === 0) return false;
  return selectedPermissionIds.value.length === allPermissions.value.length;
});

// ====== 加载角色列表 ======
async function loadRoles() {
  loading.value = true;
  try {
    const res = await admin.listRoles();
    roles.value = res.data || [];
  } catch (err) {
    message.error('加载角色列表失败: ' + err.message);
  } finally {
    loading.value = false;
  }
}

// ====== 打开权限分配 Modal ======
async function openPermissionModal(record) {
  permEditingRole.value = record;
  permModalVisible.value = true;
  if (!record.is_system) {
    await loadPermissions(record.id);
  }
}

async function loadPermissions(roleId) {
  loadingPermissions.value = true;
  try {
    // 并行加载所有权限和当前角色已分配的权限
    const [allRes, assignedRes] = await Promise.all([
      admin.listPermissions(),
      admin.getRolePermissions(roleId),
    ]);
    allPermissions.value = allRes.data || [];
    selectedPermissionIds.value = assignedRes.data || [];
  } catch (err) {
    message.error('加载权限失败: ' + err.message);
  } finally {
    loadingPermissions.value = false;
  }
}

function toggleSelectAll() {
  if (allSelected.value) {
    selectedPermissionIds.value = [];
  } else {
    selectedPermissionIds.value = allPermissions.value.map((p) => p.id);
  }
}

async function savePermissions() {
  if (!permEditingRole.value || permEditingRole.value.is_system) return true;
  savingPermissions.value = true;
  try {
    await admin.updateRolePermissions({
      roleId: permEditingRole.value.id,
      permissionIds: selectedPermissionIds.value,
    });
    message.success('权限分配已更新');
  } catch (err) {
    message.error('保存权限失败: ' + err.message);
  } finally {
    savingPermissions.value = false;
  }
  return true;
}

// ====== 新建 / 编辑 ======
function openCreateModal() {
  isEditing.value = false;
  editingId.value = null;
  form.value = { ...defaultForm };
  formRef.value?.restoreValidation();
  modalVisible.value = true;
}

function openEditModal(record) {
  isEditing.value = true;
  editingId.value = record.id;
  form.value = {
    name: record.name,
    description: record.description || '',
  };
  formRef.value?.restoreValidation();
  modalVisible.value = true;
}

async function handleModalOk() {
  try {
    await formRef.value?.validate();
  } catch {
    return false;
  }

  modalLoading.value = true;
  try {
    if (isEditing.value) {
      await admin.updateRole(editingId.value, {
        name: form.value.name,
        description: form.value.description || undefined,
      });
      message.success('角色更新成功');
    } else {
      await admin.createRole({
        name: form.value.name,
        description: form.value.description || undefined,
      });
      message.success('角色创建成功');
    }
    modalVisible.value = false;
    loadRoles();
  } catch (err) {
    message.error(err.message || '操作失败');
  } finally {
    modalLoading.value = false;
  }
  return true;
}

// ====== 删除 ======
async function handleDelete(record) {
  try {
    await admin.deleteRole(record.id);
    message.success('角色已删除');
    loadRoles();
  } catch (err) {
    message.error(err.message || '删除失败');
  }
}

onMounted(() => {
  loadRoles();
});
</script>

<style scoped>
.user-roles {
  height: 100%;
  display: flex;
  flex-direction: column;
}
.table-card {
  flex: 1;
  min-height: 0;
}
.mb-card {
  margin-bottom: 16px;
}
.section-label {
  font-size: 15px;
  font-weight: 500;
}
.mb-2 {
  margin-bottom: 12px;
}
.perm-group {
  margin-bottom: 20px;
}
.perm-group-title {
  font-weight: 600;
  font-size: 14px;
  color: var(--text-1);
  padding: 4px 0 8px;
  border-bottom: 1px solid var(--card-border);
  margin-bottom: 10px;
}
.perm-empty {
  text-align: center;
  padding: 40px;
  color: var(--text-3);
}
.user-count {
  font-weight: 500;
}
.muted {
  color: var(--text-3);
  font-size: 12px;
}
.action-cell {
  display: flex;
  align-items: center;
  gap: 2px;
}
</style>
