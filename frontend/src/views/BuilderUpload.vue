<template>
  <div>
    <a-card title="上传安装包" style="margin-bottom: 16px">
      <template #extra>
        <a-tag v-if="!ready" color="warning">配置未就绪，请先完成「构建配置」</a-tag>
        <a-tag v-else color="success">配置就绪</a-tag>
      </template>
      <a-alert
        style="margin-bottom: 16px"
        type="info"
        message="支持 .deb / .rpm / .AppImage（≤2GB）。文件名建议遵循 名称-版本-架构 格式（如 myapp-1.2.3-amd64.deb），真实元数据由流水线内 AI 校正。上传后自动触发构建流水线。"
      />
      <a-upload-dragger
        name="package"
        accept=".deb,.rpm,.AppImage"
        :max-count="1"
        :before-upload="beforeUpload"
        :disabled="uploading"
        style="padding: 16px"
      >
        <p class="ant-upload-drag-icon"><inbox-outlined /></p>
        <p class="ant-upload-text">点击或拖拽安装包到此处</p>
        <p class="ant-upload-hint">上传后自动触发 pkg2flatpak 流水线构建</p>
      </a-upload-dragger>

      <div v-if="file" style="margin-top: 16px">
        <a-descriptions size="small" :column="2" bordered>
          <a-descriptions-item label="文件">{{ file.name }}</a-descriptions-item>
          <a-descriptions-item label="大小">{{ (file.size / 1024 / 1024).toFixed(1) }} MB</a-descriptions-item>
        </a-descriptions>
        <a-input v-model:value="note" placeholder="备注（可选）" style="margin-top: 12px" />
        <a-button
          type="primary"
          :loading="uploading"
          style="margin-top: 12px"
          @click="doUpload"
        >开始上传并构建</a-button>
      </div>

      <a-progress
        v-if="uploading"
        :percent="percent"
        style="margin-top: 16px"
        status="active"
      />
      <a-alert
        v-if="result"
        :type="result.trigger_ok ? 'success' : 'warning'"
        :message="result.message"
        :description="`构建单元: ${result.key} · COS 路径: ${result.cos_path} · ${(result.size / 1024 / 1024).toFixed(1)} MB`"
        show-icon
        style="margin-top: 16px"
        closable
      />
    </a-card>

    <a-card title="使用说明">
      <a-timeline>
        <a-timeline-item>上传完成后自动写入 COS 索引并触发 CNB 流水线</a-timeline-item>
        <a-timeline-item>流水线自动完成：AI 生成 manifest → 组装 → 导出 → 冒烟测试</a-timeline-item>
        <a-timeline-item>失败时 AI 进入 IDE 式调试循环（装依赖 / 改 manifest / 重试验证）</a-timeline-item>
        <a-timeline-item>到「构建管理」页面查看状态、日志与归档 manifest</a-timeline-item>
      </a-timeline>
    </a-card>
  </div>
</template>

<script setup>
import { ref, onMounted } from 'vue';
import { message } from 'ant-design-vue';
import { InboxOutlined } from '@ant-design/icons-vue';
import builder from '../api/builder';

const file = ref(null);
const note = ref('');
const uploading = ref(false);
const percent = ref(0);
const result = ref(null);
const ready = ref(true);

onMounted(async () => {
  try {
    const { data } = await builder.getConfig();
    ready.value = data.ready;
  } catch { /* 忽略 */ }
});

function beforeUpload(f) {
  file.value = f;
  result.value = null;
  return false; // 手动上传
}

async function doUpload() {
  uploading.value = true;
  percent.value = 0;
  result.value = null;
  try {
    // ① 预签名（服务器只出凭证，不过流量）
    const { data: ps } = await builder.presign(file.value.name, file.value.size);
    // ② 浏览器直连 COS 上传
    await builder.directPut(ps.upload_url, file.value, (p) => (percent.value = p));
    percent.value = 100;
    // ③ 记账 + 触发流水线（与中转上传同终态）
    const { data } = await builder.finalizeUpload({
      key: ps.key, filename: file.value.name, size: file.value.size, note: note.value,
    });
    result.value = data;
    message.success(data.trigger_ok ? '上传并触发成功' : '上传成功，但触发失败');
    file.value = null;
    note.value = '';
  } catch (e) {
    const detail = e.response?.data?.error || e.response?.data?.message || e.response?.data?.Message || e.message;
    message.error(`上传失败: ${detail}`);
  } finally {
    uploading.value = false;
  }
}
</script>
