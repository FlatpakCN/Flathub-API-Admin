<template>
  <div class="dashboard">
    <div class="stats-grid">
      <!-- 应用（已汉化/总数） -->
      <a-card :bordered="false" class="stat-card">
        <template #title>
          <appstore-outlined /> 应用
        </template>
        <div class="stat-value">{{ stats.localizedApps }}/{{ stats.totalApps }}</div>
        <div class="stat-desc">
          已汉化 {{ stats.totalApps ? ((stats.localizedApps / stats.totalApps) * 100).toFixed(1) : 0 }}%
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
  </div>
</template>

<script setup>
import { computed, onMounted } from 'vue';
import { useAppStore } from '../store/app';
import {
  AppstoreOutlined,
  SyncOutlined,
  StarOutlined,
  TagsOutlined,
} from '@ant-design/icons-vue';

const appStore = useAppStore();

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
  'recently-added': '最新',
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
</style>
