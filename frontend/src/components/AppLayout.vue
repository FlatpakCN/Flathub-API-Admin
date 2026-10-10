<template>
  <a-layout style="min-height: 100vh">
    <!-- 侧边栏（lg 以下自动收起为图标栏） -->
    <a-layout-sider
      v-model:collapsed="collapsed"
      collapsible
      breakpoint="lg"
      theme="dark"
      class="sidebar"
    >
      <div class="logo">
        <span v-if="!collapsed" class="logo-text">Flathub 后台</span>
        <span v-else class="logo-text logo-small">后</span>
      </div>
      <div class="sidebar-menu-wrap">
        <a-menu
          v-model:selectedKeys="selectedKeys"
          v-model:openKeys="openKeys"
          theme="dark"
          mode="inline"
          @click="handleMenuClick"
        >
        <a-menu-item key="dashboard" v-if="canSee('dashboard')">
          <template #icon><dashboard-outlined /></template>
          仪表盘
        </a-menu-item>
        <a-sub-menu key="app-builder" v-if="hasAnyVisible(['builder-upload', 'builder-apps', 'builder-config'])">
          <template #icon><tool-outlined /></template>
          <template #title>应用构建</template>
          <a-menu-item key="builder-upload" v-if="canSee('builder-upload')">
            <template #icon><cloud-upload-outlined /></template>
            上传构建
          </a-menu-item>
          <a-menu-item key="builder-apps" v-if="canSee('builder-apps')">
            <template #icon><build-outlined /></template>
            构建管理
          </a-menu-item>
          <a-menu-item key="builder-config" v-if="canSee('builder-config')">
            <template #icon><setting-outlined /></template>
            构建配置
          </a-menu-item>
        </a-sub-menu>
        <a-sub-menu key="data-management" v-if="hasAnyVisible(['apps', 'collection', 'user-collections', 'data-view', 'app-picks', 'sync-logs', 'translate-logs'])">
          <template #icon><database-outlined /></template>
          <template #title>数据管理</template>
          <a-menu-item key="apps" v-if="canSee('apps')">
            <template #icon><appstore-outlined /></template>
            应用管理
          </a-menu-item>
          <a-menu-item key="collection" v-if="canSee('collection')">
            <template #icon><tags-outlined /></template>
            收藏集
          </a-menu-item>
          <a-menu-item key="user-collections" v-if="canSee('user-collections')">
            <template #icon><appstore-outlined /></template>
            应用集管理
          </a-menu-item>
          <a-menu-item key="data-view" v-if="canSee('data-view')">
            <template #icon><database-outlined /></template>
            数据浏览
          </a-menu-item>
          <a-menu-item key="app-picks" v-if="canSee('app-picks')">
            <template #icon><star-outlined /></template>
            精选应用
          </a-menu-item>
          <a-menu-item key="sync-logs" v-if="canSee('sync-logs')">
            <template #icon><file-text-outlined /></template>
            同步日志
          </a-menu-item>
          <a-menu-item key="translate-logs" v-if="canSee('translate-logs')">
            <template #icon><robot-outlined /></template>
            翻译日志
          </a-menu-item>
        </a-sub-menu>
        <a-sub-menu key="comment-management" v-if="hasAnyVisible(['comments', 'sensitive-words'])">
          <template #icon><comment-outlined /></template>
          <template #title>评论管理</template>
          <a-menu-item key="comments" v-if="canSee('comments')">
            <template #icon><comment-outlined /></template>
            评论
          </a-menu-item>
          <a-menu-item key="sensitive-words" v-if="canSee('sensitive-words')">
            <template #icon><stop-outlined /></template>
            敏感词
          </a-menu-item>
        </a-sub-menu>
        <a-sub-menu key="user-management" v-if="hasAnyVisible(['users', 'roles', 'user-logs', 'permissions', 'operations'])">
          <template #icon><user-outlined /></template>
          <template #title>用户管理</template>
          <a-menu-item key="users" v-if="canSee('users')">
            <template #icon><user-outlined /></template>
            账号管理
          </a-menu-item>
          <a-menu-item key="roles" v-if="canSee('roles')">
            <template #icon><team-outlined /></template>
            角色管理
          </a-menu-item>
          <a-menu-item key="user-logs" v-if="canSee('user-logs')">
            <template #icon><file-text-outlined /></template>
            操作日志
          </a-menu-item>
          <a-menu-item key="permissions" v-if="canSee('permissions')">
            <template #icon><safety-outlined /></template>
            权限管理
          </a-menu-item>
          <a-menu-item key="operations" v-if="canSee('operations')">
            <template #icon><tool-outlined /></template>
            操作管理
          </a-menu-item>
        </a-sub-menu>
        <a-sub-menu key="config" v-if="hasAnyVisible(['config-basic', 'config-ai', 'config-storage', 'config-backup'])">
          <template #icon><setting-outlined /></template>
          <template #title>系统配置</template>
          <a-menu-item key="config-basic" v-if="canSee('config-basic')">
            <template #icon><setting-outlined /></template>
            基本设置
          </a-menu-item>
          <a-menu-item key="config-ai" v-if="canSee('config-ai')">
            <template #icon><robot-outlined /></template>
            AI 配置
          </a-menu-item>
          <a-menu-item key="config-storage" v-if="canSee('config-storage')">
            <template #icon><cloud-outlined /></template>
            存储配置
          </a-menu-item>
          <a-menu-item key="config-backup" v-if="canSee('config-backup')">
            <template #icon><cloud-upload-outlined /></template>
            数据备份
          </a-menu-item>
        </a-sub-menu>
      </a-menu>
      </div>
    </a-layout-sider>

    <!-- 主区域 -->
    <a-layout class="main-area">
      <!-- 头部 -->
      <a-layout-header class="header">
        <div class="header-left">
          <menu-unfold-outlined v-if="collapsed" @click="collapsed = !collapsed" class="trigger" />
          <menu-fold-outlined v-else @click="collapsed = !collapsed" class="trigger" />
          <span class="header-title">{{ currentTitle }}</span>
        </div>
        <div class="header-right">
          <a-dropdown>
            <span class="header-user">
              <user-outlined /> {{ currentUser?.displayName || currentUser?.username || '管理员' }}
              <down-outlined class="header-user-arrow" />
            </span>
            <template #overlay>
              <a-menu @click="handleUserMenu">
                <a-menu-item key="profile">
                  <template #icon><user-outlined /></template>
                  个人中心
                </a-menu-item>
                <a-menu-divider />
                <a-menu-item key="logout">
                  <template #icon><logout-outlined /></template>
                  退出登录
                </a-menu-item>
              </a-menu>
            </template>
          </a-dropdown>
        </div>
      </a-layout-header>

      <!-- 内容 -->
      <a-layout-content class="content">
        <router-view />
      </a-layout-content>

      <!-- 底部 -->
      <a-layout-footer class="footer">
        Flathub 镜像加速后台管理系统 v1.0.0
      </a-layout-footer>
    </a-layout>
  </a-layout>
