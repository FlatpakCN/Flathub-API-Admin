/**
 * 路由配置
 * 侧边栏导航：仪表盘、应用管理、同步日志、系统配置
 * （数据同步由 CNB 流水线执行，后台不再提供同步管理页）
 */
import { createRouter, createWebHistory } from 'vue-router';
import { hasAdminPermission, refreshAdminSession } from '../store/adminSession';

const routes = [
  {
    path: '/login',
    name: 'Login',
    component: () => import('../views/Login.vue'),
    meta: { title: '登录', hidden: true },
  },
  {
    // 无权限访问受控页面时的落点（不挂 AppLayout，避免侧栏再发请求）
    path: '/403',
    name: 'Forbidden',
    component: () => import('../views/Forbidden.vue'),
    meta: { title: '无权限', hidden: true },
  },
  {
    path: '/',
    component: () => import('../components/AppLayout.vue'),
    redirect: '/dashboard',
    children: [
      {
        path: 'dashboard',
        name: 'Dashboard',
        component: () => import('../views/Dashboard.vue'),
        meta: { title: '仪表盘', icon: 'DashboardOutlined', permission: 'dashboard:view' },
      },
      {
        path: 'downloads',
        name: 'DownloadStats',
        component: () => import('../views/DownloadStats.vue'),
        meta: { title: '下载统计', icon: 'DownloadOutlined', permission: 'dashboard:view' },
      },
      {
        path: 'apps',
        name: 'AppList',
        component: () => import('../views/AppList.vue'),
        meta: { title: '应用管理', icon: 'AppstoreOutlined', permission: 'app:list' },
      },
      {
        path: 'apps/:appId',
        name: 'AppEdit',
        component: () => import('../views/AppEdit.vue'),
        meta: { title: '编辑', hidden: true, permission: 'app:list', menuRoute: 'AppList' },
      },
      {
        path: 'sync-logs',
        name: 'SyncLog',
        component: () => import('../views/SyncLog.vue'),
        meta: { title: '同步日志', icon: 'FileTextOutlined', permission: 'sync:view' },
      },
      {
        path: 'translate-logs',
        name: 'TranslateLog',
        component: () => import('../views/TranslateLog.vue'),
        meta: { title: '翻译日志', icon: 'RobotOutlined', permission: 'app:list' },
      },
      {
        path: 'comments',
        name: 'CommentManage',
        component: () => import('../views/CommentManage.vue'),
        meta: { title: '评论管理', icon: 'CommentOutlined', permission: 'comment:list' },
      },
      {
        path: 'sensitive-words',
        name: 'SensitiveWordManage',
        component: () => import('../views/SensitiveWordManage.vue'),
        meta: { title: '敏感词', icon: 'StopOutlined', permission: 'comment:list' },
      },
      {
        path: 'profile',
        name: 'Profile',
        component: () => import('../views/Profile.vue'),
        meta: { title: '个人中心', hidden: true },
      },
      {
        path: 'config',
        redirect: '/config/basic',
        children: [
          {
            path: 'basic',
            name: 'ConfigBasic',
            component: () => import('../views/ConfigBasic.vue'),
            meta: { title: '基本设置', icon: 'SettingOutlined', permission: 'system:config' },
          },
          {
            path: 'ai',
            name: 'ConfigAi',
            component: () => import('../views/ConfigAi.vue'),
            meta: { title: 'AI 配置', icon: 'RobotOutlined', permission: 'system:config' },
          },
          {
            path: 'storage',
            name: 'ConfigStorage',
            component: () => import('../views/ConfigStorage.vue'),
            meta: { title: '存储配置', icon: 'CloudOutlined', permission: 'system:config' },
          },
          {
            path: 'backup',
            name: 'ConfigBackup',
            component: () => import('../views/ConfigBackup.vue'),
            meta: { title: '数据备份', icon: 'CloudUploadOutlined', permission: 'backup:manage' },
          },
        ],
      },
      {
        path: 'collection',
        name: 'CollectionLocalize',
        component: () => import('../views/CollectionLocalize.vue'),
        meta: { title: '收藏集', icon: 'TagsOutlined', permission: 'collection:view' },
      },
      {
        path: 'user-collections',
        name: 'UserCollectionManage',
        component: () => import('../views/UserCollectionManage.vue'),
        meta: { title: '应用集管理', icon: 'AppstoreOutlined', permission: 'collection:view' },
      },
      {
        path: 'data-view',
        name: 'DataView',
        component: () => import('../views/DataView.vue'),
        meta: { title: '数据浏览', icon: 'DatabaseOutlined', permission: 'app:list' },
      },
      {
        path: 'app-picks',
        name: 'AppPicksLocalize',
        component: () => import('../views/AppPicksLocalize.vue'),
        meta: { title: '精选应用', icon: 'StarOutlined', permission: 'apppicks:view' },
      },
      // ===== 用户管理（容器级路由，默认重定向到账号） =====
      {
        path: 'users',
        redirect: '/users/accounts',
        children: [
          {
            path: 'accounts',
            name: 'UserAccounts',
            component: () => import('../views/UserAccounts.vue'),
            meta: { title: '账号管理', icon: 'UserOutlined', permission: 'user:list' },
          },
          {
            path: 'roles',
            name: 'UserRoles',
            component: () => import('../views/UserRoles.vue'),
            meta: { title: '角色管理', icon: 'TeamOutlined', permission: 'role:list' },
          },
          {
            path: 'logs',
            name: 'UserLogs',
            component: () => import('../views/UserLogs.vue'),
            meta: { title: '操作日志', icon: 'FileTextOutlined', permission: 'log:view' },
          },
          {
            path: 'permissions',
            name: 'UserPermissions',
            component: () => import('../views/UserPermissions.vue'),
            meta: { title: '权限管理', icon: 'SafetyOutlined', permission: 'permission:list' },
          },
          {
            path: 'operations',
            name: 'UserOperations',
            component: () => import('../views/UserOperations.vue'),
            meta: { title: '操作管理', icon: 'ToolOutlined', permission: 'operation:list' },
          },
        ],
      },
    ],
  },
];

const router = createRouter({
  history: createWebHistory(),
  routes,
});

router.beforeEach(async (to) => {
  if (to.name === 'Login') return true;

  const token = localStorage.getItem('admin_token');
  if (!token) return { name: 'Login', query: { redirect: to.fullPath } };
  try {
    await refreshAdminSession(token);
  } catch (error) {
    if (error.status === 401 || !localStorage.getItem('admin_token')) return false;
    if (error.status === 403 && to.name !== 'Forbidden') return { name: 'Forbidden' };
  }
  const permission = to.meta.permission;
  if (permission && !hasAdminPermission(permission)) {
    return { name: 'Forbidden', query: { from: to.fullPath } };
  }
  return true;
});

export default router;
