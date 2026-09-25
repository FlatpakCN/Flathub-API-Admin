<template>
  <n-config-provider
    :theme="naiveTheme"
    :theme-overrides="themeOverrides"
    :locale="zhCN"
    :date-locale="dateZhCN"
  >
    <n-dialog-provider>
      <n-message-provider>
        <router-view />
      </n-message-provider>
    </n-dialog-provider>
  </n-config-provider>
</template>

<script setup>
import { computed, watchEffect } from 'vue';
import { zhCN, dateZhCN, NConfigProvider, NDialogProvider, NMessageProvider } from 'naive-ui';
import { useTheme } from './composables/useTheme';

const { isDark, naiveTheme } = useTheme();

// 主色沿用蓝色系，保证与旧版视觉连续
const themeOverrides = computed(() => ({
  common: {
    primaryColor: '#1677ff',
    primaryColorHover: '#4096ff',
    primaryColorPressed: '#0958d9',
    primaryColorSuppl: '#4096ff',
    borderRadius: '6px',
  },
}));

// 深色模式同步到根元素，供自定义 CSS 变量切换
watchEffect(() => {
  document.documentElement.classList.toggle('dark-mode', isDark.value);
});
</script>

<style>
body {
  margin: 0;
  padding: 0;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  background: var(--page-bg);
  color: var(--text-1);
  transition: background-color 0.3s, color 0.3s;
}
#app {
  min-height: 100vh;
}

/* ===== 自定义 CSS 变量（明亮/深色双套） ===== */
:root {
  --page-bg: #f5f7fa;
  --card-bg: #ffffff;
  --card-border: #e5e7eb;
  --card-shadow: 0 1px 3px rgba(0, 0, 0, 0.06);
  --text-1: #1f1f1f;
  --text-2: #555;
  --text-3: #999;
  --muted-bg: #f5f5f5;
  --hover-bg: rgba(0, 0, 0, 0.04);
  --success: #52c41a;
  --warning: #faad14;
  --danger: #ff4d4f;
  --info: #1677ff;
}
html.dark-mode {
  --page-bg: #101014;
  --card-bg: #18181c;
  --card-border: #2e2e33;
  --card-shadow: 0 1px 3px rgba(0, 0, 0, 0.4);
  --text-1: #e5e5e5;
  --text-2: #b3b3b3;
  --text-3: #7a7a7a;
  --muted-bg: #232328;
  --hover-bg: rgba(255, 255, 255, 0.07);
  --success: #63daab;
  --warning: #f2c97d;
  --danger: #e88080;
  --info: #5ca3f3;
}
</style>
