<template>
  <div class="config-ai">
    <a-card title="DeepSeek AI 配置" :bordered="false">
      <a-alert v-if="managedByEnv" type="info" message="DeepSeek 密钥和服务地址由部署环境管理" show-icon class="config-notice" />
      <a-form :model="form" layout="vertical" style="max-width: 600px">
        <a-form-item label="API Key">
          <a-input-password v-model:value="form.deepseekApiKey" autocomplete="new-password"
            :disabled="!canEditCredentials" :placeholder="keyConfigured ? '已配置，留空保留现有密钥' : '请输入新密钥'" />
        </a-form-item>
        <a-form-item label="API Base URL">
          <a-input v-model:value="form.deepseekApiBase" :disabled="!canEditCredentials" placeholder="https://api.deepseek.com" />
        </a-form-item>
        <a-form-item label="Model">
          <a-input v-model:value="form.deepseekModel" placeholder="deepseek-chat" />
        </a-form-item>
        <a-form-item>
          <a-button type="primary" :loading="saving" :disabled="!ready" @click="handleSave">保存 DeepSeek 配置</a-button>
        </a-form-item>
      </a-form>
    </a-card>
  </div>
</template>

<script setup>
import { computed, reactive, ref, onMounted } from 'vue';
import admin from '../api/admin';
import { adminUser } from '../store/adminSession';
import { message } from 'ant-design-vue';

const form = reactive({
  deepseekApiKey: '',
  deepseekApiBase: '',
  deepseekModel: '',
});
const saving = ref(false);
const ready = ref(false);
const keyConfigured = ref(false);
const managedByEnv = ref(false);
const canEditCredentials = computed(() => adminUser.value?.isSuperAdmin && !managedByEnv.value);

function updateFormFromConfig(data) {
  if (!data) return;
  form.deepseekApiKey = '';
  keyConfigured.value = Boolean(data.deepseek_api_key_configured);
  managedByEnv.value = Boolean(data.deepseek_managed_by_env);
  ready.value = true;
  form.deepseekApiBase = data.deepseek_api_base || '';
  form.deepseekModel = data.deepseek_model || '';
}

async function handleSave() {
  saving.value = true;
  try {
    const res = await admin.updateSystemConfig({
      ...(canEditCredentials.value && {
        deepseek_api_key: form.deepseekApiKey.trim() || undefined,
        deepseek_api_base: form.deepseekApiBase,
      }),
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
    message.error('加载 AI 配置失败：' + err.message);
  }
});
</script>

<style scoped>
.config-notice { margin-bottom: 16px; }
</style>
