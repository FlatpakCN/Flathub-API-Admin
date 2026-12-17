<template>
  <div class="downloads-dashboard">
    <div class="tiles" aria-label="下载量概览" :aria-busy="summaryLoading">
      <a-card v-for="[key, title] in overview" :key="key" :bordered="false" :class="{ 'lifetime-tile': key === 'lifetime' }">
        <a-skeleton v-if="summaryLoading && !summary" active :title="false" :paragraph="{ rows: 2 }" />
        <a-statistic v-else :title="title" :value="summary?.totals[key] ?? '—'" />
      </a-card>
    </div>

    <a-card :bordered="false" class="filters-card">
      <div class="filters">
        <a-radio-group v-model:value="period" button-style="solid" aria-label="统计周期">
          <a-radio-button v-for="[value, label] in periodOptions" :key="value" :value="value">{{ label }}</a-radio-button>
        </a-radio-group>
        <a-date-picker v-if="period !== 'all'" v-model:value="date" value-format="YYYY-MM-DD"
          :allow-clear="false" :disabled-date="disableFuture" aria-label="选择统计日期" />
        <span v-if="summary?.range.from" class="date-range">{{ rangeLabel }}</span>
        <span class="stats-zone">北京时间 · 周一开始</span>
        <a-button :loading="summaryLoading || detailsLoading" @click="refresh">
          <template #icon><reload-outlined /></template>
          刷新
        </a-button>
      </div>
    </a-card>

    <a-alert v-if="summaryError" type="error" show-icon message="加载下载汇总失败" :description="summaryError" />

    <div class="stats-grid">
      <a-card title="下载趋势" :bordered="false" :loading="summaryLoading && !summary" class="trend-card">
        <template v-if="summary">
          <div class="trend-summary">
            <div class="trend-total">
              <span>所选周期下载量</span>
              <strong>{{ formatNumber(summary.selected.downloads) }}</strong>
            </div>
            <div class="legend" aria-label="下载操作来源">
              <span><i class="install-color"></i>点击安装 {{ formatNumber(summary.selected.installClicks) }}</span>
              <span><i class="copy-color"></i>复制命令 {{ formatNumber(summary.selected.commandCopies) }}</span>
            </div>
          </div>
          <template v-if="summary.selected.installClicks || summary.selected.commandCopies">
            <div class="chart" aria-label="下载趋势图">
              <div class="axis" aria-hidden="true"><span>{{ formatNumber(chartMax) }}</span><span>{{ formatNumber(chartMax / 2) }}</span><span>0</span></div>
              <div class="chart-scroll">
                <div class="chart-columns" :style="{ '--columns': summary.trend.length }">
                  <a-tooltip v-for="(point, i) in summary.trend" :key="point.date" :title="pointLabel(point)" :trigger="['hover', 'focus']">
                    <div class="chart-column" tabindex="0" :aria-label="pointLabel(point)">
                      <div class="bar-stack">
                        <div class="copy-color" :style="barHeight(point.commandCopies)"></div>
                        <div class="install-color" :style="barHeight(point.installClicks)"></div>
                      </div>
                      <div class="chart-label">{{ i % labelStep === 0 ? shortDate(point.date) : '' }}</div>
                    </div>
                  </a-tooltip>
                </div>
              </div>
            </div>
          </template>
          <a-empty v-else description="所选周期暂无带日期的下载" :image-style="{ height: '48px' }" />
          <p v-if="undatedDownloads > 0" class="data-note">
            累计量包含 {{ formatNumber(undatedDownloads) }} 次早期下载，当时只记录了总数。
          </p>
        </template>
      </a-card>

      <a-card title="下载排行 · 前 10" :bordered="false" :loading="summaryLoading && !summary">
        <a-table v-if="summary" :columns="rankColumns" :data-source="summary.ranking" row-key="appId"
          size="small" :pagination="false" :locale="{ emptyText: '所选周期暂无下载' }">
          <template #bodyCell="{ column, record, index }">
            <template v-if="column.key === 'rank'">{{ index + 1 }}</template>
            <template v-else-if="column.key === 'app'">
              <button class="app-link" type="button" @click="showAppDetails(record)">{{ record.appName }}</button>
              <div class="app-id">{{ record.appId }}</div>
            </template>
            <template v-else-if="column.key === 'downloads'">{{ formatNumber(record.downloads) }}</template>
          </template>
        </a-table>
      </a-card>
    </div>

    <section ref="detailSection" aria-label="下载明细">
      <a-card title="下载明细" :bordered="false">
        <div class="details-filters">
          <a-radio-group v-model:value="detailView" aria-label="明细视图">
            <a-radio-button value="daily">按日汇总</a-radio-button>
            <a-radio-button value="events">逐笔记录</a-radio-button>
          </a-radio-group>
          <a-input-search v-model:value="searchText" placeholder="搜索应用名称或 ID" aria-label="搜索应用名称或 ID"
            :maxlength="255" allow-clear enter-button="查询" @search="searchDetails" />
          <a-tag v-if="appFilter" closable @close="clearAppFilter">{{ appFilter.appName }}</a-tag>
        </div>
        <a-alert v-if="detailsError" type="error" show-icon message="加载下载明细失败" :description="detailsError" />
        <a-table :columns="detailView === 'events' ? eventColumns : detailColumns" :data-source="details?.list ?? []" :loading="detailsLoading"
          :row-key="record => record.id ?? `${record.date}:${record.appId}`" size="middle" :scroll="{ x: 700 }"
          :pagination="pagination" :locale="{ emptyText: '暂无符合条件的下载明细' }" @change="changePage">
          <template #bodyCell="{ column, record }">
            <template v-if="column.key === 'app'">
              <span>{{ record.appName }}</span>
              <div class="app-id">{{ record.appId }}</div>
            </template>
            <template v-else-if="numericColumns.includes(column.key)">{{ formatNumber(record[column.key]) }}</template>
            <template v-else-if="column.key === 'action'">{{ actionLabels[record.action] }}</template>
          </template>
        </a-table>
      </a-card>
    </section>
  </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import { ReloadOutlined } from '@ant-design/icons-vue';
