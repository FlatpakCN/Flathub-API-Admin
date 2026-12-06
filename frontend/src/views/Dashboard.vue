<template>
  <div class="dashboard">
    <div class="dashboard-toolbar">
      <span role="status">{{ appStore.statsLoading && stats ? '更新中…' : '' }}</span>
      <a-button v-if="stats" :loading="appStore.statsLoading" @click="appStore.fetchStats()">刷新</a-button>
    </div>
    <a-alert v-if="appStore.statsError" :type="stats ? 'warning' : 'error'" show-icon
      :message="stats ? '更新统计失败，当前显示上次结果' : '加载仪表盘失败'" :description="appStore.statsError">
      <template #action>
        <a-button size="small" @click="appStore.fetchStats()">重试</a-button>
      </template>
    </a-alert>
    <div v-if="!stats && !appStore.statsError" class="dashboard-skeleton" role="status" aria-label="正在加载仪表盘">
      <div class="stats-grid">
        <a-card v-for="n in 5" :key="n" :bordered="false"><a-skeleton active :paragraph="{ rows: 1 }" /></a-card>
      </div>
      <div class="picks-grid">
        <a-card v-for="n in 2" :key="n" :bordered="false"><a-skeleton active :paragraph="{ rows: 3 }" /></a-card>
      </div>
    </div>
    <div v-else-if="stats" class="dashboard-results" :aria-busy="appStore.statsLoading">
      <div class="stats-grid">
        <!-- 应用（已汉化/总数） -->
        <a-card :bordered="false" class="stat-card">
          <template #title>
            <appstore-outlined /> 应用
          </template>
          <div class="stat-value">
            <span class="num-localized">{{ stats.localizedApps }}</span>
            <span class="num-sep">/</span>
            <span class="num-total">{{ stats.totalApps }}</span>
          </div>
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

        <!-- 评论 -->
        <a-card :bordered="false" class="stat-card comment">
          <template #title>
            <comment-outlined /> 评论
          </template>
          <div class="stat-value">{{ stats.comments?.total ?? 0 }}</div>
          <div class="stat-desc">
            今日 +{{ stats.comments?.today ?? 0 }}
            <span v-if="stats.comments?.hidden > 0" style="color: #ff4d4f; margin-left: 4px">隐 {{ stats.comments.hidden }}</span>
          </div>
        </a-card>

        <!-- 用户 -->
        <a-card :bordered="false" class="stat-card user">
          <template #title>
            <user-outlined /> 用户
          </template>
          <div class="stat-value">{{ stats.users?.total ?? 0 }}</div>
          <div class="stat-desc">近30天活跃 {{ stats.users?.active30d ?? 0 }}</div>
        </a-card>

        <!-- 最近同步 -->
        <a-card :bordered="false" class="stat-card sync">
          <template #title>
            <sync-outlined /> 最近同步
          </template>
          <div class="stat-value" v-if="stats.lastSync">
            <a-tag :color="syncStatuses[stats.lastSync.status]?.color">
              {{ syncStatuses[stats.lastSync.status]?.text || stats.lastSync.status }}
            </a-tag>
          </div>
          <div class="stat-value" v-else>-</div>
          <div class="stat-desc">
            {{ stats.lastSync ? new Date(stats.lastSync.created_at).toLocaleString() : '暂无同步记录' }}
          </div>
        </a-card>
      </div>

      <!-- 收藏集数量 -->
      <div class="collections-grid">
        <a-card
          v-for="(info, type) in stats.collections"
          :key="type"
          :bordered="false"
          class="stat-card collection"
        >
          <template #title>
            <tags-outlined /> {{ collectionLabel(type) }}
          </template>
          <div class="stat-value">{{ info.count }}</div>
          <div class="stat-desc">同步于 {{ formatTime(info.synced_at) }}</div>
        </a-card>
      </div>

      <!-- API 访问排行：热门 / 趋势（纯文本列表，数据来自应用详情 API 访问计数） -->
      <div class="picks-grid">
        <a-card :bordered="false" class="stat-card ranking">
          <template #title>
            <fire-outlined /> 热门应用 TOP10
          </template>
          <div v-if="stats.popularApps && stats.popularApps.length > 0" class="rank-list">
            <div v-for="(app, i) in stats.popularApps" :key="app.app_id" class="rank-item">
              <span class="rank-no" :class="{ top: i < 3 }">{{ i + 1 }}</span>
              <span class="rank-name" :title="app.app_id">{{ app.app_name }}</span>
              <span class="rank-views">{{ app.views }}</span>
            </div>
          </div>
          <div v-else class="pick-empty">暂无访问数据</div>
          <div class="stat-desc">按应用详情 API 累计访问量排序</div>
        </a-card>

        <a-card :bordered="false" class="stat-card ranking">
          <template #title>
            <rise-outlined /> 趋势应用 TOP10
          </template>
          <div v-if="stats.trendingApps && stats.trendingApps.length > 0" class="rank-list">
            <div v-for="(app, i) in stats.trendingApps" :key="app.app_id" class="rank-item">
              <span class="rank-no" :class="{ top: i < 3 }">{{ i + 1 }}</span>
              <span class="rank-name" :title="app.app_id">{{ app.app_name }}</span>
              <span class="rank-views">{{ app.views }}</span>
            </div>
          </div>
          <div v-else class="pick-empty">暂无访问数据</div>
          <div class="stat-desc">近 7 天应用详情 API 访问量排序（隐藏应用已排除）</div>
        </a-card>
      </div>

      <!-- 精选应用卡片 -->
      <div class="picks-grid">
        <a-card v-for="card in pickCards" :key="card.title" :bordered="false" class="stat-card pick">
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
      </div>
    </div>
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
  CommentOutlined,
  UserOutlined,
  FireOutlined,
  RiseOutlined,
} from '@ant-design/icons-vue';

