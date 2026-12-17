<template>
  <a-layout style="min-height: 100vh">
    <!-- 侧边栏（lg 以下自动收起为图标栏） -->
    <a-layout-sider
      v-model:collapsed="collapsed"
      collapsible
      :trigger="null"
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
          :selected-keys="selectedKeys"
          :open-keys="openKeys"
          @openChange="handleOpenChange"
          theme="dark"
          mode="inline"
          @click="handleMenuClick"
        >
        <a-menu-item key="dashboard" v-if="canSee('dashboard')">
          <template #icon><dashboard-outlined /></template>
          仪表盘
        </a-menu-item>
        <a-menu-item key="downloads" v-if="canSee('downloads')">
          <template #icon><download-outlined /></template>
          下载统计
        </a-menu-item>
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
          <button type="button" class="trigger" :aria-label="collapsed ? '展开菜单' : '收起菜单'"
            :aria-expanded="!collapsed" @click="collapsed = !collapsed">
            <menu-unfold-outlined v-if="collapsed" />
            <menu-fold-outlined v-else />
          </button>
          <span class="header-title">{{ currentTitle }}</span>
        </div>
        <div class="header-right">
          <a-dropdown :trigger="['click']">
            <button type="button" class="header-user" aria-haspopup="menu">
              <user-outlined /> {{ currentUser?.displayName || currentUser?.username || '管理员' }}
              <down-outlined class="header-user-arrow" />
            </button>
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
        <router-view v-slot="{ Component, route: viewRoute }">
          <component :is="Component" :key="viewRoute.name === 'AppEdit' ? viewRoute.path : undefined" />
        </router-view>
      </a-layout-content>

      <!-- 底部 -->
      <a-layout-footer class="footer">
        Flathub 镜像加速后台管理系统 v1.0.0
      </a-layout-footer>
    </a-layout>
  </a-layout>
</template>

<script setup>
import { adminUser as currentUser, endAdminSession, hasAdminPermission } from '../store/adminSession';
import { ref, computed, watch } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import {
  DashboardOutlined,
  DownloadOutlined,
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
} from '@ant-design/icons-vue';

const router = useRouter();
const route = useRoute();
const collapsed = ref(false);
const expandedGroup = ref();
const popupGroup = ref();
const openKeys = computed(() => {
  const group = collapsed.value ? popupGroup.value : expandedGroup.value;
  return group ? [group] : [];
});

const currentTitle = computed(() => {
  const matched = route.matched[route.matched.length - 1];
  return matched?.meta?.title || 'Flathub 后台';
});

const menuRouteMap = {
  dashboard: 'Dashboard',
  downloads: 'DownloadStats',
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
  const name = menuRouteMap[key];
  if (name === route.name && key === 'dashboard') {
    expandedGroup.value = undefined;
    popupGroup.value = undefined;
  }
  if (name) router.push({ name });
}

function canSee(menuKey) {
  const routeName = menuRouteMap[menuKey];
  const required = router.getRoutes().find((entry) => entry.name === routeName)?.meta?.permission;
  return !required || hasAdminPermission(required);
}
const hasAnyVisible = (keys) => keys.some((k) => canSee(k));

const menuGroups = {
  'data-management': ['apps', 'collection', 'user-collections', 'data-view', 'app-picks', 'sync-logs', 'translate-logs'],
  'comment-management': ['comments', 'sensitive-words'],
  'user-management': ['users', 'roles', 'user-logs', 'permissions', 'operations'],
  config: ['config-basic', 'config-ai', 'config-storage', 'config-backup'],
};
const activeMenu = computed(() => route.meta.menuRoute || route.name);
const selectedKeys = computed(() => {
  const key = Object.keys(menuRouteMap).find((key) => menuRouteMap[key] === activeMenu.value);
  return key && canSee(key) ? [key] : [];
});

function handleOpenChange(keys) {
  const group = keys.find((key) => !openKeys.value.includes(key)) || keys[0];
  if (collapsed.value) popupGroup.value = group;
  else expandedGroup.value = group;
}

watch(() => route.path, () => {
  const key = selectedKeys.value[0];
  expandedGroup.value = Object.keys(menuGroups).find((group) => menuGroups[group].includes(key));
  popupGroup.value = undefined;
}, { immediate: true });

async function handleLogout() {
  const failure = await router.push({ name: 'Login' });
  if (!failure) endAdminSession();
}

function handleUserMenu({ key }) {
  if (key === 'profile') router.push({ name: 'Profile' });
  else if (key === 'logout') handleLogout();
}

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
  min-width: 0;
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
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 16px;
}
.trigger {
  flex: none;
  border: 0;
  padding: 4px;
  background: transparent;
  line-height: 1;
  font-size: 18px;
  cursor: pointer;
  color: #333;
}
.header-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 16px;
  font-weight: 500;
}
.header-right {
  display: flex;
  align-items: center;
  gap: 16px;
}
.header-user {
  max-width: min(44vw, 260px);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  background: transparent;
  border: 0;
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
