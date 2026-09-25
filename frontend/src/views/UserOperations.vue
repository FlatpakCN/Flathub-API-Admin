<template>
  <div class="user-operations">
    <!-- 操作栏 -->
    <n-card class="mb-card">
      <n-flex justify="space-between" align="center" wrap>
        <n-flex align="center">
          <span class="section-label">操作项列表</span>
          <n-tag v-if="operations.length" size="small" :bordered="false">
            {{ operations.length }} 项
          </n-tag>
        </n-flex>
        <n-flex align="center" wrap>
          <n-input
            v-model:value="searchKeyword"
            placeholder="搜索名称或编码"
            clearable
            class="search-input"
          />
          <n-button type="primary" @click="openCreateModal">
            <template #icon>
              <n-icon><plus-outlined /></n-icon>
            </template>
            新建操作
          </n-button>
        </n-flex>
      </n-flex>
    </n-card>

    <!-- 数据表格 -->
    <n-card>
      <n-data-table
        :columns="columns"
        :data="filteredOperations"
        :loading="loading"
        row-key="id"
        size="small"
        :pagination="tablePagination"
        :max-height="'calc(100vh - 280px)'"
        :scroll-x="700"
      />
    </n-card>

    <!-- 新建 / 编辑 Modal -->
    <n-modal
      v-model:show="modalVisible"
      preset="dialog"
      :title="isEditing ? '编辑操作' : '新建操作'"
      positive-text="保存"
      negative-text="取消"
      :loading="modalLoading"
      style="width: 480px; max-width: 92vw"
      @positive-click="handleModalOk"
    >
      <n-form ref="formRef" :model="form" :rules="rules" label-placement="top">
        <n-form-item label="操作编码" path="code">
          <n-input
            v-model:value="form.code"
            placeholder="如：app:publish"
            :disabled="isEditing"
            :maxlength="100"
          />
        </n-form-item>
        <n-form-item label="操作名称" path="name">
          <n-input v-model:value="form.name" placeholder="如：发布应用" :maxlength="100" />
        </n-form-item>
        <n-form-item label="描述" path="description">
          <n-input
            v-model:value="form.description"
            type="textarea"
            placeholder="操作描述（选填）"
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
  NInput,
  NButton,
  NIcon,
  NDataTable,
  NModal,
  NForm,
  NFormItem,
  NPopconfirm,
  useMessage,
} from 'naive-ui';
import { PlusOutlined } from '@ant-design/icons-vue';
import admin from '../api/admin';

const message = useMessage();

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
    { required: true, message: '请输入操作编码', trigger: ['input', 'blur'] },
    { max: 100, message: '编码不超过100个字符', trigger: ['input', 'blur'] },
  ],
  name: [
    { required: true, message: '请输入操作名称', trigger: ['input', 'blur'] },
    { max: 100, message: '名称不超过100个字符', trigger: ['input', 'blur'] },
  ],
  description: [{ max: 200, message: '描述不超过200个字符', trigger: ['input', 'blur'] }],
};

const columns = [
  {
    title: '编码',
    key: 'code',
    width: 200,
    render(row) {
      return h('code', { class: 'op-code' }, row.code);
    },
  },
  { title: '名称', key: 'name', width: 180, ellipsis: { tooltip: true } },
  {
    title: '描述',
    key: 'description',
    ellipsis: { tooltip: true },
    render(row) {
      return row.description || '-';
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
    title: '操作',
    key: 'action',
    width: 140,
    fixed: 'right',
    render(row) {
      return h('div', { class: 'action-cell' }, [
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
                { quaternary: true, type: 'error', size: 'small', disabled: row.is_system },
                { default: () => '删除' }
              ),
            default: () => '确定要删除此操作项吗？',
          }
        ),
      ]);
    },
  },
];

const filteredOperations = computed(() => {
  const kw = searchKeyword.value.trim().toLowerCase();
  if (!kw) return operations.value;
  return operations.value.filter(
    (op) => op.name.toLowerCase().includes(kw) || op.code.toLowerCase().includes(kw)
  );
});

const tablePagination = computed(() =>
  filteredOperations.value.length > 50 ? { pageSize: 50 } : false
);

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
  formRef.value?.restoreValidation();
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
  return true;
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
.mb-card {
  margin-bottom: 16px;
}
.section-label {
  font-size: 15px;
  font-weight: 500;
}
.search-input {
  width: 240px;
  max-width: 100%;
}
.op-code {
  background: var(--page-bg);
  padding: 1px 6px;
  border-radius: 3px;
  font-size: 12px;
  color: var(--text-2);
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
