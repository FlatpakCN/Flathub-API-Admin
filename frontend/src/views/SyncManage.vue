<template>
  <div class="sync-manage">
    <!-- 同步操作栏 -->
    <a-card :bordered="false" style="margin-bottom: 16px">
      <a-row :gutter="16" align="middle">
        <a-col :flex="'auto'">
          <a-space>
            <a-button
              type="primary"
              size="large"
              :loading="syncing || connecting"
              :disabled="syncing"
              @click="handleStartSync"
            >
              <template #icon><sync-outlined :spin="syncing" /></template>
              {{ syncing ? '同步执行中...' : '全量同步' }}
            </a-button>
            <a-button
              size="large"
              :loading="syncing || connecting"
              :disabled="syncing"
              @click="handleStartIncrementalSync"
            >
              <template #icon><sync-outlined /></template>
              增量同步
            </a-button>
            <a-button
              danger
              :disabled="!syncing"
              :loading="stopping"
              @click="handleStopSync"
            >
              <template #icon><stop-outlined /></template>
              停止同步
            </a-button>
            <a-button @click="clearLogs">
              <template #icon><delete-outlined /></template>
              清空输出
            </a-button>
          </a-space>
        </a-col>
        <a-col>
          <a-badge
            :status="syncStatusBadge"
            :text="syncStatusText"
          />
        </a-col>
      </a-row>

      <!-- 线程数调节 -->
      <a-row :gutter="16" style="margin-top: 12px" align="middle">
        <a-col :flex="'200px'">
          <a-space>
            <span style="font-size: 13px; white-space: nowrap;">并发线程数:</span>
            <a-slider
              v-model:value="concurrency"
              :min="1"
              :max="20"
              style="width: 120px"
              :disabled="syncing"
            />
            <a-input-number
              v-model:value="concurrency"
              :min="1"
              :max="20"
              size="small"
              style="width: 60px"
              :disabled="syncing"
            />
          </a-space>
        </a-col>
      </a-row>

      <!-- 数据筛选 -->
      <a-row :gutter="16" style="margin-top: 12px" align="middle">
        <a-col :flex="'200px'">
          <a-space>
            <span style="font-size: 13px; white-space: nowrap;">补齐字段:</span>
            <a-select
              v-model:value="dataFilter"
              style="width: 140px"
              :options="dataFilterOptions"
            />
          </a-space>
        </a-col>
      </a-row>
    </a-card>

    <!-- 类终端日志输出（进度条位于内部上方） -->
    <a-card :bordered="false" class="terminal-card">
      <template #title>
        <a-space>
          <code-outlined />
          <span>同步日志 - 实时输出</span>
        </a-space>
      </template>
      <template #extra>
        <a-space>
          <span v-if="syncing" style="font-size: 12px; color: #888;">
            {{ concurrency }} 线程
          </span>
          <a-tag v-if="connected" color="green">已连接</a-tag>
          <a-tag v-else color="red">未连接</a-tag>
        </a-space>
      </template>

      <!-- 进度条（同步时显示，位于日志内容上方） -->
      <a-progress
        v-if="syncing"
        :percent="progressPercent"
        :status="progressStatus"
        :format="() => `${progressCurrent} / ${progressTotal}`"
        style="margin-bottom: 8px; width: 100%;"
      />

      <div ref="terminalRef" class="terminal">
        <div v-if="logs.length === 0" class="terminal-placeholder">
          点击「全量同步」或「增量同步」按钮启动同步任务，日志将实时显示在此处...
        </div>
        <div v-for="(line, idx) in logs" :key="idx" :class="['line', line.type]">
          <span class="timestamp">{{ line.message }}</span>
        </div>
      </div>
    </a-card>

    <!-- 应用数据表格 -->
    <a-card :bordered="false" style="margin-top: 16px">
      <template #title>
        <a-space>
          <database-outlined />
          <span>应用数据</span>
        </a-space>
      </template>


      <a-table
        :data-source="appList"
        :columns="appColumns"
        :pagination="appPagination"
        :loading="appLoading"
        row-key="app_id"
        size="small"
        @change="onAppTableChange"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'app_id'">
            <a
              :href="`https://flathub.org/apps/${record.app_id}`"
              target="_blank"
              rel="noopener noreferrer"
            >
              {{ record.app_id }}
            </a>
          </template>
          <template v-if="column.key === 'icon_status'">
            <a-tag :color="record.icon ? 'green' : 'default'">
              {{ record.icon ? '有' : '无' }}
            </a-tag>
          </template>
          <template v-if="column.key === 'screenshot_status'">
            <a-tag :color="record.screenshotThumb ? 'green' : 'default'">
              {{ record.screenshotThumb ? '有' : '无' }}
            </a-tag>
          </template>
        </template>
      </a-table>
    </a-card>
  </div>