</template>

<script setup>
import { ref, computed, onMounted, onBeforeUnmount, watch } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import { useAppStore } from '../store/app';
import {
  DashboardOutlined,
  DatabaseOutlined,
  AppstoreOutlined,
  FileTextOutlined,
  SettingOutlined,
  TagsOutlined,
  StarOutlined,
  MenuUnfoldOutlined,
  MenuFoldOutlined,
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
  BuildOutlined,
} from '@ant-design/icons-vue';

const router = useRouter();
const route = useRoute();
const appStore = useAppStore();
const collapsed = ref(false);
const selectedKeys = ref(['dashboard']);
const openKeys = ref([]);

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
  'builder-upload': 'BuilderUpload',
  'builder-apps': 'BuilderApps',
  'builder-config': 'BuilderConfig',
  dashboard: 'Dashboard',
  apps: 'AppList',
  'sync-logs': 'SyncLog',
  'translate-logs': 'TranslateLog',
  comments: 'CommentManage',
  'sensitive-words': 'SensitiveWordManage',
  'config-basic': 'ConfigBasic',
  'config-ai': 'ConfigAi',
  'config-storage': 'ConfigStorage',
  'config-backup': 'ConfigBackup',
  collection: 'CollectionLocalize',
  'user-collections': 'UserCollectionManage',
  'data-view': 'DataView',
  'app-picks': 'AppPicksLocalize',
  users: 'UserAccounts',
  roles: 'UserRoles',
  'user-logs': 'UserLogs',
  permissions: 'UserPermissions',
  operations: 'UserOperations',
};

function handleMenuClick({ key }) {
  selectedKeys.value = [key];
  const name = menuRouteMap[key];
  if (name) router.push({ name });
}

