/**
 * 主题管理：明亮 / 深色 / 跟随系统（os-theme）
 * 模式持久化到 localStorage，深色判定 = 手动模式优先，auto 时跟随系统
 */
import { computed, ref } from 'vue';
import { darkTheme, useOsTheme } from 'naive-ui';

const STORAGE_KEY = 'admin_theme_mode';
const THEMES = ['light', 'dark', 'auto'];

function readStoredMode() {
  const stored = localStorage.getItem(STORAGE_KEY);
  return THEMES.includes(stored) ? stored : 'auto';
}

// 模块级共享：所有组件读到同一份模式
const mode = ref(readStoredMode());

export function useTheme() {
  const osTheme = useOsTheme();

  const isDark = computed(() => {
    if (mode.value === 'dark') return true;
    if (mode.value === 'light') return false;
    return osTheme.value === 'dark';
  });

  // 传给 n-config-provider 的主题对象
  const naiveTheme = computed(() => (isDark.value ? darkTheme : null));

  function setMode(next) {
    if (!THEMES.includes(next)) return;
    mode.value = next;
    localStorage.setItem(STORAGE_KEY, next);
  }

  function toggle() {
    setMode(isDark.value ? 'light' : 'dark');
  }

  return { mode, isDark, naiveTheme, setMode, toggle };
}
