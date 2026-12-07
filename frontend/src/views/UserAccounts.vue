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

    <!-- Jumbotron 账号匹配绑定 -->
    <a-card v-if="hasAdminPermission('user:edit')" :bordered="false" style="margin-bottom: 16px">
      <template #title>Jumbotron 账号匹配绑定</template>
      <p class="match-hint">
        打开
        <a v-if="matchExportUrl" :href="matchExportUrl" target="_blank" rel="noopener">账号中心用户列表</a>
        <span v-else>账号中心「用户管理」列表接口</span>
        ，逐页复制返回的 JSON（分页时每页都要，直到 <code>next</code> 为空）粘贴到下面。
        规则：邮箱唯一命中优先，其次用户名唯一命中；已有绑定不动，歧义、冲突自动跳过并报告。
      </p>
      <a-textarea
        v-model:value="matchRaw"
        :rows="6"
        placeholder='粘贴示例：{"users":[{"id":"<uuid>","username":"…","email":"…","state":"active"}],"next":""}'
      />
      <a-space style="margin-top: 12px">
        <a-button :loading="matching" @click="runMatch(false)">匹配预览</a-button>
        <a-popconfirm title="确认按预览规则写库绑定？已有绑定不会被改动。" ok-text="确认绑定" cancel-text="取消" @confirm="runMatch(true)">
          <a-button type="primary" :loading="matching">确认绑定</a-button>
        </a-popconfirm>
        <span v-if="matchReport?.parse?.incomplete" class="match-warning">粘贴内容中存在未复制完的分页（next 非空），清单可能不完整</span>
      </a-space>

      <div v-if="matchReport" class="match-report">
        <a-alert
          :type="matchReport.apply ? 'success' : 'info'"
          show-icon
          :message="matchReport.apply ? '绑定完成' : '匹配预览（未写库）'"
          :description="`账号 ${matchReport.counts.total} · 绑定 ${matchReport.counts.bound} · 未变化 ${matchReport.counts.unchanged} · 未匹配 ${matchReport.counts.noMatch} · 歧义 ${matchReport.counts.ambiguous} · 冲突 ${matchReport.counts.conflict} · 自动重复 ${matchReport.counts.autoDuplicates}`"
        />
        <a-collapse v-if="matchIssues.length" class="match-issues">
          <a-collapse-panel v-for="issue in matchIssues" :key="issue.key" :header="`${issue.label}（${issue.rows.length}）`">
            <div v-for="row in issue.rows" :key="row.subject ?? row.userId" class="match-issue-row">
              <span class="match-issue-subject">{{ row.subject }}</span>
              <span v-if="row.username" class="match-issue-meta">{{ row.username }}</span>
              <span v-if="row.email" class="match-issue-meta">{{ row.email }}</span>
              <span v-if="row.rule" class="match-issue-meta">按{{ row.rule === 'email' ? '邮箱' : '用户名' }}命中</span>
              <span v-if="row.userId" class="match-issue-meta">业务用户 #{{ row.userId }}</span>
              <span v-if="row.boundTo" class="match-issue-meta">已被 {{ row.boundTo }} 绑定</span>
              <span v-if="row.emailUsers?.length" class="match-issue-meta">邮箱命中 #{{ row.emailUsers.join('、#') }}</span>
              <span v-if="row.nameUsers?.length" class="match-issue-meta">用户名命中 #{{ row.nameUsers.join('、#') }}</span>
            </div>
          </a-collapse-panel>
        </a-collapse>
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
          <template v-if="column.key === 'jumbotron_binding'">
            <a-tag v-if="record.jumbotron_sub" color="green">已绑定</a-tag>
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

// ====== Jumbotron 账号匹配 ======
const matchExportUrl = ref('');
const matchRaw = ref('');
const matching = ref(false);
const matchReport = ref(null);
const matchIssues = computed(() => {
  if (!matchReport.value) return [];
  return [
    { key: 'bound', label: '绑定明细', rows: matchReport.value.bound ?? [] },
    { key: 'ambiguous', label: '歧义（命中多个用户，未绑定）', rows: matchReport.value.ambiguous ?? [] },
    { key: 'noMatch', label: '未匹配', rows: matchReport.value.noMatch ?? [] },
    { key: 'conflicts', label: '冲突（目标用户已有其他绑定）', rows: matchReport.value.conflicts ?? [] },
    { key: 'autoDuplicates', label: '自动重复账号（登录时自动创建，待人工合并）', rows: matchReport.value.autoDuplicates ?? [] },
  ].filter((issue) => issue.rows.length);
});

async function loadMatchInfo() {
  try {
    const res = await admin.jumbotronMatchInfo();
    matchExportUrl.value = res.data?.exportUrl || '';
  } catch {
    // 仅影响快捷链接，页面其余功能不受影响
  }
}

async function runMatch(apply) {
  if (!matchRaw.value.trim()) {
    message.warning('请先粘贴账号中心用户列表 JSON');
    return;
  }
  matching.value = true;
  try {
    const res = await admin.jumbotronMatch({ raw: matchRaw.value, apply });
    matchReport.value = res.data;
    if (apply) {
      message.success(`已绑定 ${res.data.counts.bound} 个账号`);
      await loadUsers();
    } else {
      message.info(`预览完成：可绑定 ${res.data.counts.bound} 个，未匹配 ${res.data.counts.noMatch} 个，歧义 ${res.data.counts.ambiguous} 个，冲突 ${res.data.counts.conflict} 个`);
    }
  } catch (err) {
    message.error(err.message || '匹配失败');
  } finally {
    matching.value = false;
  }
}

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
  { title: 'Jumbotron 账号', key: 'jumbotron_binding', width: 110, align: 'center' },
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
  loadMatchInfo();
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
.match-hint {
  margin-bottom: 8px;
  color: #8c8c8c;
  font-size: 13px;
}
.match-warning {
  color: #fa8c16;
  font-size: 13px;
}
.match-report {
  margin-top: 12px;
}
.match-issues {
  margin-top: 12px;
}
.match-issue-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding: 2px 0;
  font-size: 13px;
}
.match-issue-subject {
  font-family: monospace;
}
.match-issue-meta {
  color: #8c8c8c;
}
</style>
