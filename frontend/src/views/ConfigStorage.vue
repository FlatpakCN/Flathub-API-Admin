<template>
  <div class="config-storage">
    <a-card title="腾讯云 COS 对象存储配置" :bordered="false">
      <a-form :model="form" layout="vertical" style="max-width: 600px">
        <a-form-item label="SecretId">
          <a-input-password v-model:value="form.cosSecretId" placeholder="AKID..." />
        </a-form-item>
        <a-form-item label="SecretKey">
          <a-input-password v-model:value="form.cosSecretKey" placeholder="..." />
        </a-form-item>
        <a-form-item label="存储桶 (Bucket)">
          <a-input v-model:value="form.cosBucket" placeholder="examplebucket-1250000000" />
        </a-form-item>
        <a-form-item label="地域 (Region)">
          <a-input v-model:value="form.cosRegion" placeholder="ap-guangzhou" />
          <div style="font-size: 12px; color: #999; margin-top: 4px">
            常见取值：ap-guangzhou（广州）、ap-shanghai（上海）、ap-beijing（北京）、ap-singapore（新加坡）
          </div>
        </a-form-item>
        <a-form-item label="访问域名 (URL)">
          <a-input v-model:value="form.cosUrl" placeholder="https://cdn.example.com" />
          <div style="font-size: 12px; color: #999; margin-top: 4px">
            留空则使用默认 COS 域名
          </div>
        </a-form-item>
        <a-form-item>
          <a-space>
            <a-button type="primary" :loading="saving" @click="handleSave">保存 COS 配置</a-button>
            <a-button :loading="testing" @click="handleTest">测试连接</a-button>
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
import { reactive, ref, onMounted } from 'vue';
import admin from '../api/admin';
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

function updateFormFromConfig(data) {
  if (!data) return;
  form.cosSecretId = data.cos_secret_id || '';
  form.cosSecretKey = data.cos_secret_key || '';
  form.cosBucket = data.cos_bucket || '';
  form.cosRegion = data.cos_region || '';
  form.cosUrl = data.cos_url || '';
}

async function handleSave() {
  saving.value = true;
  try {
    const res = await admin.updateSystemConfig({
      cos_secret_id: form.cosSecretId,
      cos_secret_key: form.cosSecretKey,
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
  if (!form.cosSecretId || !form.cosSecretKey || !form.cosBucket || !form.cosRegion) {
    testResult.value = { success: false, message: '请先填写完整的 COS 配置再测试' };
    return;
  }
  testing.value = true;
  testResult.value = null;
  try {
    const res = await admin.testCosConnection({
      cos_secret_id: form.cosSecretId,
      cos_secret_key: form.cosSecretKey,
      cos_bucket: form.cosBucket,
      cos_region: form.cosRegion,
      cos_url: form.cosUrl,
    });
    if (res?.code === 0) {
      testResult.value = { success: true, message: `✅ 连接成功！存储桶 ${form.cosBucket} 可正常访问` };
    } else {
      testResult.value = { success: false, message: `❌ ${res?.message || '连接失败'}` };
    }
  } catch (err) {
    testResult.value = { success: false, message: '❌ 连接测试异常: ' + (err.message || '未知错误') };
  } finally {
    testing.value = false;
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