</template>

<script setup>
import { ref, reactive, computed, onMounted, onUnmounted, nextTick, watch } from 'vue';
import { io } from 'socket.io-client';
import admin from '../api/admin';
import { message } from 'ant-design-vue';
import {
  SyncOutlined,
  DeleteOutlined,
  CodeOutlined,
  StopOutlined,
  DatabaseOutlined,
} from '@ant-design/icons-vue';

// ====== 状态 ======
const syncing = ref(false);
const stopping = ref(false);
const connecting = ref(false);
const logs = ref([]);
const connected = ref(false);
const progressCurrent = ref(0);
const progressTotal = ref(0);
const terminalRef = ref(null);
const concurrency = ref(undefined);

// ====== localStorage 持久化 ======
const LOGS_STORAGE_KEY = 'sync_logs';
const CONCURRENCY_STORAGE_KEY = 'sync_concurrency';
const MAX_SAVED_LOGS = 500;

function saveLogsToStorage() {
  try {
    const recent = logs.value.slice(-MAX_SAVED_LOGS);
    localStorage.setItem(LOGS_STORAGE_KEY, JSON.stringify(recent));
  } catch (_) {
    // localStorage 满时静默失败
  }
}

function restoreLogsFromStorage() {
  try {
    const raw = localStorage.getItem(LOGS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) logs.value = parsed;
    }
  } catch (_) {
    // ignore
  }
}

let socket = null;

// ====== 计算属性 ======
const progressPercent = computed(() => {
  if (progressTotal.value === 0) return 0;
  return Math.round((progressCurrent.value / progressTotal.value) * 100);
});

const progressStatus = computed(() => {
  if (syncing.value) return 'active';
  return progressPercent.value === 100 ? 'success' : 'exception';
});

const syncStatusBadge = computed(() => {
  if (syncing.value) return 'processing';
  return connected.value ? 'success' : 'default';
});

const syncStatusText = computed(() => {
  if (syncing.value) return '同步中...';
  return '就绪';
});

// ====== 应用数据表格 ======
const appList = ref([]);
const appLoading = ref(false);
const appPage = ref(1);
const appTotal = ref(0);
const appPagination = computed(() => ({
  current: appPage.value,
  pageSize: 20,
  showSizeChanger: false,
  showTotal: (total) => `共 ${total} 条`,
}));
const dataFilter = ref('all');
const dataFilterOptions = [
  { value: 'all', label: '全部应用' },
  { value: 'logo', label: '缺失Logo' },
  { value: 'screenshot', label: '缺失截图' },
];
const appColumns = [
  { title: 'App ID', dataIndex: 'app_id', key: 'app_id', width: 280, ellipsis: true },
  { title: '名称 (EN)', dataIndex: 'name_en', key: 'name_en', width: 200, ellipsis: true },
  { title: '名称 (ZH)', dataIndex: 'name_zh', key: 'name_zh', width: 200, ellipsis: true },
  { title: 'Logo', dataIndex: 'icon_status', key: 'icon_status', width: 80 },
  { title: '截图', dataIndex: 'screenshot_status', key: 'screenshot_status', width: 80 },
];

async function loadAppData() {
  appLoading.value = true;
  try {
    const params = { page: appPage.value, pageSize: 20 };
    const res = await admin.listApps(params);
    appList.value = res.data?.data || [];
    appTotal.value = res.data?.total || 0;
  } catch (err) {
    message.error('加载应用数据失败: ' + err.message);
  } finally {
    appLoading.value = false;
  }
}

function onAppTableChange(pagination) {
  appPage.value = pagination.current;
  loadAppData();
}

// ====== 自动滚动到底部（类终端跟随） ======
let userScrolledUp = false;