const appStore = useAppStore();

const syncStatuses = {
  success: { color: 'green', text: '成功' },
  partial: { color: 'orange', text: '部分失败' },
  failed: { color: 'red', text: '失败' },
  cancelled: { color: 'default', text: '已取消' },
};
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
    title: `本周精选（${(stats.value.weekPicks || []).length}）`,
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
.dashboard-toolbar {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 12px;
}
.dashboard-toolbar:has(button),
.dashboard .ant-alert {
  margin-bottom: 12px;
}
.dashboard-results {
  animation: dashboard-appear 180ms ease-out;
}
@keyframes dashboard-appear {
  from { opacity: 0; }
  to { opacity: 1; }
}
@media (prefers-reduced-motion: reduce) {
  .dashboard-results,
  .dashboard-skeleton :deep(.ant-skeleton-title),
  .dashboard-skeleton :deep(.ant-skeleton-paragraph li) {
    animation: none;
  }
}

.stat-card {
  border-radius: 8px;
  margin-bottom: 0;
}
.stats-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
  gap: 16px;
}
.collections-grid {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 16px;
  margin-top: 16px;
}
.picks-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
  margin-top: 16px;
}
.num-localized {
  color: #52c41a;
}
.num-sep {
  color: #bbb;
  font-weight: 400;
  margin: 0 2px;
}
.num-total {
  color: #1a1a1a;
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
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .collections-grid > :last-child:nth-child(odd) {
    grid-column: 1 / -1;
  }
  .picks-grid {
    grid-template-columns: 1fr;
  }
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
/* API 访问排行（纯文本列表） */
.rank-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.rank-item {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 13px;
  line-height: 1.5;
}
.rank-no {
  flex: 0 0 20px;
  text-align: center;
  color: #999;
  font-size: 12px;
}
.rank-no.top {
  color: #fa8c16;
  font-weight: 600;
}
.rank-name {
  flex: 1 1 auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: #333;
}
.rank-views {
  flex: 0 0 auto;
  color: #888;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
</style>
