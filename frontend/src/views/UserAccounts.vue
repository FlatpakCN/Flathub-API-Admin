<template>
  <div class="user-accounts">
    <!-- 筛选和操作栏 -->
    <a-card :bordered="false" style="margin-bottom: 16px">
      <!-- 筛选栏：flex 自动换行，操作按钮靠右 -->
      <div class="filter-bar">
        <a-select
          v-model:value="filterStatus"
          placeholder="状态"
          allow-clear
          class="filter-select"
          @change="handleSearch"
        >
          <a-select-option value="active">启用</a-select-option>
          <a-select-option value="disabled">禁用</a-select-option>
        </a-select>
        <a-input-search
          v-model:value="searchKeyword"
          placeholder="搜索用户名 / 显示名 / 邮箱"
          allow-clear
          class="filter-search"
          @search="handleSearch"
          @press-enter="handleSearch"
        />
        <a-space class="filter-actions">
          <a-button type="primary" @click="handleSearch">查询</a-button>
          <a-button @click="handleReset">重置</a-button>
        </a-space>
        <a-button v-if="hasAdminPermission('user:create')" type="primary" @click="openCreateModal">
          <template #icon><plus-outlined /></template>
          新建账号
        </a-button>
      </div>
    </a-card>

    <!-- 数据表格 -->
    <a-card :bordered="false">
      <a-table
        :columns="columns"
        :data-source="users"
        :loading="loading"
        :pagination="pagination"
        row-key="id"
        @change="handleTableChange"
        size="middle"
        :scroll="{ x: 1200 }"
      >
        <template #bodyCell="{ column, record }">
          <!-- 状态 -->
          <template v-if="column.key === 'status'">
            <a-badge :status="record.status === 'active' ? 'success' : 'error'"
                     :text="record.status === 'active' ? '启用' : '禁用'" />
          </template>
          <!-- 超管标识 -->
          <template v-if="column.key === 'is_super_admin'">
            <a-tag v-if="record.is_super_admin" color="gold">超管</a-tag>
            <span v-else class="muted">-</span>
          </template>
          <!-- Jumbotron 账号绑定状态 -->
          <template v-if="column.key === 'logto_binding'">
            <a-tag v-if="record.logto_sub" color="green">已绑定</a-tag>
            <span v-else class="muted">未绑定</span>
          </template>
          <!-- 角色 -->
          <template v-if="column.key === 'role_name'">
            <a-tag v-if="record.is_super_admin" color="gold">超级管理员</a-tag>
            <a-tag v-else-if="record.role_name" color="blue">{{ record.role_name }}</a-tag>
            <span v-else class="muted">-</span>
          </template>
          <!-- 最后登录 -->
          <template v-if="column.key === 'last_login_at'">
            {{ record.last_login_at ? new Date(record.last_login_at).toLocaleString() : '从未登录' }}
          </template>
          <!-- 创建时间 -->
          <template v-if="column.key === 'created_at'">
            {{ record.created_at ? new Date(record.created_at).toLocaleString() : '-' }}
          </template>
          <!-- 操作 -->
          <template v-if="column.key === 'action'">
            <a-space v-if="canManageAccount(record)">
              <a-button v-if="hasAdminPermission('user:edit')" type="link" size="small" @click="openEditModal(record)">编辑</a-button>
              <template v-if="record.id !== adminUser?.id">
                <a-popconfirm v-if="record.status === 'active' && hasAdminPermission('user:edit')"
                  :title="`禁用账号「${record.username}」？`"
                  ok-text="确认禁用" cancel-text="取消" @confirm="toggleStatus(record, 'disabled')">
                  <a-button type="link" size="small" danger :loading="changingStatus.has(record.id)">禁用</a-button>
                </a-popconfirm>
                <a-button v-else-if="hasAdminPermission('user:edit')" type="link" size="small"
                  :loading="changingStatus.has(record.id)" @click="toggleStatus(record, 'active')">启用</a-button>
                <a-popconfirm
                  v-if="record.logto_sub && hasAdminPermission('user:edit')"
                  title="解除绑定后，该用户将无法再用 Jumbotron 账号登录，确定吗？"
                  ok-text="确认解绑"
                  cancel-text="取消"
                  @confirm="unbindJumbotron(record.id)"
                >
                  <a-button type="link" size="small">解绑</a-button>
                </a-popconfirm>
                <a-popconfirm
                  v-if="hasAdminPermission('user:delete')"
                  title="确定要删除此账号吗？"
                  ok-text="确认删除"
                  cancel-text="取消"
                  @confirm="deleteUser(record.id)"
                >
                  <a-button type="link" size="small" danger>删除</a-button>
                </a-popconfirm>
              </template>
            </a-space>
          </template>
        </template>
      </a-table>
    </a-card>

    <!-- 新建 / 编辑 Modal -->
    <a-modal
      v-model:open="modalVisible"
      :title="isEditing ? '编辑账号' : '新建账号'"
      :confirm-loading="modalLoading"
      @ok="handleModalOk"
      ok-text="保存"
      cancel-text="取消"
      destroy-on-close
      :width="520"
    >
      <a-form ref="formRef" :model="form" :rules="rules" layout="vertical">
        <a-form-item label="用户名" name="username">
          <a-input v-model:value="form.username" placeholder="登录用用户名" :disabled="isEditing" />
        </a-form-item>
        <a-form-item label="密码" :name="isEditing ? undefined : 'password'">
          <a-input-password
            v-model:value="form.password"
            :placeholder="isEditing ? '留空则不修改密码' : '请输入密码'"
          />
        </a-form-item>
        <a-row :gutter="16">
          <a-col :span="12">
            <a-form-item label="显示名称" name="displayName">
              <a-input v-model:value="form.displayName" placeholder="用户显示名称" />
            </a-form-item>
          </a-col>
          <a-col :span="12">
            <a-form-item label="邮箱" name="email">
              <a-input v-model:value="form.email" placeholder="邮箱地址" />
            </a-form-item>
          </a-col>
        </a-row>
        <a-row :gutter="16">
          <a-col :span="12">
            <a-form-item v-if="adminUser?.isSuperAdmin" label="角色" name="roleId">
              <a-select
                v-model:value="form.roleId"
                placeholder="选择角色"
                allow-clear
                style="width: 100%"
              >
                <a-select-option v-for="r in roles" :key="r.id" :value="r.id">
                  {{ r.name }}
                </a-select-option>
              </a-select>
            </a-form-item>
          </a-col>
          <a-col :span="12">
            <a-form-item label="状态" name="status">
              <a-radio-group v-model:value="form.status">
                <a-radio value="active">启用</a-radio>
                <a-radio value="disabled" :disabled="editingId === adminUser?.id">禁用</a-radio>
              </a-radio-group>
            </a-form-item>
          </a-col>
        </a-row>
      </a-form>
    </a-modal>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, reactive } from 'vue';
