<template>
  <div class="user-operations">
    <!-- 操作栏 -->
    <a-card :bordered="false" style="margin-bottom: 16px">
      <a-row justify="space-between" align="middle">
        <a-col>
          <a-space>
            <span style="font-size: 15px; font-weight: 500;">操作项列表</span>
            <a-tag v-if="operations.length">{{ operations.length }} 项</a-tag>
          </a-space>
        </a-col>
        <a-col>
          <a-space>
            <a-input-search
              v-model:value="searchKeyword"
              placeholder="搜索名称或编码"
              allow-clear
              style="width: 240px"
              @search="searchKeyword = $event"
            />
            <a-button type="primary" @click="openCreateModal">
              <template #icon><plus-outlined /></template>
              新建操作
            </a-button>
          </a-space>
        </a-col>
      </a-row>
    </a-card>

    <!-- 数据表格 -->
    <a-card :bordered="false">
      <a-table
        :columns="columns"
        :data-source="filteredOperations"
        :loading="loading"
        row-key="id"
        size="middle"
        :pagination="{ pageSize: 50, hideOnSinglePage: true }"
        :scroll="{ x: 700, y: 'calc(100vh - 280px)' }"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'code'">
            <code class="op-code">{{ record.code }}</code>
          </template>
          <template v-if="column.key === 'is_system'">
            <a-tag v-if="record.is_system" color="orange">系统</a-tag>
            <span v-else class="muted">自定义</span>
          </template>
          <template v-if="column.key === 'description'">
            {{ record.description || '-' }}
          </template>
          <template v-if="column.key === 'action'">
            <a-space>
              <a-button type="link" size="small" @click="openEditModal(record)">编辑</a-button>
              <a-popconfirm
                title="确定要删除此操作项吗？"
                ok-text="确认删除"
                cancel-text="取消"
                @confirm="handleDelete(record)"
              >
                <a-button type="link" size="small" danger :disabled="record.is_system">删除</a-button>
              </a-popconfirm>
            </a-space>
          </template>
        </template>
      </a-table>
    </a-card>

    <!-- 新建 / 编辑 Modal -->
    <a-modal
      v-model:open="modalVisible"
      :title="isEditing ? '编辑操作' : '新建操作'"
      :confirm-loading="modalLoading"
      @ok="handleModalOk"
      ok-text="保存"
      cancel-text="取消"
      destroy-on-close
      :width="480"
    >
      <a-form ref="formRef" :model="form" :rules="rules" layout="vertical">
        <a-form-item label="操作编码" name="code">
          <a-input
            v-model:value="form.code"
            placeholder="如：app:publish"
            :disabled="isEditing"
            maxlength="100"
          />
        </a-form-item>
        <a-form-item label="操作名称" name="name">
          <a-input v-model:value="form.name" placeholder="如：发布应用" maxlength="100" />
        </a-form-item>
        <a-form-item label="描述" name="description">
          <a-textarea
            v-model:value="form.description"
            placeholder="操作描述（选填）"
            :rows="3"
            maxlength="200"
          />
        </a-form-item>
      </a-form>
    </a-modal>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue';
import admin from '../api/admin';
import { message } from 'ant-design-vue';
import { PlusOutlined } from '@ant-design/icons-vue';

const operations = ref([]);
const loading = ref(false);
const searchKeyword = ref('');

// Modal
const modalVisible = ref(false);
const modalLoading = ref(false);
const isEditing = ref(false);
const editingId = ref(null);
const formRef = ref(null);

const defaultForm = { code: '', name: '', description: '' };
const form = ref({ ...defaultForm });

const rules = {
  code: [
    { required: true, message: '请输入操作编码', trigger: 'blur' },
    { max: 100, message: '编码不超过100个字符', trigger: 'blur' },
  ],
  name: [
    { required: true, message: '请输入操作名称', trigger: 'blur' },
    { max: 100, message: '名称不超过100个字符', trigger: 'blur' },
  ],
  description: [{ max: 200, message: '描述不超过200个字符', trigger: 'blur' }],
};

const columns = [
  { title: '编码', dataIndex: 'code', key: 'code', width: 200 },
  { title: '名称', dataIndex: 'name', key: 'name', width: 180 },
  { title: '描述', key: 'description', ellipsis: true },
  { title: '类型', key: 'is_system', width: 80, align: 'center' },
  { title: '操作', key: 'action', width: 140, fixed: 'right' },
];

const filteredOperations = computed(() => {
  const kw = searchKeyword.value.trim().toLowerCase();
  if (!kw) return operations.value;
  return operations.value.filter(
    (op) => op.name.toLowerCase().includes(kw) || op.code.toLowerCase().includes(kw)
  );
});

async function loadOperations() {
  loading.value = true;
  try {
    const res = await admin.listOperations();
    operations.value = res.data || [];
  } catch (err) {
    message.error('加载操作列表失败: ' + err.message);
  } finally {
    loading.value = false;
  }
}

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
    code: record.code,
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
    const payload = {
      code: form.value.code,
      name: form.value.name,
      description: form.value.description || undefined,
    };
    if (isEditing.value) {
      await admin.updateOperation(editingId.value, payload);
      message.success('操作更新成功');
    } else {
      await admin.createOperation(payload);
      message.success('操作创建成功');
    }
    modalVisible.value = false;
    loadOperations();
  } catch (err) {
    message.error(err.message || '操作失败');
  } finally {
    modalLoading.value = false;
  }
}

async function handleDelete(record) {
  try {
    await admin.deleteOperation(record.id);
    message.success('操作已删除');
    loadOperations();
  } catch (err) {
    message.error(err.message || '删除失败');
  }
}

onMounted(loadOperations);
</script>

<style scoped>
.user-operations {
  height: 100%;
}
.op-code {
  background: #f5f5f5;
  padding: 1px 6px;
  border-radius: 3px;
  font-size: 12px;
  color: #666;
}
.muted {
  color: #bfbfbf;
  font-size: 12px;
}
</style>
