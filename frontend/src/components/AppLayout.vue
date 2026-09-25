<template>
  <n-layout has-sider position="absolute" class="app-layout">
    <!-- 侧边栏（lg 以下自动收起为图标栏） -->
    <n-layout-sider
      v-model:collapsed="collapsed"
      collapse-mode="width"
      :collapsed-width="64"
      :width="220"
      show-trigger
      breakpoint="lg"
      bordered
      inverted
      class="sidebar"
    >
      <div class="sidebar-inner">
        <div class="logo">
          <span v-if="!collapsed" class="logo-text">Flathub 后台</span>
          <span v-else class="logo-text logo-small">F</span>
        </div>
        <div class="menu-wrap">
          <n-menu
            :value="selectedKey"
            :options="menuOptions"
            :expanded-keys="expandedKeys"
            @update:value="handleMenuSelect"
            @update:expanded-keys="(keys) => (expandedKeys = keys)"
          />
        </div>
      </div>
    </n-layout-sider>

    <!-- 主区域 -->
    <n-layout
      class="main-layout"
      :content-style="{ display: 'flex', flexDirection: 'column', minHeight: '100%' }"
    >
      <n-layout-header bordered class="header">
        <span class="header-title">{{ currentTitle }}</span>
        <div class="header-right">
          <!-- 主题切换：浅色 / 深色 / 跟随系统 -->
          <n-dropdown :options="themeOptions" trigger="click" @select="handleThemeSelect">
            <n-button quaternary circle size="small" class="theme-btn" :title="'主题：' + currentModeLabel">
              <template #icon>
                <n-icon :component="BulbOutlined" />
              </template>
            </n-button>
          </n-dropdown>

          <n-dropdown :options="userOptions" trigger="click" @select="handleUserMenu">
            <span class="header-user">
              <n-icon :component="UserOutlined" :size="15" />
              {{ currentUser?.displayName || currentUser?.username || '管理员' }}
              <n-icon :component="DownOutlined" :size="11" class="header-user-arrow" />
            </span>
          </n-dropdown>
        </div>
      </n-layout-header>

      <div class="content">
        <router-view />
      </div>

      <n-layout-footer bordered class="footer">
        Flathub 镜像加速后台管理系统 v1.0.0
      </n-layout-footer>
    </n-layout>
  </n-layout>
</template>

<script setup>
import { ref, computed, h, onMounted, onBeforeUnmount, watch } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import {
  NLayout,
  NLayoutSider,
  NLayoutHeader,
  NLayoutFooter,
  NMenu,
  NDropdown,
  NButton,
  NIcon,
} from 'naive-ui';
import { useTheme } from '../composables/useTheme';
import { useAppStore } from '../store/app';
import {
  DashboardOutlined,
  DatabaseOutlined,
  AppstoreOutlined,
  FileTextOutlined,
  SettingOutlined,
  TagsOutlined,
  StarOutlined,
  UserOutlined,
  TeamOutlined,
  SafetyOutlined,
  ToolOutlined,
  LogoutOutlined,
  CommentOutlined,
  StopOutlined,
  DownOutlined,
  RobotOutlined,
  CloudOutlined,
  CloudUploadOutlined,
  BulbOutlined,
} from '@ant-design/icons-vue';

const router = useRouter();
const route = useRoute();
const appStore = useAppStore();
const { mode: themeMode, setMode } = useTheme();

const collapsed = ref(false);
const selectedKey = ref('dashboard');
const expandedKeys = ref([]);

function renderIcon(icon) {
  return () => h(NIcon, null, { default: () => h(icon) });
}

const menuOptions = [
  { label: '仪表盘', key: 'dashboard', icon: renderIcon(DashboardOutlined) },
  {
    label: '数据管理',
    key: 'data-management',
    icon: renderIcon(DatabaseOutlined),
    children: [
      { label: '应用管理', key: 'apps', icon: renderIcon(AppstoreOutlined) },
      { label: '收藏集', key: 'collection', icon: renderIcon(TagsOutlined) },
      { label: '数据浏览', key: 'data-view', icon: renderIcon(DatabaseOutlined) },
      { label: '精选应用', key: 'app-picks', icon: renderIcon(StarOutlined) },
      { label: '同步日志', key: 'sync-logs', icon: renderIcon(FileTextOutlined) },
    ],
  },
  {
    label: '评论管理',
    key: 'comment-management',
    icon: renderIcon(CommentOutlined),
    children: [
      { label: '评论', key: 'comments', icon: renderIcon(CommentOutlined) },
      { label: '敏感词', key: 'sensitive-words', icon: renderIcon(StopOutlined) },
    ],
  },
  {
    label: '用户管理',
    key: 'user-management',
    icon: renderIcon(UserOutlined),
    children: [
      { label: '账号管理', key: 'users', icon: renderIcon(UserOutlined) },
      { label: '角色管理', key: 'roles', icon: renderIcon(TeamOutlined) },
      { label: '操作日志', key: 'user-logs', icon: renderIcon(FileTextOutlined) },
      { label: '权限管理', key: 'permissions', icon: renderIcon(SafetyOutlined) },
      { label: '操作管理', key: 'operations', icon: renderIcon(ToolOutlined) },
    ],
  },
  {
    label: '系统配置',
    key: 'config',
    icon: renderIcon(SettingOutlined),
    children: [
      { label: '基本设置', key: 'config-basic', icon: renderIcon(SettingOutlined) },
      { label: 'AI 配置', key: 'config-ai', icon: renderIcon(RobotOutlined) },
      { label: '存储配置', key: 'config-storage', icon: renderIcon(CloudOutlined) },
      { label: '数据备份', key: 'config-backup', icon: renderIcon(CloudUploadOutlined) },
    ],
  },
];