import admin from '../api/admin';
import { adminUser, hasAdminPermission } from '../store/adminSession';
import { message } from 'ant-design-vue';
import { PlusOutlined } from '@ant-design/icons-vue';

// ====== 数据 ======
const users = ref([]);
const roles = ref([]);
const loading = ref(false);
const currentPage = ref(1);
const pageSize = ref(20);
const total = ref(0);
const searchKeyword = ref('');
const filterStatus = ref(undefined);
const changingStatus = reactive(new Set());

// ====== Modal ======
const modalVisible = ref(false);
const modalLoading = ref(false);
const isEditing = ref(false);
const editingId = ref(null);
const originalRoleId = ref(null);

function canManageAccount(account) {
  return adminUser.value?.isSuperAdmin || (!account.is_super_admin && account.role_id == null);
}
const formRef = ref(null);

const defaultForm = {
  username: '',
  password: '',
  displayName: '',
  email: '',
  roleId: undefined,
  status: 'active',
};
const form = ref({ ...defaultForm });

const rules = {
  username: [{ required: true, message: '请输入用户名', trigger: 'blur' }],
  password: [
    { required: true, message: '请输入密码', trigger: 'blur' },
    { min: 6, message: '密码至少6位', trigger: 'blur' },
  ],
};

// ====== 表格列定义 ======
const columns = [
  { title: '用户名', dataIndex: 'username', key: 'username', width: 140 },
  { title: '显示名称', dataIndex: 'display_name', key: 'display_name', width: 120, ellipsis: true },
  { title: '邮箱', dataIndex: 'email', key: 'email', width: 180, ellipsis: true },
  { title: '角色', key: 'role_name', width: 100 },
  { title: '超管', key: 'is_super_admin', width: 70, align: 'center' },
  { title: 'Jumbotron 账号', key: 'logto_binding', width: 110, align: 'center' },
  { title: '状态', key: 'status', width: 80 },
  { title: '最后登录', key: 'last_login_at', width: 180 },
  { title: '创建时间', key: 'created_at', width: 180 },
  { title: '操作', key: 'action', fixed: 'right', width: 240 },
];

