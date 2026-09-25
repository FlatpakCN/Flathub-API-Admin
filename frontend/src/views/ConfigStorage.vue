<template>
  <div class="config-storage">
    <n-card title="腾讯云 COS 对象存储配置">
      <n-form :model="form" label-placement="top" class="form-block">
        <n-form-item label="SecretId">
          <n-input
            v-model:value="form.cosSecretId"
            type="password"
            show-password-on="click"
            placeholder="AKID..."
          />
        </n-form-item>
        <n-form-item label="SecretKey">
          <n-input
            v-model:value="form.cosSecretKey"
            type="password"
            show-password-on="click"
            placeholder="..."
          />
        </n-form-item>
        <n-form-item label="存储桶 (Bucket)">
          <n-input v-model:value="form.cosBucket" placeholder="examplebucket-1250000000" />
        </n-form-item>
        <n-form-item label="地域 (Region)">
          <n-input v-model:value="form.cosRegion" placeholder="ap-guangzhou" />
          <div class="field-tip">
            常见取值：ap-guangzhou（广州）、ap-shanghai（上海）、ap-beijing（北京）、ap-singapore（新加坡）
          </div>
        </n-form-item>
        <n-form-item label="访问域名 (URL)">
          <n-input v-model:value="form.cosUrl" placeholder="https://cdn.example.com" />
          <div class="field-tip">留空则使用默认 COS 域名</div>
        </n-form-item>
        <n-form-item>
          <n-flex>
            <n-button type="primary" :loading="saving" @click="handleSave">保存 COS 配置</n-button>
            <n-button :loading="testing" @click="handleTest">测试连接</n-button>
          </n-flex>
          <div v-if="testResult" class="test-result" :class="testResult.success ? 'is-ok' : 'is-fail'">
            {{ testResult.message }}
          </div>
        </n-form-item>
      </n-form>
    </n-card>
  </div>
</template>

<script setup>
import { reactive, ref, onMounted } from 'vue';
import { NCard, NForm, NFormItem, NInput, NButton, NFlex, useMessage } from 'naive-ui';
import admin from '../api/admin';

const message = useMessage();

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
      testResult.value = { success: true, message: `连接成功！存储桶 ${form.cosBucket} 可正常访问` };
    } else {
      testResult.value = { success: false, message: `${res?.message || '连接失败'}` };
    }
  } catch (err) {
    testResult.value = { success: false, message: '连接测试异常: ' + (err.message || '未知错误') };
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

<style scoped>
.form-block {
  max-width: 600px;
}
.field-tip {
  font-size: 12px;
  color: var(--text-3);
  margin-top: 4px;
  width: 100%;
}
.test-result {
  margin-top: 8px;
  width: 100%;
  font-size: 13px;
}
.test-result.is-ok {
  color: var(--success);
}
.test-result.is-fail {
  color: var(--danger);
}
</style>
