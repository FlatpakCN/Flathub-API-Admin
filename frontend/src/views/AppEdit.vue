<template>
  <div class="app-edit">
    <n-card>
      <template #header>
        <n-flex align="center">
          <n-button quaternary @click="goBack">
            <template #icon>
              <n-icon><arrow-left-outlined /></n-icon>
            </template>
          </n-button>
          <span>编辑 - {{ appId }}</span>
        </n-flex>
      </template>

      <n-spin :show="loading">
        <n-grid cols="1 l:3" responsive="screen" :x-gap="24">
          <!-- 左边：编辑区 -->
          <n-gi span="1 l:2">
            <n-form :model="form" label-placement="top">
              <!-- LOGO 显示区 -->
              <div class="logo-box">
                <div style="text-align: center">
                  <n-upload
                    list-type="picture-card"
                    :show-file-list="false"
                    :custom-request="uploadLogo"
                    :before-upload="beforeLogoUpload"
                    accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
                    class="logo-uploader"
                  >
                    <div v-if="customLogoUrl" class="logo-preview">
                      <img
                        :src="customLogoUrl"
                        alt="自定义logo"
                        style="width: 56px; height: 56px; object-fit: contain; border-radius: 4px; background: var(--card-bg)"
                      />
                    </div>
                    <div v-else class="logo-placeholder">
                      <n-icon v-if="logoUploading" :size="22" :depth="3" class="spin">
                        <loading-outlined />
                      </n-icon>
                      <n-icon v-else :size="22" :depth="3"><plus-outlined /></n-icon>
                      <div class="logo-hint">{{ logoUploading ? '上传中' : '上传LOGO' }}</div>
                    </div>
                  </n-upload>
                  <div class="logo-label">自定义</div>
                </div>
              </div>

              <n-form-item label="中文名称">
                <n-input v-model:value="form.name_zh" placeholder="输入应用的中文名称" />
              </n-form-item>
              <n-form-item label="中文摘要">
                <n-input
                  v-model:value="form.summary_zh"
                  type="textarea"
                  :rows="3"
                  placeholder="输入应用的中文简介"
                />
              </n-form-item>
              <n-form-item label="中文描述">
                <n-input
                  v-model:value="form.description_zh"
                  type="textarea"
                  :rows="5"
                  placeholder="输入应用的详细中文描述（支持 HTML）"
                />
              </n-form-item>
              <n-form-item label="中文分类">
                <n-dynamic-tags v-model:value="form.categories_zh" />
              </n-form-item>
              <n-form-item label="自定义标签">
                <n-dynamic-tags v-model:value="form.custom_tags" />
              </n-form-item>

              <!-- 截图管理：官方截图 -->
              <n-form-item label="官方截图（勾选 = 隐藏）">
                <div style="width: 100%">
                  <div v-if="officialScreenshots.length === 0" class="muted">
                    该应用暂无官方截图
                  </div>
                  <div class="shot-list">
                    <div
                      v-for="(ss, idx) in officialScreenshots"
                      :key="'off-' + idx"
                      class="shot-thumb"
                    >
                      <img
                        :src="getOfficialScreenshotUrl(ss, idx)"
                        alt=""
                        style="width: 100%; height: 100%; object-fit: cover; cursor: pointer; display: block"
                        @error="(e) => (e.target.style.display = 'none')"
                        @click="previewImage(getOfficialScreenshotUrl(ss, idx))"
                      />
                      <n-checkbox
                        v-model:checked="form.screenshots_zh.official[idx].hidden"
                        class="shot-checkbox"
                      />
                    </div>
                  </div>
                </div>
              </n-form-item>

              <!-- 自定义截图 -->
              <n-form-item label="自定义截图">
                <div style="width: 100%">
                  <div v-if="customScreenshots.length === 0" class="muted">暂无自定义截图</div>
                  <div class="shot-list" style="margin-bottom: 8px">
                    <div
                      v-for="(cs, idx) in customScreenshots"
                      :key="'cust-' + idx"
                      class="shot-thumb"
                    >
                      <img
                        :src="cs.url"
                        alt=""
                        style="width: 100%; height: 100%; object-fit: cover; cursor: pointer; display: block"
                        @error="(e) => (e.target.style.display = 'none')"
                        @click="previewImage(cs.url)"
                      />
                      <n-button
                        quaternary
                        type="error"
                        size="tiny"
                        class="shot-delete"
                        @click="deleteCustomScreenshot(cs)"
                      >
                        ✕
                      </n-button>
                    </div>
                  </div>
                  <n-upload
                    :show-file-list="false"
                    :custom-request="uploadCustomScreenshot"
                    accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
                  >
                    <n-button dashed size="small">
                      <template #icon>
                        <n-icon><upload-outlined /></n-icon>
                      </template>
                      添加上传截图
                    </n-button>
                  </n-upload>
                </div>
              </n-form-item>

              <n-grid cols="1 s:3" responsive="screen" :x-gap="12">
                <n-gi>
                  <n-form-item label="是否推荐">
                    <n-switch v-model:value="form.is_recommended">
                      <template #checked>推荐</template>
                      <template #unchecked>不推荐</template>
                    </n-switch>
                  </n-form-item>
                </n-gi>
                <n-gi>
                  <n-form-item label="是否隐藏">
                    <n-switch v-model:value="form.is_hidden">
                      <template #checked>已隐藏</template>
                      <template #unchecked>可见</template>
                    </n-switch>
                  </n-form-item>
                </n-gi>
                <n-gi>
                  <n-form-item label="最后编辑">
                    <span>{{ form.updated_at ? new Date(form.updated_at).toLocaleString() : '-' }}</span>
                  </n-form-item>
                </n-gi>
              </n-grid>
              <n-form-item label="管理员备注">
                <n-input
                  v-model:value="form.admin_note"
                  type="textarea"
                  :rows="3"
                  placeholder="内部备注，仅管理员可见"
                />
              </n-form-item>
              <n-form-item>
                <n-flex>
                  <n-button type="primary" :loading="saving" @click="handleSave">保存</n-button>
                  <n-popconfirm
                    @positive-click="handleReset"
                  >
                    <template #trigger>
                      <n-button type="error" secondary>一键重置</n-button>
                    </template>
                    确定要重置为原始英文数据吗？这将清空所有本地化内容。
                  </n-popconfirm>
                  <n-button dashed :loading="aiTranslating" @click="handleAiTranslate">
                    🤖 AI 生成
                  </n-button>
                  <n-button @click="showApiPreview">API 输出预览</n-button>
                  <n-button @click="goBack">返回</n-button>
                </n-flex>
              </n-form-item>
            </n-form>
          </n-gi>

          <!-- 右边：原始数据预览 -->
          <n-gi span="1 l:1">
            <n-card title="官方原始英文数据（只读）" class="preview-card">
              <!-- 官方 LOGO -->
              <div style="margin-bottom: 16px">
                <img
                  v-if="syncedLogoUrl"
                  :src="syncedLogoUrl"
                  alt="官方logo"
                  style="width: 64px; height: 64px; object-fit: contain; border-radius: 8px"
                  @error="(e) => (e.target.style.display = 'none')"
                />
                <div v-else class="logo-fallback"></div>
              </div>
              <n-descriptions :column="1" size="small" label-placement="left">
                <n-descriptions-item label="App ID">
                  <span class="app-id-text">{{ original.app_id }}</span>
                </n-descriptions-item>
                <n-descriptions-item label="英文名">{{ original.name_en }}</n-descriptions-item>
                <n-descriptions-item label="开发方">{{ original.developer_name }}</n-descriptions-item>
                <n-descriptions-item label="许可证">{{ original.project_license }}</n-descriptions-item>
                <n-descriptions-item label="类型">{{ original.type }}</n-descriptions-item>
                <n-descriptions-item label="英文摘要">
                  <div class="preview-text">{{ original.summary_en }}</div>
                </n-descriptions-item>
                <n-descriptions-item label="英文描述">
                  <div class="preview-text" v-html="original.description_en"></div>
                </n-descriptions-item>
                <n-descriptions-item label="分类">
                  <n-tag v-for="cat in original.categories" :key="cat" size="small" :bordered="false">
                    {{ cat }}
                  </n-tag>
                  <span v-if="!original.categories?.length">-</span>
                </n-descriptions-item>
                <n-descriptions-item label="关键词">
                  <n-tag v-for="kw in original.keywords" :key="kw" size="small" :bordered="false">
                    {{ kw }}
                  </n-tag>
                  <span v-if="!original.keywords?.length">-</span>
                </n-descriptions-item>
                <n-descriptions-item label="自由许可">
                  <n-tag :type="original.is_free_license ? 'success' : 'error'" size="small" :bordered="false">
                    {{ original.is_free_license ? '是' : '否' }}
                  </n-tag>
                </n-descriptions-item>
                <n-descriptions-item label="移动端适配">
                  <n-tag :type="original.is_mobile_friendly ? 'info' : 'default'" size="small" :bordered="false">
                    {{ original.is_mobile_friendly ? '是' : '否' }}
                  </n-tag>
                </n-descriptions-item>
                <n-descriptions-item label="已停止维护">
                  <n-tag :type="original.is_eol ? 'error' : 'default'" size="small" :bordered="false">
                    {{ original.is_eol ? '是' : '否' }}
                  </n-tag>
                </n-descriptions-item>
                <n-descriptions-item label="链接">
                  <div
                    v-if="original.urls && Object.values(original.urls).some((v) => v)"
                    style="display: flex; flex-wrap: wrap; gap: 4px"
                  >
                    <a
                      v-for="(url, key) in original.urls"
                      v-show="url"
                      :key="key"
                      :href="url"
                      target="_blank"
                    >
                      <n-tag type="info" size="small" :bordered="false">{{ urlLabel(key) }}</n-tag>
                    </a>
                  </div>
                  <span v-else>-</span>
                </n-descriptions-item>
              </n-descriptions>
              <!-- 官方截图预览 -->
              <div v-if="original.screenshots.length > 0" style="margin-top: 16px">
                <div class="shot-preview-title">官方截图预览</div>
                <div style="display: flex; flex-wrap: wrap; gap: 6px">
                  <img
                    v-for="(ss, i) in original.screenshots"
                    :key="i"
                    :src="getOfficialScreenshotUrl(ss, i)"
                    alt="screenshot"
                    class="shot-mini"
                    @error="(e) => (e.target.style.display = 'none')"
                    @click="previewImage(getOfficialScreenshotUrl(ss, i))"
                  />
                </div>
              </div>
            </n-card>
          </n-gi>
        </n-grid>

        <!-- 截图大图预览 Modal -->
        <n-modal
          v-model:show="previewVisible"
          preset="card"
          style="width: 800px; max-width: 92vw"
          :bordered="false"
        >
          <img
            :src="previewScreenshot"
            style="width: 100%; border-radius: 4px"
            alt="screenshot preview"
          />
        </n-modal>

        <!-- API 输出预览 Modal -->
        <n-modal
          v-model:show="apiPreviewVisible"
          preset="card"
          title="API 输出预览（本地化后）"
          style="width: 800px; max-width: 92vw"
          :bordered="false"
        >
          <n-spin :show="apiPreviewLoading">
            <div style="position: relative">
              <n-button
                size="small"
                quaternary
                type="primary"
                style="position: absolute; top: -4px; right: 0; z-index: 1"
                @click="copyApiPreview"
              >
                复制
              </n-button>
              <pre class="api-preview-code">{{ apiPreviewData }}</pre>
            </div>
          </n-spin>
        </n-modal>
      </n-spin>
    </n-card>
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import admin from '../api/admin';
import {
  NCard,
  NGrid,
  NGi,
  NForm,
  NFormItem,
  NInput,
  NDynamicTags,
  NUpload,
  NButton,
  NIcon,
  NSwitch,
  NCheckbox,
  NPopconfirm,
  NDescriptions,
  NDescriptionsItem,
  NTag,
  NModal,
  NSpin,
  NFlex,
  useMessage,
} from 'naive-ui';
import {
  ArrowLeftOutlined,
  LoadingOutlined,
  PlusOutlined,
  UploadOutlined,
} from '@ant-design/icons-vue';