watch(logs, async () => {
  await nextTick();
  const el = terminalRef.value;
  if (!el) return;
  // 如果用户没有主动上滚，自动滚到底部
  if (!userScrolledUp) {
    el.scrollTop = el.scrollHeight;
  }
  // 保存日志到 localStorage
  saveLogsToStorage();
}, { deep: true });

// 线程数变动时保存到 localStorage
watch(concurrency, (val) => {
  try {
    localStorage.setItem(CONCURRENCY_STORAGE_KEY, String(val));
  } catch (_) { /* ignore */ }
});

// ====== 日志行处理 ======
function addLog(type, rawMessage) {
  let messageText = rawMessage;
  // 处理进度事件
  if (type === 'progress') {
    try {
      const p = JSON.parse(rawMessage);
      if (p.current !== undefined) progressCurrent.value = p.current;
      if (p.total !== undefined) progressTotal.value = p.total;
    } catch (_) {}
    return;
  }
  // 同步完成
  if (type === 'done') {
    syncing.value = false;
    return;
  }
  if (type === 'error' || type === 'item-fail') {
    messageText = '✘ ' + rawMessage.replace(/^.*?✘\s*/g, '');
  }
  logs.value.push({ type, message: messageText });
}

function clearLogs() {
  logs.value = [];
  progressCurrent.value = 0;
  progressTotal.value = 0;
}

// ====== Socket.IO 连接 ======
function connectSocket() {
  connecting.value = true;
  // 通过 Vite proxy 连接（不需要显式指定端口）
  socket = io('/', {
    transports: ['websocket', 'polling'],
  });

  socket.on('connect', () => {
    console.log('[Socket.IO] 已连接');
    connected.value = true;
    connecting.value = false;
    // 连接后检查后端同步状态（用于刷新后恢复）
    checkSyncStatus();
  });

  socket.on('sync:log', (data) => {
    addLog(data.type, data.message);
  });

  socket.on('sync:done', () => {
    syncing.value = false;
  });

  socket.on('disconnect', () => {
    console.log('[Socket.IO] 已断开');
    connected.value = false;
  });

  socket.on('connect_error', (err) => {
    console.error('[Socket.IO] 连接失败:', err.message);
    connecting.value = false;
    connected.value = false;
  });
}

// ====== 加载配置 ======
async function loadConfig() {
  try {
    const res = await admin.getSyncConfig();
    if (res.data?.concurrency !== undefined) {
      concurrency.value = res.data.concurrency;
    }
  } catch (_) {
    // 使用默认值
  }
  // 确保 concurrency 有值
  if (concurrency.value === undefined || concurrency.value === null) {
    concurrency.value = 3;
  }
}

/**
 * 等待 Socket 连接（指数退避，最长 5 秒）
 */
function waitForSocket(maxWaitMs = 5000) {
  return new Promise((resolve) => {
    const start = Date.now();
    let delay = 100;
    function poll() {
      if (connected.value) return resolve(true);
      if (Date.now() - start >= maxWaitMs) return resolve(false);
      delay = Math.min(delay * 2, 1000); // 100 → 200 → 400 → 800 → 1000ms
      setTimeout(poll, delay);
    }
    poll();
  });
}

// ====== 同步操作 ======
async function handleStartSync() {
  if (syncing.value) return;

  syncing.value = true;
  progressCurrent.value = 0;
  progressTotal.value = 0;

  // 如果 socket 未连接，重连
  if (!connected.value) {
    connectSocket();
    await waitForSocket();
  }

  admin.triggerSync(concurrency.value, dataFilter.value)
    .then((res) => {
      message.success(res.msg || '同步任务已启动');
      const filterLabel = dataFilter.value === 'all'
        ? '全量'
        : `仅缺失${dataFilterOptions.find(o => o.value === dataFilter.value)?.label || dataFilter.value}`;
      addLog('info', `[${new Date().toLocaleTimeString()}] ◉ 同步任务已启动 (ID: ${res.data?.syncId}, 并发: ${concurrency.value} 线程, 范围: ${filterLabel})`);
    })
    .catch((err) => {
      message.error('启动同步失败: ' + err.message);
      syncing.value = false;
    });
}

