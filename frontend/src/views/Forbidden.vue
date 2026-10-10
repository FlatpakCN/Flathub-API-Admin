<template>
  <div class="forbidden-wrap">
    <a-result status="403" title="403" sub-title="抱歉，您没有权限访问该页面。请联系管理员分配对应权限。">
      <template #extra>
        <a-button type="primary" @click="$router.push('/dashboard')">返回仪表盘</a-button>
        <a-button @click="$router.back()">返回上一页</a-button>
      </template>
    </a-result>
  </div>
</template>

<script setup>
</script>

<style scoped>
.forbidden-wrap {
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #f5f5f5;
}
</style>