const message = useMessage();

const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:3000';

const route = useRoute();
const router = useRouter();
const appId = route.params.appId;

const loading = ref(false);
const saving = ref(false);
const aiTranslating = ref(false);
const logoUploading = ref(false);

// 截图大图预览
const previewVisible = ref(false);
const previewScreenshot = ref('');

// API 输出预览
const apiPreviewVisible = ref(false);
const apiPreviewLoading = ref(false);
const apiPreviewData = ref('');

const form = reactive({
  name_zh: '',
  summary_zh: '',
  description_zh: '',
  categories_zh: [],
  custom_tags: [],
  screenshots_zh: { official: [], custom: [] },
  is_recommended: false,
  is_hidden: false,
  admin_note: '',
  updated_at: null,
});

const original = reactive({
  app_id: '',
  name_en: '',
  summary_en: '',
  description_en: '',
  developer_name: '',
  project_license: '',
  type: '',
  categories: [],
  keywords: [],
  urls: {},
  is_free_license: false,
  is_mobile_friendly: false,
  is_eol: false,
  icon: null,          // Flathub 远程图标 URL
  icons: [],
  syncedLogo: null,    // 本地同步的官方 LOGO 路径
  customLogo: null,    // 自定义上传 LOGO 路径
  screenshots: [],
  localScreenshots: [],
});