async function handleStartIncrementalSync() {
  if (syncing.value) return;

  syncing.value = true;
  progressCurrent.value = 0;
  progressTotal.value = 0;

  // 如果 socket 未连接，重连
  if (!connected.value) {
    connectSocket();
    await waitForSocket();
  }

  admin.triggerIncrementalSync(concurrency.value, dataFilter.value)
    .then((res) => {
      message.success(res.msg || '增量同步任务已启动');
      const filterLabel = dataFilter.value === 'all'
        ? '全量'
        : `仅缺失${dataFilterOptions.find(o => o.value === dataFilter.value)?.label || dataFilter.value}`;
      addLog('info', `[${new Date().toLocaleTimeString()}] ◉ 增量同步任务已启动 (ID: ${res.data?.syncId}, 并发: ${concurrency.value} 线程, 范围: ${filterLabel})`);
    })
    .catch((err) => {
      message.error('启动增量同步失败: ' + err.message);
      syncing.value = false;
    });
}

async function handleStopSync() {
  stopping.value = true;
  try {
    const res = await admin.abortSync();
    message.info(res.msg || '已发送中止请求');
    addLog('warn', `[${new Date().toLocaleTimeString()}] ⚠ 已发送同步中止请求，等待 worker 停止...`);
  } catch (err) {
    message.error('停止同步失败: ' + err.message);
    addLog('error', `[${new Date().toLocaleTimeString()}] ✘ 停止同步失败: ${err.message}`);
  } finally {
    stopping.value = false;
  }
}

// ====== 终端手动滚动检测 ======
function onTerminalScroll() {
  const el = terminalRef.value;
  if (!el) return;
  // 判断是否滚动到底部（允许 5px 误差）
  const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 5;
  userScrolledUp = !atBottom;
}

// ====== 后端同步状态检查（刷新后恢复用） ======
async function checkSyncStatus() {
  try {
    const res = await admin.getSyncStatus();
    if (res.data?.syncing) {
      syncing.value = true;
      addLog('info', `[${new Date().toLocaleTimeString()}] ◉ 检测到后端同步仍在进行，已恢复日志监听`);
    }
  } catch (_) {
    // 静默失败，默认就绪状态
  }
}

// ====== 生命周期 ======
onMounted(() => {
  // 从 localStorage 恢复上次的日志和线程数
  restoreLogsFromStorage();
  // concurrency 已在 ref 初始化时从 localStorage 读取
  connectSocket();
  loadConfig();
  loadAppData();
  const el = terminalRef.value;
  if (el) {
    el.addEventListener('scroll', onTerminalScroll);
    // 挂载后自动滚到底部（如果用户上次在底部）
    el.scrollTop = el.scrollHeight;
  }
});

onUnmounted(() => {
  if (socket) {
    socket.disconnect();
    socket = null;
  }
  const el = terminalRef.value;
  if (el) {
    el.removeEventListener('scroll', onTerminalScroll);
  }
});
</script>

<style scoped>
.sync-manage {
  height: 100%;
  display: flex;
  flex-direction: column;
}

.terminal-card {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
}
.terminal-card :deep(.ant-card-body) {
  flex: 1;
  padding: 0;
  min-height: 0;
}

.terminal {
  background: #1e1e1e;
  color: #d4d4d4;
  font-family: 'Consolas', 'Monaco', 'Courier New', monospace;
  font-size: 13px;
  line-height: 1.6;
  padding: 12px 16px;
  height: 540px;
  overflow-y: auto;
  white-space: pre-wrap;
  word-break: break-all;
}

.terminal-placeholder {
  color: #666;
  font-style: italic;
  padding: 40px 0;
  text-align: center;
}

.line {
  padding: 0;
  margin: 0;
  min-height: 1.4em;
}

/* 日志类型颜色 */
.line.info {
  color: #d4d4d4;
}
.line.success {
  color: #4ec9b0;
}
.line.error {
  color: #f44747;
}
.line.warn {
  color: #dcdcaa;
}
.line.item-ok {
  color: #6a9955;
  font-size: 12px;
}
.line.item-fail {
  color: #f44747;
  font-size: 12px;
}

/* 滚动条样式 */
.terminal::-webkit-scrollbar {
  width: 8px;
}
.terminal::-webkit-scrollbar-track {
  background: #252526;
}
.terminal::-webkit-scrollbar-thumb {
  background: #424242;
  border-radius: 4px;
}
.terminal::-webkit-scrollbar-thumb:hover {
  background: #555;
}
</style>
