<template>
  <div class="login-container">
    <div class="login-card">
      <div class="login-header">
        <h1 class="login-title">Flathub 后台管理</h1>
        <p class="login-desc">请输入管理员账号密码登录</p>
      </div>
      <a-form :model="form" @submit.prevent="handleLogin" layout="vertical">
        <a-form-item label="用户名">
          <a-input
            v-model:value="form.username"
            placeholder="请输入用户名"
            size="large"
            autocomplete="username"
          >
            <template #prefix><user-outlined /></template>
          </a-input>
        </a-form-item>
        <a-form-item label="密码">
          <a-input
            v-model:value="form.password"
            type="password"
            placeholder="请输入密码"
            size="large"
            autocomplete="current-password"
          >
            <template #prefix><lock-outlined /></template>
          </a-input>
        </a-form-item>
        <a-form-item>
          <a-button type="primary" html-type="submit" block size="large" :loading="loading">
            登 录
          </a-button>
        </a-form-item>
      </a-form>
      <div v-if="error" class="login-error">
        <warning-outlined /> {{ error }}
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, reactive } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import { UserOutlined, LockOutlined, WarningOutlined } from '@ant-design/icons-vue';
import request from '../api/public';

const router = useRouter();
const route = useRoute();
const form = reactive({ username: '', password: '' });
const loading = ref(false);
const error = ref('');

async function handleLogin() {
  if (!form.username.trim() || !form.password) {
    error.value = '请输入用户名和密码';
    return;
  }
  loading.value = true;
  error.value = '';

  try {
    // 调用登录接口
    const res = await request.post('/admin/auth/login', {
      username: form.username.trim(),
      password: form.password,
    });
    const { token, user } = res.data;
    // 持久化 token 和用户信息
    localStorage.setItem('admin_token', token);
    localStorage.setItem('admin_user', JSON.stringify(user));
    // 设置 axios 默认头
    request.defaults.headers.common['Authorization'] = `Bearer ${token}`;
    // 跳转
    const redirect = route.query.redirect || '/dashboard';
    router.push(redirect);
  } catch (err) {
    error.value = err.message || '登录失败，请检查用户名和密码';
  } finally {
    loading.value = false;
  }
}

// 页面加载时若已有 token 则尝试跳转
(function init() {
  const saved = localStorage.getItem('admin_token');
  if (saved) {
    request.defaults.headers.common['Authorization'] = `Bearer ${saved}`;
  }
})();
</script>

<style scoped>
.login-container {
  height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  background: linear-gradient(135deg, #1a1a2e 0%, #16213e 50%, #0f3460 100%);
}
.login-card {
  width: 400px;
  padding: 40px;
  background: #fff;
  border-radius: 12px;
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.3);
}
.login-header {
  text-align: center;
  margin-bottom: 32px;
}
.login-title {
  margin: 0 0 8px;
  font-size: 24px;
  color: #1a1a2e;
}
.login-desc {
  margin: 0;
  color: #888;
  font-size: 14px;
}
.login-error {
  margin-top: 16px;
  padding: 8px 12px;
  background: #fff1f0;
  border: 1px solid #ffa39e;
  border-radius: 6px;
  color: #cf1322;
  font-size: 13px;
}
</style>