// 官方同步 LOGO 的显示 URL
const syncedLogoUrl = computed(() => {
  if (original.syncedLogo) return API_BASE + original.syncedLogo;
  return original.icon || '';
});

// 自定义上传 LOGO 的显示 URL
const customLogoUrl = computed(() => {
  return original.customLogo ? API_BASE + original.customLogo : '';
});

// 官方截图列表（合并 localScreenshots 与 Flathub screenshots 数据）
const officialScreenshots = computed(() => {
  const list = Array.isArray(original.screenshots) ? original.screenshots : [];
  // 确保 screenshots_zh.official 与 official 截图数量一致
  const off = Array.isArray(form.screenshots_zh.official) ? form.screenshots_zh.official : [];
  while (form.screenshots_zh.official.length < list.length) {
    form.screenshots_zh.official.push({ hidden: false, caption: '' });
  }
  return list;
});

// 自定义截图列表
const customScreenshots = computed(() => {
  return Array.isArray(form.screenshots_zh.custom) ? form.screenshots_zh.custom : [];
});

function previewImage(url) {
  if (!url) return;
  previewScreenshot.value = url;
  previewVisible.value = true;
}

const urlLabelMap = {
  homepage: '主页',
  bugtracker: 'Bug 追踪',
  translate: '翻译',
  donation: '捐赠',
  help: '帮助',
  faq: 'FAQ',
  contact: '联系',
  contribute: '贡献',
  vcs_browser: '源码',
};

