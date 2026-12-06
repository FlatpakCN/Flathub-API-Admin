/**
 * Axios 实例封装
 */
import axios from 'axios';

const request = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL
    ? `${import.meta.env.VITE_API_BASE_URL}/api`
    : '/api',
  timeout: 30000,
  headers: { 'Content-Type': 'application/json' },
});

// 请求拦截器 — 自动携带 admin_token
request.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem('admin_token');
    if (token && !config.skipAdminAuth) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// 响应拦截器 — 401 跳转登录
// 并发请求同时 401 时只跳转一次（redirecting 标志去重），并带上 redirect 参数回跳原页面
let redirectingToLogin = false;
request.interceptors.response.use(
  (response) => {
    const res = response.data;
    if (res.code !== 0) {
      console.error('[API Error]', res.message);
      return Promise.reject(new Error(res.message));
    }
    return res;
  },
  (error) => {
    if (error.response?.status === 401 && !error.config?.skipAdminAuth &&
        localStorage.getItem('admin_token') && !redirectingToLogin) {
      redirectingToLogin = true;
      localStorage.removeItem('admin_token');
      localStorage.removeItem('admin_user');
      const redirect = encodeURIComponent(window.location.pathname + window.location.search);
      window.location.href = `/login?redirect=${redirect}`;
      return Promise.reject(new Error('未授权，请重新登录'));
    }
    const msg = error.response?.data?.message || error.message || '网络错误';
    console.error('[HTTP Error]', msg);
    const failure = new Error(msg);
    failure.status = error.response?.status;
    return Promise.reject(failure);
  }
);

export default request;

/**
 * 对外公共 API（镜像加速）
 */
export const publicApi = {
  // 获取应用列表
  listApps(params) {
    return request.get('/v2/appstream', { params });
  },
  // 获取应用详情
  getAppDetail(appId) {
    return request.get(`/v2/appstream/${encodeURIComponent(appId)}`);
  },
};
