<template>
  <div class="app-edit">
    <a-card :bordered="false">
      <template #title>
        <a-space wrap>
          <a-button @click="goBack" aria-label="返回应用列表" type="text">
            <arrow-left-outlined />
          </a-button>
          <span>{{ canEdit ? '编辑' : '详情' }} · {{ appId }}</span>
          <a-tag v-if="dirty" color="orange">未保存</a-tag>
        </a-space>
      </template>

      <a-skeleton v-if="loading" active />
      <a-alert v-else-if="loadError" type="error" show-icon message="加载应用详情失败" :description="loadError">
        <template #action><a-button size="small" @click="loadApp">重试</a-button></template>
      </a-alert>
      <template v-else>
        <a-row :gutter="24">
          <!-- 左边：编辑区 -->
          <a-col :xs="24" :lg="14">
            <a-form :model="form" layout="vertical" :disabled="!canEdit || busy">
              <!-- LOGO 显示区 -->
              <div class="logo-panel">
                <!-- 自定义 LOGO（picture-card 上传样式） -->
                <div v-if="canEdit || customLogoUrl" style="text-align: center;">
                  <a-upload
                    :disabled="!canEdit || busy"
                    name="logo"
                    list-type="picture-card"
                    :show-upload-list="false"
                    :custom-request="uploadLogo"
                    :before-upload="beforeLogoUpload"
                    accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
                    class="logo-uploader"
                  >
                    <div v-if="customLogoUrl" style="width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; position: relative;">
                      <img
                        :src="customLogoUrl"
                        alt="自定义logo"
                        style="width: 56px; height: 56px; object-fit: contain; border-radius: 4px; background: #fff;"
                      />
                    </div>
                    <div v-else style="display: flex; flex-direction: column; align-items: center; line-height: 1.4;">
                      <loading-outlined v-if="logoUploading" style="font-size: 22px; color: #999;" spin />
                      <plus-outlined v-else style="font-size: 22px; color: #999;" />
                      <div style="margin-top: 6px; font-size: 11px; color: #999;">{{ logoUploading ? '上传中' : '上传LOGO' }}</div>
                    </div>
                  </a-upload>
                  <div style="font-size: 11px; color: #1677ff; margin-top: 2px;">自定义</div>
                </div>
              </div>

              <a-form-item label="中文名称">
                <a-input v-model:value="form.name_zh" placeholder="输入应用的中文名称" />
              </a-form-item>
              <a-form-item label="中文摘要">
                <a-textarea v-model:value="form.summary_zh" :rows="3" placeholder="输入应用的中文简介" />
              </a-form-item>
              <a-form-item label="中文描述">
                <a-textarea v-model:value="form.description_zh" :rows="5" placeholder="输入应用的详细中文描述（支持 HTML）" />
              </a-form-item>
              <a-form-item label="中文分类">
                <a-select
                  v-model:value="form.categories_zh"
                  mode="tags"
                  placeholder="输入中文分类标签，回车确认"
                  style="width: 100%"
                />
              </a-form-item>
              <a-form-item label="自定义标签">
                <a-select
                  v-model:value="form.custom_tags"
                  mode="tags"
                  placeholder="输入自定义标签，回车确认"
                  style="width: 100%"
                />
              </a-form-item>

              <!-- 截图管理：官方截图 -->
              <a-form-item label="官方截图（勾选 = 隐藏）">
                <div v-if="officialScreenshots.length === 0" style="color: #999; font-size: 13px;">该应用暂无官方截图</div>
                <div style="display: flex; flex-wrap: wrap; gap: 8px;">
                  <div v-for="(ss, idx) in officialScreenshots" :key="'off-'+idx"
                    style="position: relative; width: 120px; height: 68px; border: 1px solid #f0f0f0; border-radius: 4px; overflow: hidden; background: #fafafa;">
                    <img
                      :src="getOfficialScreenshotUrl(ss, idx)"
                      alt=""
                      style="width: 100%; height: 100%; object-fit: cover; cursor: pointer; display: block;"
                      @error="(e) => e.target.style.display = 'none'"
                      @click="previewImage(getOfficialScreenshotUrl(ss, idx))"
                    />
                    <a-checkbox
                      v-model:checked="form.screenshots_zh.official[idx].hidden"
                      style="position: absolute; top: 2px; right: 2px; background: rgba(255,255,255,0.85); border-radius: 2px; padding: 0 2px;"
                    />
                  </div>
                </div>
              </a-form-item>

              <!-- 自定义截图 -->
              <a-form-item label="自定义截图">
                <div v-if="customScreenshots.length === 0" style="color: #999; font-size: 13px;">暂无自定义截图</div>
                <div style="display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 8px;">
                  <div v-for="(cs, idx) in customScreenshots" :key="'cust-'+idx"
                    style="position: relative; width: 120px; height: 68px; border: 1px solid #f0f0f0; border-radius: 4px; overflow: hidden; background: #fafafa;">
                    <img
                      :src="cs.url"
                      alt=""
                      style="width: 100%; height: 100%; object-fit: cover; cursor: pointer; display: block;"
                      @error="(e) => e.target.style.display = 'none'"
                      @click="previewImage(cs.url)"
                    />
                    <a-button
                      v-if="canEdit"
                      aria-label="删除自定义截图"
                      type="link" danger size="small"
                      style="position: absolute; top: 2px; right: 2px; background: rgba(255,255,255,0.85); border-radius: 2px; min-width: 18px; width: 18px; height: 18px; line-height: 1; padding: 0; font-size: 12px;"
                      @click="deleteCustomScreenshot(cs)"
                    >✕</a-button>
                  </div>
                </div>
                <a-upload
                  :show-upload-list="false"
                  v-if="canEdit"
                  :disabled="busy"
                  :custom-request="uploadCustomScreenshot"
                  :before-upload="beforeLogoUpload"
                  accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
                >
                  <a-button type="dashed" size="small">
                    <upload-outlined /> 添加上传截图
                  </a-button>
                </a-upload>
              </a-form-item>

              <a-row :gutter="12">
                <a-col :span="8">
                  <a-form-item label="是否推荐">
                    <a-switch v-model:checked="form.is_recommended" checked-children="推荐" un-checked-children="不推荐" />
                  </a-form-item>
                </a-col>
                <a-col :span="8">
                  <a-form-item label="是否隐藏">
                    <a-switch v-model:checked="form.is_hidden" checked-children="已隐藏" un-checked-children="可见" />
                  </a-form-item>
                </a-col>
                <a-col :span="8">
                  <a-form-item label="最后编辑">
                    <span>{{ form.updated_at ? new Date(form.updated_at).toLocaleString() : '-' }}</span>
                  </a-form-item>
                </a-col>
              </a-row>
              <a-form-item label="管理员备注">
                <a-textarea v-model:value="form.admin_note" :rows="3" placeholder="内部备注，仅管理员可见" />
              </a-form-item>
            </a-form>
            <div class="admin-toolbar">
              <template v-if="canEdit">
                <a-button type="primary" :loading="saving" :disabled="!dirty || busy" @click="handleSave">保存</a-button>
                <a-button :loading="aiTranslating" :disabled="busy" @click="handleAiTranslate">AI 生成</a-button>
                <a-popconfirm title="重置会清除本地化内容。确定继续？" @confirm="handleReset">
                  <a-button danger :loading="resetting" :disabled="busy">重置汉化</a-button>
                </a-popconfirm>
              </template>
              <a-button @click="showApiPreview">API 输出预览</a-button>
              <a-button @click="goBack">返回列表</a-button>
            </div>
          </a-col>

          <!-- 右边：原始数据预览 -->
          <a-col :xs="24" :lg="10">
            <a-card title="官方原始英文数据（只读）" :bordered="true" class="preview-card">
              <!-- 官方 LOGO -->
              <div style="text-align: left; margin-bottom: 16px;">
                <img
                  v-if="syncedLogoUrl"
                  :src="syncedLogoUrl"
                  alt="官方logo"
                  style="width: 64px; height: 64px; object-fit: contain; border-radius: 8px;"
                  @error="(e) => e.target.style.display = 'none'"
                />
                <div
                  v-else
                  style="width: 64px; height: 64px; border-radius: 8px; background: #e0e0e0; margin: 0 auto 4px auto;"
                ></div>
              </div>
              <a-descriptions :column="1" size="small">
                <a-descriptions-item label="App ID">
                  <a-typography-text copyable>{{ original.app_id }}</a-typography-text>
                </a-descriptions-item>
                <a-descriptions-item v-if="original.source" label="应用来源">
                  {{ { flathub: 'Flathub', flatpark: 'FlatPark', builder: '历史自建' }[original.source] }}
                </a-descriptions-item>
                <a-descriptions-item v-if="original.source === 'flatpark'" label="安装">
                  <a v-if="original.flatpakref_url" :href="original.flatpakref_url" target="_blank" rel="noopener noreferrer">下载 .flatpakref</a>
                  <span v-else>已下架</span>
                  <span v-if="original.arches?.length">（{{ original.arches.join('、') }}）</span>
                </a-descriptions-item>
                <a-descriptions-item label="英文名">{{ original.name_en }}</a-descriptions-item>
                <a-descriptions-item label="开发方">{{ original.developer_name }}</a-descriptions-item>
                <a-descriptions-item label="许可证">{{ original.project_license }}</a-descriptions-item>
                <a-descriptions-item label="类型">{{ original.type }}</a-descriptions-item>
                <a-descriptions-item label="英文摘要">
                  <div class="preview-text">{{ original.summary_en }}</div>
                </a-descriptions-item>
                <a-descriptions-item label="英文描述">
                  <!-- DOMPurify 净化后渲染：描述来自第三方 Flathub，防存储型 XSS -->
                  <div class="preview-text" v-html="sanitizedDescriptionEn"></div>
                </a-descriptions-item>
                <a-descriptions-item label="分类">
                  <a-tag v-for="cat in original.categories" :key="cat">{{ cat }}</a-tag>
                  <span v-if="!original.categories?.length">-</span>
                </a-descriptions-item>
                <a-descriptions-item label="关键词">
                  <a-tag v-for="kw in original.keywords" :key="kw">{{ kw }}</a-tag>
                  <span v-if="!original.keywords?.length">-</span>
                </a-descriptions-item>
                <a-descriptions-item label="自由许可">
                  <a-tag :color="original.is_free_license ? 'green' : 'red'">
                    {{ original.is_free_license ? '是' : '否' }}
                  </a-tag>
                </a-descriptions-item>
                <a-descriptions-item label="移动端适配">
                  <a-tag :color="original.is_mobile_friendly ? 'blue' : 'default'">
                    {{ original.is_mobile_friendly ? '是' : '否' }}
                  </a-tag>
                </a-descriptions-item>
                <a-descriptions-item label="已停止维护">
                  <a-tag :color="original.is_eol ? 'red' : 'default'">
                    {{ original.is_eol ? '是' : '否' }}
                  </a-tag>
                </a-descriptions-item>
                <a-descriptions-item label="链接">
                  <div v-if="original.urls && Object.values(original.urls).some(v => v)" style="display: flex; flex-wrap: wrap; gap: 4px;">
                    <a v-for="(url, key) in original.urls" :key="key"
                      v-show="url && safeHttpUrl(url)"
                      :href="safeHttpUrl(url)" target="_blank" rel="noopener noreferrer"
                      style="font-size: 12px;"
                    >
                      <a-tag color="blue">{{ urlLabel(key) }}</a-tag>
                    </a>
                  </div>
                  <span v-else>-</span>
                </a-descriptions-item>
              </a-descriptions>
              <!-- 官方截图预览 -->
              <div v-if="original.screenshots.length > 0" style="margin-top: 16px;">
                <div style="font-weight: 500; font-size: 13px; margin-bottom: 8px;">官方截图预览</div>
                <div style="display: flex; flex-wrap: wrap; gap: 6px;">
                  <img
                    v-for="(ss, i) in original.screenshots"
                    :key="i"
                    :src="getOfficialScreenshotUrl(ss, i)"
                    alt="screenshot"
                    style="width: 80px; height: 45px; object-fit: cover; border-radius: 4px; border: 1px solid #e8e8e8; cursor: pointer;"
                    @error="(e) => e.target.style.display = 'none'"
                    @click="previewImage(getOfficialScreenshotUrl(ss, i))"
                  />
                </div>
              </div>
            </a-card>
          </a-col>
        </a-row>

        <!-- 截图大图预览 Modal -->
        <a-modal
          v-model:open="previewVisible"
          :footer="null"
          width="800px"
          centered
          destroyOnClose
        >
          <img :src="previewScreenshot" style="width: 100%; border-radius: 4px;" alt="screenshot preview" />
        </a-modal>

        <!-- API 输出预览 Modal -->
        <a-modal
          v-model:open="apiPreviewVisible"
          title="API 输出预览（本地化后）"
          width="800px"
          centered
          destroyOnClose
          :footer="null"
        >
          <a-spin :spinning="apiPreviewLoading">
            <div style="position: relative;">
              <a-button size="small" type="link" @click="copyApiPreview" style="position: absolute; top: -4px; right: 0; z-index: 1;">复制</a-button>
              <pre class="api-preview-code">{{ apiPreviewData }}</pre>
            </div>
          </a-spin>
        </a-modal>
      </template>
    </a-card>
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted } from 'vue';
import DOMPurify from 'dompurify';
import { onBeforeRouteUpdate, useRoute, useRouter } from 'vue-router';
import { confirmDiscardChanges, useUnsavedChanges } from '../composables/useUnsavedChanges';
import { hasAdminPermission } from '../store/adminSession';
import admin from '../api/admin';
import { message, Upload } from 'ant-design-vue';
import { ArrowLeftOutlined, LoadingOutlined, PlusOutlined, UploadOutlined } from '@ant-design/icons-vue';