// ====== 分页 ======
const pagination = computed(() => ({
  current: currentPage.value,
  pageSize: pageSize.value,
  total: total.value,
  showSizeChanger: true,
  showTotal: (total) => `共 ${total} 条`,
}));

// ====== 加载数据 ======
async function loadUsers() {
  loading.value = true;
  try {
    const params = {
      page: currentPage.value,
      pageSize: pageSize.value,
      keyword: searchKeyword.value || undefined,
      status: filterStatus.value,
    };
    const res = await admin.listUsers(params);
    users.value = res.data.list || [];
    total.value = res.data.total || 0;
  } catch (err) {
    message.error('加载用户列表失败: ' + err.message);
  } finally {
    loading.value = false;
  }
}

async function loadRoles() {
  try {
    const res = await admin.listRoles();
    roles.value = res.data || [];
  } catch (error) {
    message.error('加载角色失败：' + error.message);
  }
}

function handleSearch() {
  currentPage.value = 1;
  loadUsers();
}

function handleReset() {
  searchKeyword.value = '';
  filterStatus.value = undefined;
  currentPage.value = 1;
  loadUsers();
}

function handleTableChange(pagination) {
  currentPage.value = pagination.current;
  pageSize.value = pagination.pageSize;
  loadUsers();
}

// ====== 新建 / 编辑 ======
function openCreateModal() {
  isEditing.value = false;
  editingId.value = null;
  form.value = { ...defaultForm };
  // 创建时密码必填
  rules.password = [
    { required: true, message: '请输入密码', trigger: 'blur' },
    { min: 6, message: '密码至少6位', trigger: 'blur' },
  ];
  modalVisible.value = true;
}

async function openEditModal(record) {
  isEditing.value = true;
  editingId.value = record.id;
  originalRoleId.value = record.role_id;
  form.value = {
    username: record.username,
    password: '',
    displayName: record.display_name || '',
    email: record.email || '',
    roleId: record.role_id,
    status: record.status,
  };
  // 编辑时密码选填
  rules.password = [
    { min: 6, message: '密码至少6位', trigger: 'blur' },
  ];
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
      const payload = {};
      payload.displayName = form.value.displayName;
      payload.email = form.value.email;
      const roleId = form.value.roleId ?? null;
      if (adminUser.value?.isSuperAdmin && roleId !== originalRoleId.value) payload.roleId = roleId;
      if (form.value.status) payload.status = form.value.status;
      if (form.value.password) payload.password = form.value.password;
      await admin.updateUser(editingId.value, payload);
      message.success('账号更新成功');
    } else {
      await admin.createUser({
        username: form.value.username,
        password: form.value.password,
        displayName: form.value.displayName || undefined,
        email: form.value.email || undefined,
        roleId: adminUser.value?.isSuperAdmin ? form.value.roleId ?? undefined : undefined,
        status: form.value.status,
      });
      message.success('账号创建成功');
    }
    modalVisible.value = false;
    loadUsers();
  } catch (err) {
    message.error(err.message || '操作失败');
  } finally {
    modalLoading.value = false;
  }
}

// ====== 删除 / 切换状态 ======
async function deleteUser(id) {
  try {
    await admin.deleteUser(id);
    message.success('账号已删除');
    loadUsers();
  } catch (err) {
    message.error(err.message || '删除失败');
  }
}

async function unbindJumbotron(id) {
  try {
    await admin.unbindUserLogto(id);
    message.success('已解除 Jumbotron 账号绑定');
    loadUsers();
  } catch (err) {
    message.error(err.message || '解绑失败');
  }
}

async function toggleStatus(record, status) {
  if (changingStatus.has(record.id)) return;
  changingStatus.add(record.id);
  const label = status === 'active' ? '启用' : '禁用';
  try {
    await admin.updateUser(record.id, { status });
    message.success(`账号已${label}`);
    await loadUsers();
  } catch (error) {
    message.error(error.message || `${label}账号失败`);
  } finally {
    changingStatus.delete(record.id);
  }
}

onMounted(() => {
  loadUsers();
  if (adminUser.value?.isSuperAdmin) loadRoles();
});
</script>

<style scoped>
.user-accounts {
  height: 100%;
}
.muted {
  color: #bfbfbf;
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
