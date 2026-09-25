<template>
  <div class="config-basic">
    <a-card title="服务与数据库" :bordered="false">
      <a-descriptions :column="1" size="small" style="max-width: 600px">
        <a-descriptions-item label="数据库连接地址">localhost</a-descriptions-item>
        <a-descriptions-item label="数据库端口">5432</a-descriptions-item>
        <a-descriptions-item label="数据库名称">flathub</a-descriptions-item>
        <a-descriptions-item label="Flathub 官方 API 地址">
          https://flathub.org/api/v2
        </a-descriptions-item>
        <a-descriptions-item label="服务端口">3000</a-descriptions-item>
      </a-descriptions>
    </a-card>

    <a-card title="数据同步" :bordered="false" style="margin-top: 16px">
      <a-descriptions :column="1" size="small">
        <a-descriptions-item label="同步方式">
          由 CNB 流水线执行（服务端不再有定时同步任务）
        </a-descriptions-item>
        <a-descriptions-item label="定时周期">
          见仓库 <code>.cnb.yml</code> 的 <code>"crontab: ..."</code>（默认每 6 小时增量）
        </a-descriptions-item>
        <a-descriptions-item label="手动触发">
          CNB「代码 → 分支详情页」的数据同步按钮，或在后端管理页查看同步日志
        </a-descriptions-item>
      </a-descriptions>
    </a-card>

    <a-card title="系统信息" :bordered="false" style="margin-top: 16px">
      <a-descriptions :column="1" size="small">
        <a-descriptions-item label="系统版本">v1.0.0</a-descriptions-item>
        <a-descriptions-item label="运行环境">Node.js + Express + PostgreSQL</a-descriptions-item>
        <a-descriptions-item label="数据模式">双表分离（apps_original + apps_localized）</a-descriptions-item>
        <a-descriptions-item label="同步策略">CNB 流水线拉取，仅覆盖原始表，不碰本地化表</a-descriptions-item>
      </a-descriptions>
    </a-card>
  </div>
</template>

<script setup>
</script>