const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:3000';

// 第三方元数据里的链接可能是 javascript:/data: 协议，渲染前做 http(s) 白名单
function safeHttpUrl(url) {
  return /^https?:\/\//i.test(String(url || '')) ? url : '';
}

const route = useRoute();
const router = useRouter();
const appId = route.params.appId;

const loading = ref(true);
const loadError = ref('');
const resetting = ref(false);
const screenshotWorking = ref(false);
const saving = ref(false);
const aiTranslating = ref(false);
const logoUploading = ref(false);
const canEdit = computed(() => hasAdminPermission('app:localize'));
const busy = computed(() => saving.value || resetting.value || aiTranslating.value || logoUploading.value || screenshotWorking.value);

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

const savedForm = ref(null);
function draftData() {
  const { updated_at, ...values } = form;
  return values;
}
const dirty = computed(() => savedForm.value !== null && JSON.stringify(draftData()) !== savedForm.value);
useUnsavedChanges(dirty);
onBeforeRouteUpdate((to, from) =>
  to.params.appId === from.params.appId || !dirty.value || confirmDiscardChanges()
);

const original = reactive({
  app_id: '',
  source: '',
  flatpakref_url: null,
  arches: null,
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

// 原始描述为第三方 HTML，渲染前净化（去除 script/事件属性等），防存储型 XSS
const sanitizedDescriptionEn = computed(() =>
  DOMPurify.sanitize(original.description_en || '')
);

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
const officialScreenshots = computed(() => original.screenshots);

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
  router.push({ name: 'AppList', query: route.query });
}

async function loadApp() {
  loading.value = true;
  loadError.value = '';
  try {
    const res = await admin.getApp(appId);
    const data = res.data;

    // 原始数据
    original.app_id = data.app_id;
    original.source = data.source;
    original.flatpakref_url = data.flatpakref_url;
    original.arches = data.arches;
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

    const rawZh = data.screenshots_zh;
    form.screenshots_zh = {
      official: original.screenshots.map((_, index) => ({
        ...rawZh?.official?.[index], hidden: Boolean(rawZh?.official?.[index]?.hidden),
      })),
      custom: Array.isArray(rawZh?.custom) ? rawZh.custom.filter(item => item?.url) : [],
    };
    savedForm.value = JSON.stringify(draftData());
  } catch (err) {
    loadError.value = err.message || '暂时无法获取应用详情';
  } finally {
    loading.value = false;
  }
}

async function handleSave() {
  if (!canEdit.value || busy.value || !dirty.value) return;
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
    savedForm.value = JSON.stringify(draftData());
  } catch (err) {
    message.error('保存失败: ' + err.message);
  } finally {
    saving.value = false;
  }
}

