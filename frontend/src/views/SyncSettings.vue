<template>
  <div>
    <a-page-header title="同步设置" sub-title="配置同步行为与内容范围" />

    <a-card :bordered="false" style="margin-bottom: 16px">
      <template #title>
        <span><setting-outlined /> 基本设置</span>
      </template>

      <a-form :label-col="{ span: 6 }" :wrapper-col="{ span: 14 }">
        <a-form-item label="自动同步">
          <a-switch v-model:checked="config.enabled" :loading="saving" @change="saveConfig" />
          <span style="margin-left: 8px; color: #888">
            {{ config.enabled ? '已启用（按 Cron 表达式自动触发）' : '已禁用（需手动触发同步）' }}
          </span>
        </a-form-item>

        <a-form-item label="Cron 表达式">
          <a-input-group compact>
            <a-input
              v-model:value="config.cron"
              placeholder="0 */6 * * *"
              style="width: 200px; font-family: monospace"
              :disabled="saving"
            />
            <a-button @click="saveConfig" :loading="saving" type="primary">保存</a-button>
          </a-input-group>
          <span style="display: block; color: #999; font-size: 12px; margin-top: 4px">
            格式: 分 时 日 月 周（例如 <code>0 */6 * * *</code> 每6小时）
          </span>
        </a-form-item>

        <a-form-item label="并发线程数">
          <a-space>
            <a-slider
              v-model:value="config.concurrency"
              :min="1"
              :max="20"
              style="width: 200px"
              @afterChange="saveConfig"
            />
            <a-input-number
              v-model:value="config.concurrency"
              :min="1"
              :max="20"
              style="width: 70px"
              @change="saveConfig"
            />
          </a-space>
        </a-form-item>

        <a-form-item label="下次运行">
          <span v-if="config.nextRun">{{ new Date(config.nextRun).toLocaleString() }}</span>
          <span v-else style="color: #999">—</span>
        </a-form-item>
      </a-form>
    </a-card>

    <a-card :bordered="false" style="margin-bottom: 16px">
      <template #title>
        <span><database-outlined /> 同步内容范围</span>
      </template>

      <a-form :label-col="{ span: 6 }" :wrapper-col="{ span: 14 }">
        <a-form-item label="收藏集">
          <a-checkbox-group v-model:value="content.collections">
            <a-row>
              <a-col v-for="c in collectionOptions" :key="c.value" :span="8">
                <a-checkbox :value="c.value">{{ c.label }}</a-checkbox>
              </a-col>
            </a-row>
          </a-checkbox-group>
        </a-form-item>

        <a-form-item label="精选">
          <a-checkbox-group v-model:value="content.picks">
            <a-checkbox value="day">每日精选 (App of the Day)</a-checkbox>
            <a-checkbox value="week">每周精选 (Apps of the Week)</a-checkbox>
          </a-checkbox-group>
        </a-form-item>

        <a-form-item label="其他">
          <a-checkbox-group v-model:value="content.other">
            <a-checkbox value="categories">分类列表</a-checkbox>
            <a-checkbox value="keywords">关键词列表</a-checkbox>
            <a-checkbox value="developers">开发者列表</a-checkbox>
          </a-checkbox-group>
        </a-form-item>
      </a-form>
    </a-card>
  </div>
</template>

<script setup>
import { ref, reactive, onMounted } from 'vue';
import { message } from 'ant-design-vue';
import admin from '../api/admin';

const saving = ref(false);
const config = reactive({
  cron: '0 */6 * * *',
  enabled: true,
  concurrency: 3,
  nextRun: null,
});

const collectionOptions = [
  { value: 'popular', label: '热门 (Popular)' },
  { value: 'trending', label: '趋势 (Trending)' },
  { value: 'newest', label: '最新 (Newest)' },
  { value: 'recently-updated', label: '最近更新' },
  { value: 'mobile', label: '移动端' },
];

const content = reactive({
  collections: collectionOptions.map(c => c.value),
  picks: ['day', 'week'],
  other: ['categories', 'keywords', 'developers'],
});

async function loadConfig() {
  try {
    const res = await admin.getSyncConfig();
    if (res?.data) {
      config.cron = res.data.cron || '0 */6 * * *';
      config.enabled = res.data.enabled !== false;
      config.concurrency = res.data.concurrency || 3;
      config.nextRun = res.data.nextRun || null;
    }
  } catch (err) {
    // 首次使用可能无数据，用默认值
    console.log('[SyncSettings] 加载配置失败:', err.message);
  }
}

async function saveConfig() {
  saving.value = true;
  try {
    await admin.updateSyncConfig({
      cron: config.cron,
      enabled: config.enabled,
      concurrency: config.concurrency,
    });
    message.success('同步配置已保存');
    // 刷新下次运行时间
    const res = await admin.getSyncConfig();
    if (res?.data?.nextRun) config.nextRun = res.data.nextRun;
  } catch (err) {
    message.error('保存配置失败: ' + err.message);
  } finally {
    saving.value = false;
  }
}

onMounted(() => {
  loadConfig();
});
</script>

<style scoped>
code {
  background: #f5f5f5;
  padding: 2px 6px;
  border-radius: 3px;
  font-size: 12px;
}
</style>
