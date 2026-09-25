<template>
  <div class="config-ai">
    <a-card title="DeepSeek AI 配置" :bordered="false">
      <a-form :model="form" layout="vertical" style="max-width: 600px">
        <a-form-item label="API Key">
          <a-input-password v-model:value="form.deepseekApiKey" placeholder="sk-..." />
        </a-form-item>
        <a-form-item label="API Base URL">
          <a-input v-model:value="form.deepseekApiBase" placeholder="https://api.deepseek.com" />
        </a-form-item>
        <a-form-item label="Model">
          <a-input v-model:value="form.deepseekModel" placeholder="deepseek-chat" />
        </a-form-item>
        <a-form-item>
          <a-button type="primary" :loading="saving" @click="handleSave">保存 DeepSeek 配置</a-button>
        </a-form-item>
      </a-form>
    </a-card>
  </div>
</template>

<script setup>
import { reactive, ref, onMounted } from 'vue';
import admin from '../api/admin';
import { message } from 'ant-design-vue';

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