function urlLabel(key) {
  return urlLabelMap[key] || key;
}

/**
 * 获取官方截图显示 URL：
 * 1. 优先使用本地截图（新格式：{ sizes: [{ src, ... }], ... } 或旧格式：URL 字符串）
 * 2. 回退使用原始 Flathub 截图 URL
 */
function getOfficialScreenshotUrl(ss, idx) {
  const localSs = original.localScreenshots?.[idx];
  if (localSs) {
    if (typeof localSs === 'string') {
      // 旧格式：直接是 URL 字符串
      return API_BASE + localSs;
    }
    // 新格式：从 sizes 中取第一张
    const src = localSs.sizes?.[0]?.src;
    if (src) {
      if (src.startsWith('http://') || src.startsWith('https://')) return src;
      return API_BASE + src;
    }
  }
  return '';
}

function goBack() {
  router.push({ name: 'AppList' });
}

async function loadApp() {
  loading.value = true;
  try {
    const res = await admin.getApp(appId);
    const data = res.data;

    // 原始数据
    original.app_id = data.app_id;
    original.name_en = data.name_en;
    original.summary_en = data.summary_en;
    original.description_en = data.description_en;
    original.developer_name = data.developer_name;
    original.project_license = data.project_license;
    original.type = data.type;
    original.categories = Array.isArray(data.categories) ? data.categories : [];
    original.keywords = Array.isArray(data.keywords) ? data.keywords : [];
    original.urls = (data.urls && typeof data.urls === 'object') ? data.urls : {};
    original.is_free_license = !!data.is_free_license;
    original.is_mobile_friendly = !!data.is_mobile_friendly;
    original.is_eol = !!data.is_eol;
    original.screenshots = Array.isArray(data.screenshots) ? data.screenshots : [];
    original.icon = data.icon || data._icon || null;
    original.icons = Array.isArray(data.icons) ? data.icons : [];
    original.syncedLogo = data.syncedLogo || null;
    original.customLogo = data.customLogo || null;
    original.localScreenshots = Array.isArray(data.localScreenshots) ? data.localScreenshots : [];

    // 本地化数据
    form.name_zh = data.name_zh || '';
    form.summary_zh = data.summary_zh || '';
    form.description_zh = data.description_zh || '';
    form.categories_zh = Array.isArray(data.categories_zh) ? data.categories_zh : [];
    form.custom_tags = Array.isArray(data.custom_tags) ? data.custom_tags : [];
    form.is_recommended = !!data.is_recommended;
    form.is_hidden = !!data.is_hidden;
    form.admin_note = data.admin_note || '';
    form.updated_at = data.localized_updated_at;

    // 截图管理数据
    const rawZh = data.screenshots_zh;
    if (rawZh && typeof rawZh === 'object') {
      form.screenshots_zh.official = Array.isArray(rawZh.official)
        ? rawZh.official.map((o) => ({ hidden: !!o.hidden }))
        : [];
      form.screenshots_zh.custom = Array.isArray(rawZh.custom)
        ? rawZh.custom.map((c) => ({ url: c.url }))
        : [];
    }
  } catch (err) {
    message.error('加载应用数据失败: ' + err.message);
  } finally {
    loading.value = false;
  }
}