import admin from '../api/admin';

const overview = [['lifetime', '总下载量'], ['day', '今日'], ['week', '本周'], ['month', '本月'], ['quarter', '本季'], ['year', '本年']];
const periodOptions = [['day', '日'], ['week', '周'], ['month', '月'], ['quarter', '季'], ['year', '年'], ['all', '全部']];
const rankColumns = [
  { title: '排名', key: 'rank', width: 58 },
  { title: '应用', key: 'app' },
  { title: '下载量', key: 'downloads', width: 115, align: 'right' },
];
const detailColumns = [
  { title: '日期', dataIndex: 'date', width: 135 },
  { title: '应用', key: 'app' },
  { title: '点击安装', key: 'installClicks', width: 115, align: 'right' },
  { title: '复制命令', key: 'commandCopies', width: 115, align: 'right' },
  { title: '下载量', key: 'downloads', width: 115, align: 'right' },
];
const eventColumns = [
  { title: '时间', dataIndex: 'occurredAt', width: 185 },
  { title: '应用', key: 'app' },
  { title: '操作', key: 'action', width: 130 },
];
const actionLabels = { install: '点击安装', copy_command: '复制命令' };
const numericColumns = ['installClicks', 'commandCopies', 'downloads'];
const today = () => new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
const formatNumber = (number) => number.toLocaleString('zh-CN');
const disableFuture = (day) => day.format('YYYY-MM-DD') > today();
const period = ref('week');
const date = ref(today());
const detailView = ref('daily');
const summary = ref(null);
const details = ref(null);
const summaryLoading = ref(false);
const detailsLoading = ref(false);
const summaryError = ref('');
const detailsError = ref('');
const searchText = ref('');
const keyword = ref('');
const appFilter = ref(null);
const detailSection = ref(null);
const page = ref(1);
const pageSize = ref(20);
let summaryRequest = 0;
let detailsRequest = 0;

const rangeLabel = computed(() => {
  const { from, to } = summary.value.range;
  return from === to ? from : `${from} 至 ${to}`;
});
const chartMax = computed(() => {
  const highest = Math.max(2, ...(summary.value?.trend ?? []).map(point => point.installClicks + point.commandCopies));
  return Math.ceil(highest / 2) * 2;
});
const labelStep = computed(() => Math.ceil((summary.value?.trend.length ?? 1) / 7));
const barHeight = (count) => ({ height: `${count * 100 / chartMax.value}%` });
const undatedDownloads = computed(() => {
  if (period.value !== 'all' || !summary.value) return 0;
  const { downloads, installClicks, commandCopies } = summary.value.selected;
  return downloads - installClicks - commandCopies;
});
const pagination = computed(() => ({
  current: page.value, pageSize: pageSize.value, total: details.value?.total ?? 0,
  pageSizeOptions: ['20', '50', '100'], showSizeChanger: true, showTotal: (total) => `共 ${formatNumber(total)} 条`,
}));

function shortDate(value) {
  const { bucket } = summary.value.range;
  if (bucket === 'year') return value.slice(0, 4);
  if (bucket === 'month') return `${Number(value.slice(5, 7))}月`;
  return value.slice(5);
}

function pointLabel(point) {
  const { bucket } = summary.value.range;
  const dateLabel = point.date.slice(0, bucket === 'year' ? 4 : bucket === 'month' ? 7 : 10);
  return `${dateLabel} · 点击安装 ${formatNumber(point.installClicks)} · 复制命令 ${formatNumber(point.commandCopies)}`;
}

