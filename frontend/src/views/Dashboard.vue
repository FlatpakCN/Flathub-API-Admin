<template>
  <div class="dashboard">
    <div class="stats-grid">
      <!-- 应用（已汉化/总数） -->
      <n-card class="stat-card">
        <template #header>
          <n-icon :component="AppstoreOutlined" /> 应用
        </template>
        <div class="stat-value">
          <span class="num-localized">{{ stats.localizedApps }}</span>
          <span class="num-sep">/</span>
          <span class="num-total">{{ stats.totalApps }}</span>
        </div>
        <div class="stat-desc">
          已汉化 {{ stats.totalApps ? ((stats.localizedApps / stats.totalApps) * 100).toFixed(1) : 0 }}%
        </div>
      </n-card>

      <!-- 推荐应用 -->
      <n-card class="stat-card">
        <template #header>
          <n-icon :component="StarOutlined" /> 推荐应用
        </template>
        <div class="stat-value">{{ stats.recommendedApps }}</div>
        <div class="stat-desc">管理员推荐的应用</div>
      </n-card>

      <!-- 最近同步 -->
      <n-card class="stat-card">
        <template #header>
          <n-icon :component="SyncOutlined" /> 最近同步
        </template>
        <div class="stat-value" v-if="stats.lastSync">
          <n-tag :type="stats.lastSync.status === 'success' ? 'success' : 'error'" size="small">
            {{ stats.lastSync.status === 'success' ? '成功' : '失败' }}
          </n-tag>
        </div>
        <div class="stat-value" v-else>-</div>
        <div class="stat-desc">
          {{ stats.lastSync ? new Date(stats.lastSync.created_at).toLocaleString() : '暂无同步记录' }}
        </div>
      </n-card>
    </div>

    <!-- 收藏集数量 -->
    <div class="collections-grid">
      <n-card
        v-for="(info, type) in stats.collections"
        :key="type"
        class="stat-card"
      >
        <template #header>
          <n-icon :component="TagsOutlined" /> {{ collectionLabel(type) }}
        </template>
        <div class="stat-value">{{ info.count }}</div>
        <div class="stat-desc">同步于 {{ formatTime(info.synced_at) }}</div>
      </n-card>
    </div>

    <!-- 精选应用卡片 -->
    <div class="picks-grid">
      <n-card v-for="card in pickCards" :key="card.title" class="stat-card">
        <template #header>
          <n-icon :component="StarOutlined" /> {{ card.title }}
        </template>
        <div v-if="card.apps.length > 0">
          <n-tag
            v-for="app in card.apps"
            :key="app.app_id"
            :type="card.type"
            size="small"
            class="pick-tag"
          >
            {{ app.app_name }}
          </n-tag>
        </div>
        <div v-else class="pick-empty">暂无</div>
        <div class="stat-desc">{{ card.desc }}</div>
      </n-card>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted } from 'vue';
import { NCard, NTag, NIcon } from 'naive-ui';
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
    type: 'warning',
    desc: 'Flathub 每日推荐',
  },
  {
    title: `本周精选（${stats.value.weekPicks.length}）`,
    apps: stats.value.weekPicks || [],
    type: 'info',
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
  margin-bottom: 0;
}
.stats-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 16px;
}
.collections-grid {
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  gap: 16px;
  margin-top: 16px;
}
.picks-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 16px;
  margin-top: 16px;
}
.num-localized {
  color: var(--success);
}
.num-sep {
  color: var(--text-3);
  font-weight: 400;
  margin: 0 2px;
}
.num-total {
  color: var(--text-1);
}
@media (max-width: 1200px) {
  .collections-grid {
    grid-template-columns: repeat(3, 1fr);
  }
}
@media (max-width: 768px) {
  .stats-grid {
    grid-template-columns: 1fr;
  }
  .collections-grid {
    grid-template-columns: repeat(2, 1fr);
  }
  .collections-grid > :last-child:nth-child(odd) {
    grid-column: 1 / -1;
  }
  .picks-grid {
    grid-template-columns: 1fr;
  }
}
.stat-value {
  font-size: 32px;
  font-weight: 600;
  color: var(--text-1);
}
.stat-desc {
  font-size: 13px;
  color: var(--text-3);
  margin-top: 4px;
}
.pick-tag {
  margin-bottom: 4px;
}
.pick-empty {
  color: var(--text-3);
}
</style>
