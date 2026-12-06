<template>
  <div class="config-storage">
    <a-card title="腾讯云 COS 对象存储配置" :bordered="false">
      <a-alert v-if="managedByEnv" type="info" message="COS 配置由部署环境管理" show-icon class="config-notice" />
      <a-form :model="form" layout="vertical" style="max-width: 600px">
        <a-form-item label="SecretId">
          <a-input-password v-model:value="form.cosSecretId" autocomplete="new-password"
            :disabled="!canEditCredentials" :placeholder="idConfigured ? '已配置，留空保留现有凭据' : '请输入新凭据'" />
        </a-form-item>
        <a-form-item label="SecretKey">
          <a-input-password v-model:value="form.cosSecretKey" autocomplete="new-password"
            :disabled="!canEditCredentials" :placeholder="keyConfigured ? '已配置，留空保留现有凭据' : '请输入新凭据'" />
        </a-form-item>
        <a-form-item label="存储桶 (Bucket)">
          <a-input v-model:value="form.cosBucket" :disabled="managedByEnv" placeholder="examplebucket-1250000000" />
        </a-form-item>
        <a-form-item label="地域 (Region)">
          <a-input v-model:value="form.cosRegion" :disabled="managedByEnv" placeholder="ap-guangzhou" />
          <div style="font-size: 12px; color: #999; margin-top: 4px">
            常见取值：ap-guangzhou（广州）、ap-shanghai（上海）、ap-beijing（北京）、ap-singapore（新加坡）
          </div>
        </a-form-item>
        <a-form-item label="访问域名 (URL)">
          <a-input v-model:value="form.cosUrl" :disabled="managedByEnv" placeholder="https://cdn.example.com" />
          <div style="font-size: 12px; color: #999; margin-top: 4px">
            留空则使用默认 COS 域名
          </div>
        </a-form-item>
        <a-form-item>
          <a-space>
            <a-button type="primary" :loading="saving" :disabled="!ready || managedByEnv" @click="handleSave">保存 COS 配置</a-button>
            <a-button :loading="testing" :disabled="!ready" @click="handleTest">测试连接</a-button>
          </a-space>
          <div v-if="testResult" :style="{ marginTop: '8px', color: testResult.success ? '#52c41a' : '#ff4d4f' }">
            {{ testResult.message }}
          </div>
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
  cosSecretId: '',
  cosSecretKey: '',
  cosBucket: '',
  cosRegion: '',
  cosUrl: '',
});
const saving = ref(false);
const testing = ref(false);
const testResult = ref(null);
const ready = ref(false);
const idConfigured = ref(false);
const keyConfigured = ref(false);
const managedByEnv = ref(false);
const canEditCredentials = computed(() => adminUser.value?.isSuperAdmin && !managedByEnv.value);

function enteredCredentials() {
  return canEditCredentials.value ? {
    cos_secret_id: form.cosSecretId.trim() || undefined,
    cos_secret_key: form.cosSecretKey.trim() || undefined,
  } : {};
}

function updateFormFromConfig(data) {
  if (!data) return;
  form.cosSecretId = '';
  form.cosSecretKey = '';
  idConfigured.value = Boolean(data.cos_secret_id_configured);
  keyConfigured.value = Boolean(data.cos_secret_key_configured);
  managedByEnv.value = Boolean(data.cos_managed_by_env);
  ready.value = true;
  form.cosBucket = data.cos_bucket || '';
  form.cosRegion = data.cos_region || '';
  form.cosUrl = data.cos_url || '';
}

async function handleSave() {
  saving.value = true;
  try {
    const res = await admin.updateSystemConfig({
      ...enteredCredentials(),
      cos_bucket: form.cosBucket,
      cos_region: form.cosRegion,
      cos_url: form.cosUrl,
    });
    if (res?.code === 0) {
      if (res.data) updateFormFromConfig(res.data);
      message.success('COS 配置保存成功');
    } else {
      message.error(res?.message || '保存失败');
    }
  } catch (err) {
    message.error('保存 COS 配置失败: ' + (err.message || '未知错误'));
  } finally {
    saving.value = false;
  }
}

async function handleTest() {
  testing.value = true;
  testResult.value = null;
  try {
    const res = await admin.testCosConnection(managedByEnv.value ? {} : {
      ...enteredCredentials(),
      cos_bucket: form.cosBucket,
      cos_region: form.cosRegion,
      cos_url: form.cosUrl,
    });
    if (res?.code === 0) {
      testResult.value = { success: true, message: `连接成功，存储桶 ${res.data.bucketInfo.bucket} 可正常访问` };
    } else {
      testResult.value = { success: false, message: `${res?.message || '连接失败'}` };
    }
  } catch (err) {
    testResult.value = { success: false, message: '连接测试失败：' + (err.message || '未知错误') };
  } finally {
    testing.value = false;
  }
}

onMounted(async () => {
  try {
    const sysRes = await admin.getSystemConfig();
    if (sysRes?.data) updateFormFromConfig(sysRes.data);
  } catch (err) {
    message.error('加载 COS 配置失败：' + err.message);
  }
});
</script>

<style scoped>
.config-notice { margin-bottom: 16px; }
</style>
