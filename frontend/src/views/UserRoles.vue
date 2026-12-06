<template>
  <div class="user-roles">
    <!-- 操作栏 -->
    <a-card :bordered="false" style="margin-bottom: 16px">
      <a-row justify="space-between" align="middle">
        <a-col>
          <a-space>
            <span style="font-size: 15px; font-weight: 500;">角色列表</span>
            <a-tag v-if="roles.length">{{ roles.length }} 个角色</a-tag>
          </a-space>
        </a-col>
        <a-col>
          <a-button type="primary" @click="openCreateModal">
            <template #icon><plus-outlined /></template>
            新建角色
          </a-button>
        </a-col>
      </a-row>
    </a-card>

    <!-- 角色表格（全宽） -->
    <a-card :bordered="false" class="table-card">
      <a-table
        :columns="columns"
        :data-source="roles"
        :loading="loading"
        row-key="id"
        size="middle"
        :pagination="{ pageSize: 50, hideOnSinglePage: true }"
        :scroll="{ y: 'calc(100vh - 280px)' }"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'is_system'">
            <a-tag v-if="record.is_system" color="orange">系统</a-tag>
            <span v-else class="muted">自定义</span>
          </template>
          <template v-if="column.key === 'user_count'">
            <a-badge :count="record.user_count" :overflow-count="999" :show-zero="true" />
          </template>
          <template v-if="column.key === 'created_at'">
            {{ record.created_at ? new Date(record.created_at).toLocaleDateString() : '-' }}
          </template>
          <template v-if="column.key === 'action'">
            <a-space v-if="record.name !== '超级管理员'">
              <a-button v-if="adminUser?.isSuperAdmin" type="link" size="small" @click.stop="openPermissionModal(record)">权限</a-button>
              <a-button type="link" size="small" @click.stop="openEditModal(record)">编辑</a-button>
              <a-popconfirm
                title="确定要删除此角色吗？"
                ok-text="确认删除"
                cancel-text="取消"
                @confirm.stop="handleDelete(record)"
              >
                <a-button
                  type="link"
                  size="small"
                  danger
                  @click.stop
                >
                  删除
                </a-button>
              </a-popconfirm>
            </a-space>
          </template>
        </template>
      </a-table>
    </a-card>

    <!-- 权限分配 Modal -->
    <a-modal
      v-model:open="permModalVisible"
      :title="permEditingRole ? `权限分配 — ${permEditingRole.name}` : '权限分配'"
      :confirm-loading="savingPermissions"
      :width="680"
      @ok="savePermissions"
      ok-text="保存权限"
      cancel-text="关闭"
      destroy-on-close
    >
      <!-- 系统角色 -->
      <div v-if="permEditingRole?.is_system">
        <a-alert
          type="info"
          show-icon
          message="系统内置角色"
          description="超级管理员拥有全部权限，无需手动分配。此角色不可删除。"
          :closable="false"
        />
      </div>
      <!-- 自定义角色 -->
      <template v-else>
        <div v-if="loadingPermissions" style="text-align: center; padding: 40px">
          <a-spin />
        </div>
        <template v-else>
          <a-space style="margin-bottom: 12px">
            <a-button size="small" @click="toggleSelectAll">
              {{ allSelected ? '取消全选' : '全选' }}
            </a-button>
          </a-space>
          <div v-for="group in permissionGroups" :key="group.group_name" class="perm-group">
            <div class="perm-group-title">{{ group.group_name || '其他' }}</div>
            <a-checkbox-group v-model:value="selectedPermissionIds">
              <a-row :gutter="[8, 8]">
                <a-col
                  v-for="perm in group.permissions"
                  :key="perm.id"
                  :xs="24"
                  :sm="12"
                  :md="8"
                >
                  <a-checkbox :value="perm.id">
                    <a-tooltip :title="perm.description || ''">
                      {{ perm.display_name || perm.name }}
                    </a-tooltip>
                  </a-checkbox>
                </a-col>
              </a-row>
            </a-checkbox-group>
          </div>
          <div v-if="permissionGroups.length === 0" class="perm-empty">
            暂无可用权限
          </div>
        </template>
      </template>
    </a-modal>

    <!-- 新建 / 编辑 Modal -->
    <a-modal
      v-model:open="modalVisible"
      :title="isEditing ? '编辑角色' : '新建角色'"
      :confirm-loading="modalLoading"
      @ok="handleModalOk"
      ok-text="保存"
      cancel-text="取消"
      destroy-on-close
      :width="420"
    >
      <a-form ref="formRef" :model="form" :rules="rules" layout="vertical">
        <a-form-item label="角色名称" name="name">
          <a-input v-model:value="form.name" placeholder="如：编辑、审核员" :maxlength="50" />
        </a-form-item>
        <a-form-item label="描述" name="description">
          <a-textarea
            v-model:value="form.description"
            placeholder="角色描述（选填）"
            :rows="3"
            :maxlength="200"
          />
        </a-form-item>
      </a-form>
    </a-modal>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue';
import { adminUser } from '../store/adminSession';
import admin from '../api/admin';
import { message } from 'ant-design-vue';
import { PlusOutlined } from '@ant-design/icons-vue';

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
    { required: true, message: '请输入角色名称', trigger: 'blur' },
    { max: 50, message: '名称不超过50个字符', trigger: 'blur' },
  ],
  description: [{ max: 200, message: '描述不超过200个字符', trigger: 'blur' }],
};

// ====== 表格列 ======
const columns = [
  { title: '名称', dataIndex: 'name', key: 'name', width: 160 },
  { title: '描述', dataIndex: 'description', key: 'description', ellipsis: true },
  { title: '用户数', key: 'user_count', width: 80, align: 'center' },
  { title: '类型', key: 'is_system', width: 80, align: 'center' },
  { title: '创建时间', key: 'created_at', width: 110 },
  { title: '操作', key: 'action', width: 140, fixed: 'right' },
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
  if (!permEditingRole.value || permEditingRole.value.is_system) return;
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
}

// ====== 新建 / 编辑 ======
function openCreateModal() {
  isEditing.value = false;
  editingId.value = null;
  form.value = { ...defaultForm };
  modalVisible.value = true;
}

function openEditModal(record) {
  isEditing.value = true;
  editingId.value = record.id;
  form.value = {
    name: record.name,
    description: record.description || '',
  };
  modalVisible.value = true;
}

async function handleModalOk() {
  try {
    await formRef.value.validate();
  } catch {
    return;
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
  height: 100%;
  display: flex;
  flex-direction: column;
}
.table-card :deep(.ant-card-body) {
  flex: 1;
  padding: 0;
  overflow: hidden;
}
.table-card :deep(.ant-table-wrapper) {
  height: 100%;
}
.table-card :deep(.ant-table) {
  height: 100%;
}
.perm-group {
  margin-bottom: 20px;
}
.perm-group-title {
  font-weight: 600;
  font-size: 14px;
  color: #333;
  padding: 4px 0 8px;
  border-bottom: 1px solid #f0f0f0;
  margin-bottom: 10px;
}
.perm-empty {
  text-align: center;
  padding: 40px;
  color: #999;
}
.muted {
  color: #bfbfbf;
  font-size: 12px;
}
</style>
