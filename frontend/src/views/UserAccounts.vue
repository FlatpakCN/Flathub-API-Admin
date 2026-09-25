<template>
  <div class="user-accounts">
    <!-- 筛选和操作栏 -->
    <n-card class="mb-card">
      <!-- 筛选栏：flex 自动换行，操作按钮靠右 -->
      <div class="filter-bar">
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
          placeholder="搜索用户名 / 显示名 / 邮箱"
          clearable
          class="filter-search"
          @keyup.enter="handleSearch"
          @clear="handleSearch"
        />
        <n-flex class="filter-actions">
          <n-button type="primary" @click="handleSearch">查询</n-button>
          <n-button @click="handleReset">重置</n-button>
        </n-flex>
        <n-button type="primary" @click="openCreateModal">
          <template #icon>
            <n-icon><plus-outlined /></n-icon>
          </template>
          新建账号
        </n-button>
      </div>
    </n-card>

    <!-- 数据表格 -->
    <n-card>
      <n-data-table
        :columns="columns"
        :data="users"
        :loading="loading"
        :pagination="pagination"
        row-key="id"
        @update:page="handlePageChange"
        @update:page-size="handlePageSizeChange"
        size="small"
        :scroll-x="1200"
      />
    </n-card>

    <!-- 新建 / 编辑 Modal -->
    <n-modal
      v-model:show="modalVisible"
      preset="dialog"
      :title="isEditing ? '编辑账号' : '新建账号'"
      positive-text="保存"
      negative-text="取消"
      :loading="modalLoading"
      style="width: 520px; max-width: 92vw"
      @positive-click="handleModalOk"
    >
      <n-form ref="formRef" :model="form" :rules="rules" label-placement="top">
        <n-form-item label="用户名" path="username">
          <n-input v-model:value="form.username" placeholder="登录用用户名" :disabled="isEditing" />
        </n-form-item>
        <n-form-item label="密码" :path="isEditing ? undefined : 'password'">
          <n-input
            v-model:value="form.password"
            type="password"
            show-password-on="click"
            :placeholder="isEditing ? '留空则不修改密码' : '请输入密码'"
          />
        </n-form-item>
        <n-grid cols="1 s:2" responsive="screen" :x-gap="16">
          <n-gi>
            <n-form-item label="显示名称" path="displayName">
              <n-input v-model:value="form.displayName" placeholder="用户显示名称" />
            </n-form-item>
          </n-gi>
          <n-gi>
            <n-form-item label="邮箱" path="email">
              <n-input v-model:value="form.email" placeholder="邮箱地址" />
            </n-form-item>
          </n-gi>
        </n-grid>
        <n-grid cols="1 s:2" responsive="screen" :x-gap="16">
          <n-gi>
            <n-form-item label="角色" path="roleId">
              <n-select
                v-model:value="form.roleId"
                placeholder="选择角色"
                clearable
                :options="roleOptions"
              />
            </n-form-item>
          </n-gi>
          <n-gi>
            <n-form-item label="状态" path="status">
              <n-radio-group v-model:value="form.status">
                <n-radio value="active">启用</n-radio>
                <n-radio value="disabled">禁用</n-radio>
              </n-radio-group>
            </n-form-item>
          </n-gi>
        </n-grid>
      </n-form>
    </n-modal>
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
  NIcon,
  NTag,
  NDataTable,
  NModal,
  NForm,
  NFormItem,
  NGrid,
  NGi,
  NRadioGroup,
  NRadio,
  NPopconfirm,
  useMessage,
} from 'naive-ui';
import { PlusOutlined } from '@ant-design/icons-vue';
import admin from '../api/admin';

const message = useMessage();

// ====== 数据 ======
const users = ref([]);
const roles = ref([]);
const loading = ref(false);
const currentPage = ref(1);
const pageSize = ref(20);
const total = ref(0);
const searchKeyword = ref('');
const filterStatus = ref(null);

const statusOptions = [
  { label: '启用', value: 'active' },
  { label: '禁用', value: 'disabled' },
];

// ====== Modal ======
const modalVisible = ref(false);
const modalLoading = ref(false);
const isEditing = ref(false);
const editingId = ref(null);
const formRef = ref(null);

const defaultForm = {
  username: '',
  password: '',
  displayName: '',
  email: '',
  roleId: null,
  status: 'active',
};
const form = ref({ ...defaultForm });

const rules = {
  username: { required: true, message: '请输入用户名', trigger: 'blur' },
  password: [
    { required: true, message: '请输入密码', trigger: ['input', 'blur'] },
    { min: 6, message: '密码至少6位', trigger: ['input', 'blur'] },
  ],
};

