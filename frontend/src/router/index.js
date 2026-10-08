/**
 * 路由配置
 * 侧边栏导航：仪表盘、应用管理、同步日志、系统配置
 * （数据同步由 CNB 流水线执行，后台不再提供同步管理页）
 */
import { createRouter, createWebHistory } from 'vue-router';

const routes = [
  {
    path: '/login',
    name: 'Login',
    component: () => import('../views/Login.vue'),
    meta: { title: '登录', hidden: true },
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
        meta: { title: '仪表盘', icon: 'DashboardOutlined' },
      },
      {
        path: 'apps',
        name: 'AppList',
        component: () => import('../views/AppList.vue'),
        meta: { title: '应用管理', icon: 'AppstoreOutlined' },
      },
      {
        path: 'apps/:appId',
        name: 'AppEdit',
        component: () => import('../views/AppEdit.vue'),
        meta: { title: '编辑', hidden: true },
      },
      {
        path: 'builder-upload',
        name: 'BuilderUpload',
        component: () => import('../views/BuilderUpload.vue'),
        meta: { title: '上传构建' },
      },
      {
        path: 'builder-apps',
        name: 'BuilderApps',
        component: () => import('../views/BuilderApps.vue'),
        meta: { title: '构建管理' },
      },
      {
        path: 'builder-config',
        name: 'BuilderConfig',
        component: () => import('../views/BuilderConfig.vue'),
        meta: { title: '构建配置' },
      },
    {
        path: 'sync-logs',
        name: 'SyncLog',
        component: () => import('../views/SyncLog.vue'),
        meta: { title: '同步日志', icon: 'FileTextOutlined' },
      },
      {
        path: 'translate-logs',
        name: 'TranslateLog',
        component: () => import('../views/TranslateLog.vue'),
        meta: { title: '翻译日志', icon: 'RobotOutlined' },
      },
      {
        path: 'comments',
        name: 'CommentManage',
        component: () => import('../views/CommentManage.vue'),
        meta: { title: '评论管理', icon: 'CommentOutlined' },
      },
      {
        path: 'sensitive-words',
        name: 'SensitiveWordManage',
        component: () => import('../views/SensitiveWordManage.vue'),
        meta: { title: '敏感词', icon: 'StopOutlined' },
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
            meta: { title: '基本设置', icon: 'SettingOutlined' },
          },
          {
            path: 'ai',
            name: 'ConfigAi',
            component: () => import('../views/ConfigAi.vue'),
            meta: { title: 'AI 配置', icon: 'RobotOutlined' },
          },
          {
            path: 'storage',
            name: 'ConfigStorage',
            component: () => import('../views/ConfigStorage.vue'),
            meta: { title: '存储配置', icon: 'CloudOutlined' },
          },
          {
            path: 'backup',
            name: 'ConfigBackup',
            component: () => import('../views/ConfigBackup.vue'),
            meta: { title: '数据备份', icon: 'CloudUploadOutlined' },
          },
        ],
      },
      {
        path: 'collection',
        name: 'CollectionLocalize',
        component: () => import('../views/CollectionLocalize.vue'),
        meta: { title: '收藏集', icon: 'TagsOutlined' },
      },
      {
        path: 'user-collections',
        name: 'UserCollectionManage',
        component: () => import('../views/UserCollectionManage.vue'),
        meta: { title: '应用集管理', icon: 'AppstoreOutlined' },
      },
      {
        path: 'data-view',
        name: 'DataView',
        component: () => import('../views/DataView.vue'),
        meta: { title: '数据浏览', icon: 'DatabaseOutlined' },
      },
      {
        path: 'app-picks',
        name: 'AppPicksLocalize',
        component: () => import('../views/AppPicksLocalize.vue'),
        meta: { title: '精选应用', icon: 'StarOutlined' },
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
            meta: { title: '账号管理', icon: 'UserOutlined' },
          },
          {
            path: 'roles',
            name: 'UserRoles',
            component: () => import('../views/UserRoles.vue'),
            meta: { title: '角色管理', icon: 'TeamOutlined' },
          },
          {
            path: 'logs',
            name: 'UserLogs',
            component: () => import('../views/UserLogs.vue'),
            meta: { title: '操作日志', icon: 'FileTextOutlined' },
          },
          {
            path: 'permissions',
            name: 'UserPermissions',
            component: () => import('../views/UserPermissions.vue'),
            meta: { title: '权限管理', icon: 'SafetyOutlined' },
          },
          {
            path: 'operations',
            name: 'UserOperations',
            component: () => import('../views/UserOperations.vue'),
            meta: { title: '操作管理', icon: 'ToolOutlined' },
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

// ===== 路由守卫：未登录 → 跳转登录 =====
router.beforeEach((to, from, next) => {
  // 登录页和健康检查类路径不需登录
  if (to.name === 'Login') return next();

  const token = localStorage.getItem('admin_token');
  if (!token) {
    return next({ name: 'Login', query: { redirect: to.fullPath } });
  }
  next();
});

export default router;