async function handleReset() {
  if (!canEdit.value || busy.value) return;
  resetting.value = true;
  try {
    await admin.resetApp(appId);
    message.success('已重置为官方原始数据');
    await loadApp();
  } catch (err) {
    message.error('重置失败: ' + err.message);
  } finally {
    resetting.value = false;
  }
}

/** AI 智能生成中文本地化数据 */
async function handleAiTranslate() {
  if (!canEdit.value || busy.value) return;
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
function beforeLogoUpload(file) {
  const isImage = file.type === 'image/png' || file.type === 'image/jpeg' || file.type === 'image/webp' || file.type === 'image/gif' || file.type === 'image/svg+xml';
  if (!isImage) {
    message.error('仅支持 PNG、JPG、WebP、GIF、SVG 格式');
    return Upload.LIST_IGNORE;
  }
  const isLt5M = file.size / 1024 / 1024 < 5;
  if (!isLt5M) {
    message.error('图片大小不能超过 5MB');
    return Upload.LIST_IGNORE;
  }
  return true;
}

/** 上传自定义 LOGO */
async function uploadLogo({ file, onError, onSuccess }) {
  if (!canEdit.value || busy.value) return;
  logoUploading.value = true;
  const formData = new FormData();
  formData.append('logo', file);
  try {
    const res = await admin.uploadLogo(appId, formData);
    original.customLogo = res.data.url;
    onSuccess?.(res.data);
    message.success('LOGO 上传成功');
  } catch (err) {
    message.error('LOGO 上传失败: ' + err.message);
    onError(err);
  } finally {
    logoUploading.value = false;
  }
}

function updateCustomScreenshots(items) {
  form.screenshots_zh.custom = items;
  const saved = JSON.parse(savedForm.value);
  saved.screenshots_zh.custom = items;
  savedForm.value = JSON.stringify(saved);
}

async function uploadCustomScreenshot({ file, onError, onSuccess }) {
  if (!canEdit.value || busy.value) return;
  screenshotWorking.value = true;
  const formData = new FormData();
  formData.append('screenshot', file);
  try {
    const { data } = await admin.uploadScreenshot(appId, formData);
    updateCustomScreenshots([...form.screenshots_zh.custom, { url: data.url }]);
    onSuccess?.(data);
    message.success('自定义截图已上传');
  } catch (err) {
    message.error('截图上传失败: ' + err.message);
    onError(err);
  } finally {
    screenshotWorking.value = false;
  }
}

async function deleteCustomScreenshot(cs) {
  if (!canEdit.value || busy.value) return;
  screenshotWorking.value = true;
  try {
    await admin.deleteCustomScreenshot(appId, { url: cs.url });
    updateCustomScreenshots(form.screenshots_zh.custom.filter(c => c.url !== cs.url));
    message.success('自定义截图已删除');
  } catch (err) {
    message.error('删除失败: ' + err.message);
  } finally {
    screenshotWorking.value = false;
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
.app-edit { overflow-wrap: anywhere; }
.app-edit :deep(.ant-card-head-title) { white-space: normal; }
.app-edit :deep(.ant-col) { min-width: 0; }
.logo-panel {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 16px;
  margin-bottom: 16px;
  padding: 12px;
  background: #fafafa;
  border: 1px solid #f0f0f0;
  border-radius: 8px;
}
@media (max-width: 576px) {
  .app-edit :deep(.ant-card-body) { padding: 12px; }
  .app-edit :deep(.ant-card-head) { padding-inline: 12px; }
}

.preview-card {
  background: #fafafa;
  position: sticky;
  top: 24px;
}
.preview-text {
  max-height: 150px;
  overflow-y: auto;
  font-size: 13px;
  color: #555;
  background: #fff;
  padding: 8px;
  border-radius: 4px;
  border: 1px solid #f0f0f0;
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
}
</style>