async function handleSave() {
  saving.value = true;
  try {
    await admin.localizeApp(appId, {
      name_zh: form.name_zh || null,
      summary_zh: form.summary_zh || null,
      description_zh: form.description_zh || null,
      categories_zh: form.categories_zh.length > 0 ? form.categories_zh : null,
      custom_tags: form.custom_tags.length > 0 ? form.custom_tags : null,
      is_recommended: form.is_recommended,
      is_hidden: form.is_hidden,
      admin_note: form.admin_note || null,
      screenshots_zh: form.screenshots_zh,
    });
    message.success('本地化数据保存成功');
    form.updated_at = new Date().toISOString();
  } catch (err) {
    message.error('保存失败: ' + err.message);
  } finally {
    saving.value = false;
  }
}

async function handleReset() {
  try {
    await admin.resetApp(appId);
    message.success('已重置为官方原始数据');
    await loadApp();
  } catch (err) {
    message.error('重置失败: ' + err.message);
  }
}

/** AI 智能生成中文本地化数据 */
async function handleAiTranslate() {
  aiTranslating.value = true;
  try {
    const res = await admin.aiTranslate(appId);
    if (res?.data) {
      if (res.data.name_zh) form.name_zh = res.data.name_zh;
      if (res.data.summary_zh) form.summary_zh = res.data.summary_zh;
      if (res.data.description_zh) form.description_zh = res.data.description_zh;
      message.success('AI 生成成功，请检查并保存');
    } else {
      message.error('AI 返回数据为空');
    }
  } catch (err) {
    message.error('AI 生成失败: ' + err.message);
  } finally {
    aiTranslating.value = false;
  }
}

// ====== 截图/LOGO 上传相关 ======

/** 上传前校验 */
function beforeLogoUpload({ file }) {
  const raw = file.file;
  const isImage = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml'].includes(
    raw?.type
  );
  if (!isImage) {
    message.error('仅支持 PNG、JPG、WebP、GIF、SVG 格式');
    return false;
  }
  const isLt5M = raw.size / 1024 / 1024 < 5;
  if (!isLt5M) {
    message.error('图片大小不能超过 5MB');
    return false;
  }
  return true;
}

/** 上传自定义 LOGO */
async function uploadLogo({ file, onFinish, onError }) {
  logoUploading.value = true;
  const formData = new FormData();
  formData.append('logo', file.file);
  try {
    const res = await admin.uploadLogo(appId, formData);
    original.customLogo = res.data.url;
    message.success('LOGO 上传成功');
    onFinish();
  } catch (err) {
    message.error('LOGO 上传失败: ' + err.message);
    onError();
  } finally {
    logoUploading.value = false;
  }
}

