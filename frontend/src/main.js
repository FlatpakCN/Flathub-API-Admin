/**
 * 应用入口
 * Naive UI 按需引入（组件在各文件内单独 import），无需全局注册
 */
import { createApp } from 'vue';
import { createPinia } from 'pinia';

import App from './App.vue';
import router from './router';

const app = createApp(App);

app.use(createPinia());
app.use(router);

app.mount('#app');
