<template>
  <div class="config-ai">
    <n-card title="DeepSeek AI 配置">
      <n-form :model="form" label-placement="top" class="form-block">
        <n-form-item label="API Key">
          <n-input
            v-model:value="form.deepseekApiKey"
            type="password"
            show-password-on="click"
            placeholder="sk-..."
          />
        </n-form-item>
        <n-form-item label="API Base URL">
          <n-input v-model:value="form.deepseekApiBase" placeholder="https://api.deepseek.com" />
        </n-form-item>
        <n-form-item label="Model">
          <n-input v-model:value="form.deepseekModel" placeholder="deepseek-chat" />
        </n-form-item>
        <n-form-item>
          <n-button type="primary" :loading="saving" @click="handleSave">保存 DeepSeek 配置</n-button>
        </n-form-item>
      </n-form>
    </n-card>
  </div>
</template>

<script setup>
import { reactive, ref, onMounted } from 'vue';
import { NCard, NForm, NFormItem, NInput, NButton, useMessage } from 'naive-ui';
import admin from '../api/admin';

const message = useMessage();

const form = reactive({
  deepseekApiKey: '',
  deepseekApiBase: '',
  deepseekModel: '',
});
const saving = ref(false);

function updateFormFromConfig(data) {
  if (!data) return;
  form.deepseekApiKey = data.deepseek_api_key || '';
  form.deepseekApiBase = data.deepseek_api_base || '';
  form.deepseekModel = data.deepseek_model || '';
}

async function handleSave() {
  saving.value = true;
  try {
    const res = await admin.updateSystemConfig({
      deepseek_api_key: form.deepseekApiKey,
      deepseek_api_base: form.deepseekApiBase,
      deepseek_model: form.deepseekModel,
    });
    if (res?.code === 0) {
      if (res.data) updateFormFromConfig(res.data);
      message.success('DeepSeek 配置保存成功');
    } else {
      message.error(res?.message || '保存失败');
    }
  } catch (err) {
    message.error('保存 DeepSeek 配置失败: ' + (err.message || '未知错误'));
  } finally {
    saving.value = false;
  }
}

onMounted(async () => {
  try {
    const sysRes = await admin.getSystemConfig();
    if (sysRes?.data) updateFormFromConfig(sysRes.data);
  } catch (err) {
    console.error('加载系统配置失败:', err.message);
  }
});
</script>

<style scoped>
.form-block {
  max-width: 600px;
}
</style>