function rangeParams() {
  return { period: period.value, date: period.value === 'all' ? undefined : date.value };
}

async function loadSummary() {
  const request = ++summaryRequest;
  summaryLoading.value = true;
  summaryError.value = '';
  try {
    const { data } = await admin.getDownloadSummary(rangeParams());
    if (request === summaryRequest) summary.value = data;
  } catch (error) {
    if (request === summaryRequest) summaryError.value = error.message;
  } finally {
    if (request === summaryRequest) summaryLoading.value = false;
  }
}

async function loadDetails() {
  const request = ++detailsRequest;
  detailsLoading.value = true;
  detailsError.value = '';
  try {
    const { data } = await admin.getDownloadDetails({
      ...rangeParams(), view: detailView.value, page: page.value, pageSize: pageSize.value,
      appId: appFilter.value?.appId, keyword: keyword.value || undefined,
    });
    if (request === detailsRequest) details.value = data;
  } catch (error) {
    if (request === detailsRequest) detailsError.value = error.message;
  } finally {
    if (request === detailsRequest) detailsLoading.value = false;
  }
}

function refresh() {
  loadSummary();
  loadDetails();
}

function changePage(pagination) {
  pageSize.value = pagination.pageSize;
  page.value = pagination.current;
}

function searchDetails(value) {
  appFilter.value = null;
  keyword.value = value.trim();
  page.value = 1;
}

function clearAppFilter() {
  appFilter.value = null;
  page.value = 1;
}

function showAppDetails(app) {
  searchText.value = '';
  keyword.value = '';
  appFilter.value = app;
  page.value = 1;
  detailSection.value?.scrollIntoView({ block: 'start' });
}

watch([period, date], () => {
  summary.value = null;
  details.value = null;
  page.value = 1;
  loadSummary();
}, { immediate: true });
watch(detailView, () => {
  details.value = null;
  page.value = 1;
});
watch([period, date, detailView, keyword, appFilter, page, pageSize], loadDetails, { immediate: true });
</script>

<style scoped>
.downloads-dashboard { display: grid; gap: 16px; }
.tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 12px; }
.lifetime-tile { background: #eff6ff; }
.lifetime-tile :deep(.ant-statistic-content) { color: #0958d9; }
.filters, .details-filters, .trend-summary, .legend { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; }
.filters-card :deep(.ant-card-body) { padding: 16px 20px; }
.date-range, .stats-zone, .data-note, .app-id, .trend-total span { color: #595959; font-size: 13px; }
.stats-zone { margin-left: auto; }
.stats-grid { display: grid; grid-template-columns: minmax(0, 1.5fr) minmax(0, 1fr); gap: 16px; align-items: start; }
.trend-summary { justify-content: space-between; gap: 16px; }
.trend-total { display: grid; gap: 2px; }
.trend-total strong { font-size: 30px; font-weight: 600; line-height: 1.2; font-variant-numeric: tabular-nums; }
.legend { font-size: 13px; }
.legend i { display: inline-block; width: 9px; height: 9px; border-radius: 2px; margin-right: 4px; }
.install-color { background: #1677ff; }
.copy-color { background: #087f74; }
.chart { display: flex; gap: 8px; margin: 28px 0 10px; }
.axis { display: flex; min-width: 1em; flex-direction: column; align-items: flex-end; justify-content: space-between; height: 160px; font-size: 11px; color: #595959; }
.chart-scroll { flex: 1; min-width: 0; overflow-x: auto; }
.chart-columns { display: grid; grid-template-columns: repeat(var(--columns), minmax(0, 1fr)); min-width: max(100%, calc(var(--columns) * 16px)); }
.chart-column { position: relative; min-width: 0; }
.chart-column:focus-visible { outline: 2px solid #1677ff; outline-offset: -2px; }
.bar-stack { height: 160px; display: flex; flex-direction: column; align-items: center; justify-content: flex-end; background: linear-gradient(to bottom, #f0f0f0 1px, transparent 1px) 0 0 / 100% 50%; border-bottom: 1px solid #d9d9d9; }
.bar-stack div { width: min(64%, 36px); }
.chart-label { height: 24px; padding-top: 4px; text-align: center; white-space: nowrap; font-size: 11px; color: #595959; }
.trend-card p { margin: 12px 0 0; }
.details-filters { margin-bottom: 14px; }
.details-filters :deep(.ant-input-search) { max-width: 350px; }
.app-link { padding: 0; border: 0; background: none; text-align: left; cursor: pointer; color: #0958d9; font: inherit; }
.app-link:hover { text-decoration: underline; }
.app-id { overflow-wrap: anywhere; }
@media (max-width: 1180px) { .stats-grid { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 640px) { .stats-zone { margin-left: 0; } }
</style>
