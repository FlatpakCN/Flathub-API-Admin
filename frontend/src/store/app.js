/**
 * Pinia 状态管理 - 应用数据
 */
import { defineStore } from 'pinia';
import admin from '../api/admin';

export const useAppStore = defineStore('app', {
  state: () => ({
    // 仪表盘
    stats: {
      totalApps: 0,
      localizedApps: 0,
      recommendedApps: 0,
      lastSync: null,
      collections: {},
      todayPick: null,
      weekPicks: [],
    },
    // 应用列表
    apps: [],
    total: 0,
    loading: false,
    // 同步配置
    syncConfig: {
      cron: '0 */6 * * *',
      enabled: true,
      nextRun: null,
    },
  }),

  actions: {
    async fetchStats() {
      try {
        const res = await admin.getDashboardStats();
        this.stats = res.data;
      } catch (err) {
        console.error('获取统计数据失败:', err.message);
      }
    },

    async fetchApps(params) {
      this.loading = true;
      try {
        const res = await admin.listApps(params);
        this.apps = res.data.list;
        this.total = res.data.total;
      } catch (err) {
        console.error('获取应用列表失败:', err.message);
      } finally {
        this.loading = false;
      }
    },

    async fetchSyncConfig() {
      try {
        const res = await admin.getSyncConfig();
        this.syncConfig = res.data;
      } catch (err) {
        console.error('获取同步配置失败:', err.message);
      }
    },
  },
});