/** 上传自定义截图 */
async function uploadCustomScreenshot({ file, onFinish, onError }) {
  const formData = new FormData();
  formData.append('screenshot', file.file);
  try {
    const res = await admin.uploadScreenshot(appId, formData);
    form.screenshots_zh.custom.push({ url: res.data.url });
    // 立即保存一次，确保后端持久化
    await handleSave();
    message.success('自定义截图已上传');
    onFinish();
  } catch (err) {
    message.error('截图上传失败: ' + err.message);
    onError();
  }
}

/** 删除自定义截图 */
async function deleteCustomScreenshot(cs) {
  try {
    await admin.deleteCustomScreenshot(appId, { url: cs.url });
    form.screenshots_zh.custom = form.screenshots_zh.custom.filter((c) => c.url !== cs.url);
    // 立即保存
    await handleSave();
    message.success('自定义截图已删除');
  } catch (err) {
    message.error('删除失败: ' + err.message);
  }
}

async function showApiPreview() {
  apiPreviewVisible.value = true;
  apiPreviewLoading.value = true;
  try {
    const res = await fetch(`${API_BASE}/api/v2/appstream/${encodeURIComponent(appId)}`);
    const json = await res.json();
    apiPreviewData.value = JSON.stringify(json, null, 2);
  } catch (err) {
    apiPreviewData.value = '获取失败: ' + err.message;
  } finally {
    apiPreviewLoading.value = false;
  }
}

function copyApiPreview() {
  navigator.clipboard.writeText(apiPreviewData.value).then(() => {
    message.success('已复制到剪贴板');
  }).catch(() => {
    message.error('复制失败');
  });
}

onMounted(() => {
  loadApp();
});
</script>

<style scoped>
.logo-box {
  display: flex;
  gap: 24px;
  align-items: flex-start;
  margin-bottom: 16px;
  padding: 12px;
  background: var(--page-bg);
  border-radius: 8px;
  border: 1px solid var(--card-border);
}
.logo-preview {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
}
.logo-placeholder {
  display: flex;
  flex-direction: column;
  align-items: center;
  line-height: 1.4;
}
.logo-hint {
  margin-top: 6px;
  font-size: 11px;
  color: var(--text-3);
}
.logo-label {
  font-size: 11px;
  color: var(--primary, #1677ff);
  margin-top: 2px;
}
.logo-fallback {
  width: 64px;
  height: 64px;
  border-radius: 8px;
  background: var(--card-border);
}
.spin {
  animation: logo-spin 1s linear infinite;
}
@keyframes logo-spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}
.muted {
  color: var(--text-3);
  font-size: 13px;
}
.shot-list {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.shot-thumb {
  position: relative;
  width: 120px;
  height: 68px;
  border: 1px solid var(--card-border);
  border-radius: 4px;
  overflow: hidden;
  background: var(--page-bg);
}
.shot-checkbox {
  position: absolute;
  top: 2px;
  right: 2px;
  background: rgba(255, 255, 255, 0.85);
  border-radius: 2px;
  padding: 0 2px;
}
.shot-delete {
  position: absolute;
  top: 2px;
  right: 2px;
  background: rgba(255, 255, 255, 0.85);
  border-radius: 2px;
  min-width: 18px;
  width: 18px;
  height: 18px;
  padding: 0;
  font-size: 12px;
}
.shot-preview-title {
  font-weight: 500;
  font-size: 13px;
  margin-bottom: 8px;
}
.shot-mini {
  width: 80px;
  height: 45px;
  object-fit: cover;
  border-radius: 4px;
  border: 1px solid var(--card-border);
  cursor: pointer;
}
.preview-card {
  background: var(--page-bg);
  position: sticky;
  top: 24px;
}
.app-id-text {
  font-size: 12px;
  word-break: break-all;
}
.preview-text {
  max-height: 150px;
  overflow-y: auto;
  font-size: 13px;
  color: var(--text-2);
  background: var(--card-bg);
  padding: 8px;
  border-radius: 4px;
  border: 1px solid var(--card-border);
}
.api-preview-code {
  max-height: 600px;
  overflow-y: auto;
  font-size: 12px;
  line-height: 1.5;
  background: #1e1e1e;
  color: #d4d4d4;
  padding: 16px;
  border-radius: 6px;
  white-space: pre-wrap;
  word-break: break-all;
  margin: 0;
}
</style>
