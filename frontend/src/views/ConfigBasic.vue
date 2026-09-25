<template>
  <div class="config-basic">
    <n-card title="服务与数据库">
      <n-descriptions :column="1" size="small" label-placement="left" class="desc-block">
        <n-descriptions-item label="数据库连接地址">localhost</n-descriptions-item>
        <n-descriptions-item label="数据库端口">5432</n-descriptions-item>
        <n-descriptions-item label="数据库名称">flathub</n-descriptions-item>
        <n-descriptions-item label="Flathub 官方 API 地址">
          https://flathub.org/api/v2
        </n-descriptions-item>
        <n-descriptions-item label="服务端口">3000</n-descriptions-item>
      </n-descriptions>
    </n-card>

    <n-card title="数据同步" class="mt-card">
      <n-descriptions :column="1" size="small" label-placement="left">
        <n-descriptions-item label="同步方式">
          由 CNB 流水线执行（服务端不再有定时同步任务）
        </n-descriptions-item>
        <n-descriptions-item label="定时周期">
          见仓库 <n-code inline code=".cnb.yml" /> 的 <n-code inline code='"crontab: ..."' />（默认每 6 小时增量）
        </n-descriptions-item>
        <n-descriptions-item label="手动触发">
          CNB「代码 → 分支详情页」的数据同步按钮，或在后端管理页查看同步日志
        </n-descriptions-item>
      </n-descriptions>
    </n-card>

    <n-card title="系统信息" class="mt-card">
      <n-descriptions :column="1" size="small" label-placement="left">
        <n-descriptions-item label="系统版本">v1.0.0</n-descriptions-item>
        <n-descriptions-item label="运行环境">Node.js + Express + PostgreSQL</n-descriptions-item>
        <n-descriptions-item label="数据模式">双表分离（apps_original + apps_localized）</n-descriptions-item>
        <n-descriptions-item label="同步策略">CNB 流水线拉取，仅覆盖原始表，不碰本地化表</n-descriptions-item>
      </n-descriptions>
    </n-card>
  </div>
</template>

<script setup>
import { NCard, NDescriptions, NDescriptionsItem, NCode } from 'naive-ui';
</script>

<style scoped>
.desc-block {
  max-width: 600px;
}
.mt-card {
  margin-top: 16px;
}
</style>