// ====== 表格列定义 ======
const columns = [
  { title: '用户名', key: 'username', width: 140, ellipsis: { tooltip: true } },
  { title: '显示名称', key: 'display_name', width: 120, ellipsis: { tooltip: true } },
  { title: '邮箱', key: 'email', width: 180, ellipsis: { tooltip: true } },
  {
    title: '角色',
    key: 'role_name',
    width: 110,
    render(row) {
      if (row.username === 'admin') {
        return h(NTag, { type: 'warning', size: 'small', bordered: false }, { default: () => '超级管理员' });
      }
      if (row.role_name) {
        return h(NTag, { type: 'info', size: 'small', bordered: false }, { default: () => row.role_name });
      }
      return h('span', { class: 'muted' }, '-');
    },
  },
  {
    title: '超管',
    key: 'is_super_admin',
    width: 70,
    align: 'center',
    render(row) {
      if (row.is_super_admin) {
        return h(NTag, { type: 'warning', size: 'small', bordered: false }, { default: () => '超管' });
      }
      return h('span', { class: 'muted' }, '-');
    },
  },
  {
    title: 'Jumbotron 账号',
    key: 'logto_binding',
    width: 120,
    align: 'center',
    render(row) {
      if (row.logto_sub) {
        return h(NTag, { type: 'success', size: 'small', bordered: false }, { default: () => '已绑定' });
      }
      return h('span', { class: 'muted' }, '未绑定');
    },
  },
  {
    title: '状态',
    key: 'status',
    width: 80,
    render(row) {
      return h(
        NTag,
        { type: row.status === 'active' ? 'success' : 'error', size: 'small', bordered: false },
        { default: () => (row.status === 'active' ? '启用' : '禁用') }
      );
    },
  },
  {
    title: '最后登录',
    key: 'last_login_at',
    width: 180,
    render(row) {
      return row.last_login_at ? new Date(row.last_login_at).toLocaleString() : '从未登录';
    },
  },
  {
    title: '创建时间',
    key: 'created_at',
    width: 180,
    render(row) {
      return row.created_at ? new Date(row.created_at).toLocaleString() : '-';
    },
  },
  {
    title: '操作',
    key: 'action',
    fixed: 'right',
    width: 250,
    render(row) {
      const btns = [
        h(
          NButton,
          { quaternary: true, type: 'primary', size: 'small', onClick: () => openEditModal(row) },
          { default: () => '编辑' }
        ),
      ];
      if (row.username !== 'admin') {
        if (row.status === 'active') {
          btns.push(
            h(
              NButton,
              { quaternary: true, type: 'error', size: 'small', onClick: () => confirmToggleStatus(row, 'disabled') },
              { default: () => '禁用' }
            )
          );
        } else {
          btns.push(
            h(
              NButton,
              { quaternary: true, type: 'primary', size: 'small', onClick: () => confirmToggleStatus(row, 'active') },
              { default: () => '启用' }
            )
          );
        }
        if (row.logto_sub) {
          btns.push(
            h(
              NPopconfirm,
              { onPositiveClick: () => unbindJumbotron(row.id) },
              {
                trigger: () =>
                  h(
                    NButton,
                    { quaternary: true, type: 'primary', size: 'small' },
                    { default: () => '解绑' }
                  ),
                default: () => '解除绑定后，该用户将无法再用 Jumbotron 账号登录，确定吗？',
              }
            )
          );
        }
        btns.push(
          h(
            NPopconfirm,
            { onPositiveClick: () => deleteUser(row.id) },
            {
              trigger: () =>
                h(
                  NButton,
                  { quaternary: true, type: 'error', size: 'small' },
                  { default: () => '删除' }
                ),
              default: () => '确定要删除此账号吗？',
            }
          )
        );
      }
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

const roleOptions = computed(() => roles.value.map((r) => ({ label: r.name, value: r.id })));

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
  } catch (_) { /* ignore */ }
}

function handleSearch() {
  currentPage.value = 1;
  loadUsers();
}

function handleReset() {
  searchKeyword.value = '';
  filterStatus.value = null;
  currentPage.value = 1;
  loadUsers();
}

function handlePageChange(page) {
  currentPage.value = page;
  loadUsers();
}

function handlePageSizeChange(pageSizeVal) {
  pageSize.value = pageSizeVal;
  currentPage.value = 1;
  loadUsers();
}

// ====== 新建 / 编辑 ======
function openCreateModal() {
  isEditing.value = false;
  editingId.value = null;
  form.value = { ...defaultForm };
  // 创建时密码必填
  rules.password = [
    { required: true, message: '请输入密码', trigger: ['input', 'blur'] },
    { min: 6, message: '密码至少6位', trigger: ['input', 'blur'] },
  ];
  formRef.value?.restoreValidation();
  modalVisible.value = true;
}

function openEditModal(record) {
  isEditing.value = true;
  editingId.value = record.id;
  form.value = {
    username: record.username,
    password: '',
    displayName: record.display_name || '',
    email: record.email || '',
    roleId: record.role_id ?? null,
    status: record.status,
  };
  // 编辑时密码选填
  rules.password = [
    { min: 6, message: '密码至少6位', trigger: ['input', 'blur'] },
  ];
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
      const payload = {};
      if (form.value.displayName) payload.displayName = form.value.displayName;
      if (form.value.email) payload.email = form.value.email;
      if (form.value.roleId !== undefined && form.value.roleId !== null) {
        payload.roleId = form.value.roleId;
      }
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
        roleId: form.value.roleId || undefined,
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
  return true;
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

function confirmToggleStatus(record, newStatus) {
  const label = newStatus === 'active' ? '启用' : '禁用';
  const msgRef = message.loading(`${label}中...`, { duration: 0 });
  admin.updateUser(record.id, { status: newStatus })
    .then(() => {
      msgRef.type = 'success';
      msgRef.content = `账号已${label}`;
      setTimeout(() => msgRef.destroy(), 2000);
      loadUsers();
    })
    .catch((err) => {
      msgRef.type = 'error';
      msgRef.content = `${label}失败: ${err.message}`;
      setTimeout(() => msgRef.destroy(), 3000);
    });
}

onMounted(() => {
  loadUsers();
  loadRoles();
});
</script>

<style scoped>
.user-accounts {
  height: 100%;
}
.muted {
  color: var(--text-3);
}
.mb-card {
  margin-bottom: 16px;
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