// 当前登录用户
const currentUser = ref(null);
try {
  const stored = localStorage.getItem('admin_user');
  if (stored) currentUser.value = JSON.parse(stored);
} catch { /* ignore */ }

const currentTitle = computed(() => {
  const matched = route.matched[route.matched.length - 1];
  return matched?.meta?.title || 'Flathub 后台';
});

const menuRouteMap = {
  dashboard: 'Dashboard',
  apps: 'AppList',
  'sync-logs': 'SyncLog',
  comments: 'CommentManage',
  'sensitive-words': 'SensitiveWordManage',
  'config-basic': 'ConfigBasic',
  'config-ai': 'ConfigAi',
  'config-storage': 'ConfigStorage',
  'config-backup': 'ConfigBackup',
  collection: 'CollectionLocalize',
  'data-view': 'DataView',
  'app-picks': 'AppPicksLocalize',
  users: 'UserAccounts',
  roles: 'UserRoles',
  'user-logs': 'UserLogs',
  permissions: 'UserPermissions',
  operations: 'UserOperations',
};

function handleMenuSelect(key) {
  selectedKey.value = key;
  const name = menuRouteMap[key];
  if (name) router.push({ name });
}

// 同步路由 → 菜单高亮 & 子菜单展开
function syncMenuWithRoute() {
  const name = route.name;
  if (!name) return;
  const entry = Object.entries(menuRouteMap).find(([, v]) => v === name);
  if (entry) {
    selectedKey.value = entry[0];
  } else if (name === 'Profile') {
    selectedKey.value = null;
  }
  const key = selectedKey.value;
  if (['apps', 'collection', 'data-view', 'app-picks', 'sync-logs'].includes(key)) {
    expandedKeys.value = ['data-management'];
  } else if (['comments', 'sensitive-words'].includes(key)) {
    expandedKeys.value = ['comment-management'];
  } else if (['users', 'roles', 'user-logs', 'permissions', 'operations'].includes(key)) {
    expandedKeys.value = ['user-management'];
  } else if (['config-basic', 'config-ai', 'config-storage', 'config-backup'].includes(key)) {
    expandedKeys.value = ['config'];
  }
}

// ===== 主题切换 =====
const themeOptions = [
  { label: '浅色模式', key: 'light' },
  { label: '深色模式', key: 'dark' },
  { label: '跟随系统', key: 'auto' },
];
const currentModeLabel = computed(
  () => themeOptions.find((o) => o.key === themeMode.value)?.label || '跟随系统'
);
function handleThemeSelect(key) {
  setMode(key);
}

// ===== 用户菜单 =====
const userOptions = [
  { label: '个人中心', key: 'profile', icon: renderIcon(UserOutlined) },
  { type: 'divider', key: 'user-divider' },
  { label: '退出登录', key: 'logout', icon: renderIcon(LogoutOutlined) },
];

function handleLogout() {
  localStorage.removeItem('admin_token');
  localStorage.removeItem('admin_user');
  router.push({ name: 'Login' });
}

function handleUserMenu(key) {
  if (key === 'profile') router.push({ name: 'Profile' });
  else if (key === 'logout') handleLogout();
}

// 个人中心保存资料后刷新顶栏显示名
function reloadUser() {
  try {
    const stored = localStorage.getItem('admin_user');
    if (stored) currentUser.value = JSON.parse(stored);
  } catch { /* ignore */ }
}
window.addEventListener('user-updated', reloadUser);
onBeforeUnmount(() => window.removeEventListener('user-updated', reloadUser));

onMounted(() => {
  syncMenuWithRoute();
  appStore.fetchStats();
});

// 路由变化时更新菜单
watch(() => route.name, () => {
  syncMenuWithRoute();
});
</script>

<style scoped>
.app-layout {
  min-height: 100vh;
}
.sidebar-inner {
  display: flex;
  flex-direction: column;
  height: 100%;
}
.logo {
  height: 64px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 0 16px;
}
.logo-text {
  color: #fff;
  font-size: 15px;
  font-weight: 600;
  white-space: nowrap;
}
.menu-wrap {
  flex: 1;
  overflow-y: auto;
  overflow-x: hidden;
  padding-bottom: 16px;
}
.header {
  position: sticky;
  top: 0;
  z-index: 20;
  height: 56px;
  padding: 0 24px;
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.header-title {
  font-size: 16px;
  font-weight: 500;
}
.header-right {
  display: flex;
  align-items: center;
  gap: 12px;
}
.theme-btn {
  font-size: 16px;
}
.header-user {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 13px;
  padding: 4px 10px;
  border-left: 1px solid var(--card-border);
  cursor: pointer;
  user-select: none;
  color: var(--text-1);
}
.header-user-arrow {
  opacity: 0.55;
}
.content {
  flex: 1;
  padding: 20px 24px;
  min-width: 0;
}
.footer {
  margin-top: auto;
  text-align: center;
  color: var(--text-3);
  font-size: 12px;
  padding: 12px 24px;
}
/* 平板适配 */
@media (max-width: 992px) {
  .header {
    padding: 0 16px;
  }
  .content {
    padding: 16px;
  }
}
/* 手机适配 */
@media (max-width: 576px) {
  .header {
    padding: 0 12px;
  }
  .header-title {
    font-size: 15px;
  }
  .header-user {
    padding: 4px 4px;
  }
  .content {
    padding: 12px 12px 16px;
  }
}
</style>
