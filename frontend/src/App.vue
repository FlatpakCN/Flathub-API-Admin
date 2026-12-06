<template>
  <a-config-provider :locale="locale">
    <router-view />
  </a-config-provider>
</template>

<script setup>
import zhCN from 'ant-design-vue/es/locale/zh_CN';
const locale = zhCN;
</script>

<style>
body {
  margin: 0;
  padding: 0;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
}
#app {
  height: 100vh;
}

.admin-toolbar,
.admin-row-meta,
.admin-row-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.admin-toolbar { margin-bottom: 12px; }
.admin-list-footer { justify-content: flex-end; margin: 16px 0 0; }
.admin-ordered-row.ant-list-item {
  display: grid;
  grid-template-columns: 32px minmax(0, 1fr) auto auto;
  gap: 12px;
  align-items: center;
}
.admin-position { color: #595959; font-variant-numeric: tabular-nums; }
.admin-app-name { min-width: 0; overflow-wrap: anywhere; }
.admin-app-id { display: block; color: #595959; font-size: 12px; overflow-wrap: anywhere; }
.admin-preview-list { max-height: 55vh; overflow: auto; padding-inline-start: 24px; }
.admin-preview-list li { padding: 4px 0; overflow-wrap: anywhere; }
@media (max-width: 760px) {
  .admin-ordered-row.ant-list-item { grid-template-columns: 24px minmax(0, 1fr); }
  .admin-ordered-row .admin-row-meta,
  .admin-ordered-row .admin-row-actions { grid-column: 2; }
}
</style>
