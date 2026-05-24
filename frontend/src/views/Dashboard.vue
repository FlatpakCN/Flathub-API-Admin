<template>
  <div class="dashboard">
    <div class="stats-grid">
      <!-- 总应用数 -->
      <a-card :bordered="false" class="stat-card">
        <template #title>
          <appstore-outlined /> 总应用数
        </template>
        <div class="stat-value">{{ stats.totalApps }}</div>
        <div class="stat-desc">Flathub 镜像应用总量</div>
      </a-card>

      <!-- 已汉化 -->
      <a-card :bordered="false" class="stat-card localized">
        <template #title>
          <translation-outlined /> 已汉化
        </template>
        <div class="stat-value">{{ stats.localizedApps }}</div>
        <div class="stat-desc">
          占比 {{ stats.totalApps ? ((stats.localizedApps / stats.totalApps) * 100).toFixed(1) : 0 }}%
        </div>
      </a-card>

      <!-- 推荐应用 -->
      <a-card :bordered="false" class="stat-card recommended">
        <template #title>
          <star-outlined /> 推荐应用
        </template>
        <div class="stat-value">{{ stats.recommendedApps }}</div>
        <div class="stat-desc">管理员推荐的应用</div>
      </a-card>

      <!-- 最近同步 -->
      <a-card :bordered="false" class="stat-card sync">
        <template #title>
          <sync-outlined /> 最近同步
        </template>
        <div class="stat-value" v-if="stats.lastSync">
          <a-tag :color="stats.lastSync.status === 'success' ? 'green' : 'red'">
            {{ stats.lastSync.status === 'success' ? '成功' : '失败' }}
          </a-tag>
        </div>
        <div class="stat-value" v-else>-</div>
        <div class="stat-desc">
          {{ stats.lastSync ? new Date(stats.lastSync.created_at).toLocaleString() : '暂无同步记录' }}
        </div>
      </a-card>
    </div>

    <!-- 收藏集数量 -->
    <a-row :gutter="[16, 16]" style="margin-top: 16px">
      <a-col :xs="24" :sm="12" :lg="6" v-for="(info, type) in stats.collections" :key="type">
        <a-card :bordered="false" class="stat-card collection">
          <template #title>
            <tags-outlined /> {{ collectionLabel(type) }}
          </template>
          <div class="stat-value">{{ info.count }}</div>
          <div class="stat-desc">同步于 {{ formatTime(info.synced_at) }}</div>
        </a-card>
      </a-col>
    </a-row>

    <!-- 精选应用卡片 -->
    <a-row :gutter="[16, 16]" style="margin-top: 16px">
      <a-col :span="12" v-for="card in pickCards" :key="card.title">
        <a-card :bordered="false" class="stat-card pick">
          <template #title>
            <star-outlined /> {{ card.title }}
          </template>
          <div v-if="card.apps.length > 0">
            <a-tag
              v-for="app in card.apps"
              :key="app.app_id"
              :color="card.color"
              style="margin-bottom: 4px"
            >
              {{ app.app_name }}
            </a-tag>
          </div>
          <div v-else class="pick-empty">暂无</div>
          <div class="stat-desc">{{ card.desc }}</div>
        </a-card>
      </a-col>
    </a-row>

    <!-- 快捷操作 -->
    <a-card title="快捷操作" :bordered="false" style="margin-top: 16px">
      <div class="quick-actions">
        <div class="quick-group">
          <div class="quick-group-title">应用管理</div>
          <a-space wrap>
            <a-button type="primary" @click="goToAppList">
              <template #icon><appstore-outlined /></template>
              应用列表
            </a-button>
            <a-button @click="goToPicks">
              <template #icon><star-outlined /></template>
              精选应用
            </a-button>
            <a-button @click="goToCollection">
              <template #icon><tags-outlined /></template>
              收藏集汉化
            </a-button>
          </a-space>
        </div>
        <div class="quick-group">
          <div class="quick-group-title">同步管理</div>
          <a-space wrap>
            <a-button @click="goToSync">
              <template #icon><sync-outlined /></template>
              同步管理
            </a-button>
            <a-button @click="goToSyncLog">
              <template #icon><file-text-outlined /></template>
              同步日志
            </a-button>
            <a-button @click="goToSyncSettings">
              <template #icon><setting-outlined /></template>
              同步设置
            </a-button>
            <a-button @click="triggerSync" :loading="syncing" type="dashed">
              <template #icon><reload-outlined /></template>
              手动同步
            </a-button>
          </a-space>
        </div>
        <div class="quick-group">
          <div class="quick-group-title">系统管理</div>
          <a-space wrap>
            <a-button @click="goToConfig">
              <template #icon><setting-outlined /></template>
              系统配置
            </a-button>
          </a-space>
        </div>
      </div>
    </a-card>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { useAppStore } from '../store/app';
import admin from '../api/admin';
import { message } from 'ant-design-vue';
import {
  AppstoreOutlined,
  SyncOutlined,
  StarOutlined,
  TagsOutlined,
  TranslationOutlined,
  ReloadOutlined,
  FileTextOutlined,
  SettingOutlined,
} from '@ant-design/icons-vue';

const router = useRouter();
const appStore = useAppStore();
const syncing = ref(false);

const stats = computed(() => appStore.stats);

const pickCards = computed(() => [
  {
    title: '今日精选应用',
    apps: stats.value.todayPick
      ? [{ app_id: stats.value.todayPick.app_id, app_name: stats.value.todayPick.app_name || stats.value.todayPick.app_id }]
      : [],
    color: 'orange',
    desc: 'Flathub 每日推荐',
  },
  {
    title: `本周精选（${stats.value.weekPicks.length}）`,
    apps: stats.value.weekPicks || [],
    color: 'blue',
    desc: 'Flathub 本周推荐应用',
  },
]);

const collectionLabels = {
  popular: '热门',
  trending: '趋势',
  newest: '最新',
  'recently-updated': '最近更新',
  mobile: '手机应用',
};
function collectionLabel(type) {
  return collectionLabels[type] || type;
}
function formatTime(time) {
  if (!time) return '-';
  return new Date(time).toLocaleString();
}

function goToAppList() {
  router.push({ name: 'AppList' });
}
function goToSync() {
  router.push({ name: 'SyncManage' });
}
function goToPicks() {
  router.push({ name: 'AppPicksLocalize' });
}
function goToCollection() {
  router.push({ name: 'CollectionLocalize' });
}
function goToSyncLog() {
  router.push({ name: 'SyncLog' });
}
function goToSyncSettings() {
  router.push({ name: 'SyncSettings' });
}
function goToConfig() {
  router.push({ name: 'SystemConfig' });
}

async function triggerSync() {
  syncing.value = true;
  try {
    await admin.triggerSync();
    message.success('同步任务已启动，请查看同步日志了解进度');
    appStore.fetchStats();
  } catch (err) {
    message.error(err.message || '同步失败');
  } finally {
    syncing.value = false;
  }
}

onMounted(() => {
  appStore.fetchStats();
});
</script>

<style scoped>
.stat-card {
  border-radius: 8px;
}
.stats-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 16px;
}
.stats-grid .stat-card {
  margin-bottom: 0;
}
.stat-card :deep(.ant-card-head) {
  border-bottom: none;
  padding-bottom: 0;
}
.stat-value {
  font-size: 32px;
  font-weight: 600;
  color: #1a1a1a;
}
.stat-desc {
  font-size: 13px;
  color: #999;
  margin-top: 4px;
}
.quick-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 24px;
}
.quick-group-title {
  font-size: 13px;
  color: #999;
  margin-bottom: 8px;
}
</style>
