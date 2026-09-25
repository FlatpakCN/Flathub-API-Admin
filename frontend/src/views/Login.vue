<template>
  <div class="login-container">
    <div class="login-card">
      <div class="login-header">
        <h1 class="login-title">Flathub 后台管理</h1>
        <p class="login-desc">请输入管理员账号密码登录</p>
      </div>
      <n-form :model="form" label-placement="top" @submit.prevent="handleLogin">
        <n-form-item label="用户名">
          <n-input
            v-model:value="form.username"
            placeholder="请输入用户名"
            size="large"
            autocomplete="username"
          >
            <template #prefix>
              <n-icon :component="UserOutlined" />
            </template>
          </n-input>
        </n-form-item>
        <n-form-item label="密码">
          <n-input
            v-model:value="form.password"
            type="password"
            show-password-on="click"
            placeholder="请输入密码"
            size="large"
            autocomplete="current-password"
          >
            <template #prefix>
              <n-icon :component="LockOutlined" />
            </template>
          </n-input>
        </n-form-item>
        <n-button
          attr-type="submit"
          type="primary"
          block
          size="large"
          :loading="loading"
          class="login-btn"
        >
          登 录
        </n-button>
      </n-form>
      <div v-if="error" class="login-error">
        <n-icon :component="WarningOutlined" /> {{ error }}
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, reactive } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import { NForm, NFormItem, NInput, NButton, NIcon } from 'naive-ui';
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

// 页面加载时若已有 token 则设置请求头
(function init() {
  const saved = localStorage.getItem('admin_token');
  if (saved) {
    request.defaults.headers.common['Authorization'] = `Bearer ${saved}`;
  }
})();
</script>

<style scoped>
.login-container {
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: linear-gradient(135deg, #1a1a2e 0%, #16213e 50%, #0f3460 100%);
}
.login-card {
  width: 100%;
  max-width: 400px;
  padding: 40px;
  background: var(--card-bg);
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
  color: var(--text-1);
}
.login-desc {
  margin: 0;
  color: var(--text-3);
  font-size: 14px;
}
.login-btn {
  margin-top: 4px;
}
.login-error {
  margin-top: 16px;
  padding: 8px 12px;
  background: rgba(255, 77, 79, 0.1);
  border: 1px solid var(--danger);
  border-radius: 6px;
  color: var(--danger);
  font-size: 13px;
  display: flex;
  align-items: center;
  gap: 6px;
}
@media (max-width: 576px) {
  .login-card {
    padding: 28px 20px;
  }
}
</style>
