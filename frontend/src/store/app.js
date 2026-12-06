import { defineStore } from 'pinia';
import admin from '../api/admin';

export const useAppStore = defineStore('app', {
  state: () => ({
    stats: null,
    statsLoading: false,
    statsError: '',
    apps: [],
    total: 0,
    loading: false,
    appsError: '',
    appsRequest: 0,
  }),

  actions: {
    async fetchStats() {
      if (this.statsLoading) return;
      this.statsLoading = true;
      this.statsError = '';
      try {
        const { data } = await admin.getDashboardStats();
        this.stats = data;
      } catch (error) {
        this.statsError = error.message || '暂时无法获取统计数据';
      } finally {
        this.statsLoading = false;
      }
    },

    async fetchApps(params) {
      const request = ++this.appsRequest;
      this.loading = true;
      this.appsError = '';
      try {
        const { data } = await admin.listApps(params);
        if (request !== this.appsRequest) return;
        this.apps = data.list;
        this.total = data.total;
      } catch (error) {
        if (request === this.appsRequest) this.appsError = error.message || '暂时无法获取应用列表';
      } finally {
        if (request === this.appsRequest) this.loading = false;
      }
    },
  },
});
