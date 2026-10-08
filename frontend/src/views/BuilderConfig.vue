<template>
  <a-card title="构建配置（独立于镜像 COS 与 AI 配置）">
    <a-alert
      style="margin-bottom: 16px"
      type="info"
      message="此配置专用于 pkg2flatpak 流水线（pkg-store 源包桶 + CNB 触发令牌），与「存储配置」（镜像 COS）和 AI 翻译配置相互独立。环境变量 BUILDER_* 优先于本页配置。"
    />
    <a-form layout="vertical" style="max-width: 640px">
      <a-divider orientation="left">流水线专用 COS（pkg-store 源包桶）</a-divider>
      <a-form-item label="SecretId">
        <a-input v-model:value="form.cos_secret_id" placeholder="BUILDER_COS_SECRET_ID" />
      </a-form-item>
      <a-form-item label="SecretKey">
        <a-input-password v-model:value="form.cos_secret_key" placeholder="留 **** 表示不修改" />
      </a-form-item>
      <a-form-item label="地域">
        <a-input v-model:value="form.cos_region" placeholder="如 ap-guangzhou" />
      </a-form-item>
      <a-form-item label="源包桶名（pkg-store）">
        <a-input v-model:value="form.bucket_pkgstore" placeholder="如 pkg-store-1255401881" />
      </a-form-item>

      <a-divider orientation="left">CNB 流水线触发</a-divider>
      <a-form-item label="流水线仓库">
        <a-input v-model:value="form.cnb_repo" placeholder="https://cnb.cool/<user>/pkg2flatpak.git" />
      </a-form-item>
      <a-form-item label="访问令牌">
        <a-input-password v-model:value="form.cnb_token" placeholder="留 **** 表示不修改" />
      </a-form-item>
      <a-form-item label="分支">
        <a-input v-model:value="form.cnb_branch" placeholder="main" />
      </a-form-item>

      <a-space>
        <a-button type="primary" :loading="saving" @click="save">保存配置</a-button>
        <a-button @click="load">重置</a-button>
      </a-space>
    </a-form>
  </a-card>
</template>

<script setup>
import { ref, onMounted } from 'vue';
import { message } from 'ant-design-vue';
import builder from '../api/builder';

const fields = ['cos_secret_id', 'cos_secret_key', 'cos_region', 'bucket_pkgstore',
  'cnb_repo', 'cnb_token', 'cnb_branch'];
const form = ref(Object.fromEntries(fields.map((f) => [f, ''])));
const saving = ref(false);

async function load() {
  try {
    const { data } = await builder.getConfig();
    for (const f of fields) form.value[f] = data.config?.[f] || '';
  } catch (e) {
    message.error(`配置加载失败: ${e.message}`);
  }
}

async function save() {
  saving.value = true;
  try {
    const { data } = await builder.saveConfig({ ...form.value });
    message.success(data.message || '已保存');
    await load();
  } catch (e) {
    message.error(e.response?.data?.error || `保存失败: ${e.message}`);
  } finally {
    saving.value = false;
  }
}

onMounted(load);
</script>