// ===== 按权限过滤菜单 =====
// user.permissions 由登录接口返回（超管为 ['*']）；菜单项的权限码取自路由 meta.permission。
// 旧会话（无 permissions 字段）不隐藏任何菜单——下次登录后按新数据过滤，避免升级后"菜单全没了"
function currentUserPermissions() {
  try {
    const user = JSON.parse(localStorage.getItem('admin_user') || 'null');
    if (!user || !Array.isArray(user.permissions)) return null;
    return user.isSuperAdmin ? ['*'] : user.permissions;
  } catch {
    return null;
  }
}
const myPermissions = currentUserPermissions();
function canSee(menuKey) {
  const routeName = menuRouteMap[menuKey];
  if (!routeName || myPermissions == null) return true;
  const required = router.getRoutes().find((r) => r.name === routeName)?.meta?.permission;
  if (!required) return true;
  return myPermissions.includes('*') || myPermissions.includes(required);
}
const hasAnyVisible = (keys) => keys.some((k) => canSee(k));

// 同步路由 → 菜单高亮 & 子菜单展开
function syncMenuWithRoute() {
  const name = route.name;
  if (!name) return;
  const entry = Object.entries(menuRouteMap).find(([, v]) => v === name);
  if (entry) {
    selectedKeys.value = [entry[0]];
  } else if (name === 'Profile') {
    selectedKeys.value = [];
  }
  const key = selectedKeys.value[0];
  // 各分支并列判断：外层再包一层同集合的 if 会把 builder 分支变成不可达死代码
  if (['builder-upload', 'builder-apps', 'builder-config'].includes(key)) {
    openKeys.value = ['app-builder'];
  } else if (['apps', 'collection', 'user-collections', 'data-view', 'app-picks', 'sync-logs', 'translate-logs'].includes(key)) {
    openKeys.value = ['data-management'];
  } else if (['comments', 'sensitive-words'].includes(key)) {
    openKeys.value = ['comment-management'];
  } else if (['users', 'roles', 'user-logs', 'permissions', 'operations'].includes(key)) {
    openKeys.value = ['user-management'];
  } else if (['config-basic', 'config-ai', 'config-storage', 'config-backup'].includes(key)) {
    openKeys.value = ['config'];
  }
}

function handleLogout() {
  localStorage.removeItem('admin_token');
  localStorage.removeItem('admin_user');
  router.push({ name: 'Login' });
}

function handleUserMenu({ key }) {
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
.sidebar {
  position: sticky;
  top: 0;
  left: 0;
  height: 100vh;
  overflow: hidden;
}
.sidebar-menu-wrap {
  height: calc(100vh - 64px);
  overflow-y: auto;
  overflow-x: hidden;
}
.sidebar-menu-wrap::-webkit-scrollbar {
  width: 4px;
}
.sidebar-menu-wrap::-webkit-scrollbar-thumb {
  background: rgba(255, 255, 255, 0.2);
  border-radius: 2px;
}
.main-area {
  overflow: visible;
}
.main-area :deep(.ant-layout-content) {
  overflow: visible;
}
.logo {
  height: 64px;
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
.header {
  position: sticky;
  top: 0;
  z-index: 10;
  background: #fff;
  padding: 0 24px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.08);
}
.header-left {
  display: flex;
  align-items: center;
  gap: 16px;
}
.trigger {
  font-size: 18px;
  cursor: pointer;
  color: #333;
}
.header-title {
  font-size: 16px;
  font-weight: 500;
}
.header-right {
  display: flex;
  align-items: center;
  gap: 16px;
}
.header-user {
  font-size: 13px;
  color: #333;
  padding: 0 8px;
  border-left: 1px solid #d9d9d9;
  cursor: pointer;
  user-select: none;
}
.header-user .anticon {
  margin-right: 4px;
}
.header-user-arrow {
  margin-left: 4px;
  font-size: 11px;
  color: #999;
}
.content {
  margin: 24px;
  min-height: calc(100vh - 134px);
}
.footer {
  text-align: center;
  color: #999;
  font-size: 12px;
  padding: 12px 50px;
}
/* 平板适配 */
@media (max-width: 992px) {
  .header {
    padding: 0 16px;
  }
  .content {
    margin: 16px;
  }
  .footer {
    padding: 12px 16px;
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
    padding: 0 4px;
  }
  .content {
    margin: 12px 12px 16px;
  }
}
</style>
