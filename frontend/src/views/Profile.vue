<template>
  <div class="profile-page">
    <n-grid x-gap="16" y-gap="16" cols="1 l:2" responsive="screen">
      <!-- 个人信息 -->
      <n-gi>
        <n-card title="个人信息">
          <n-form :model="infoForm" label-placement="top" @submit.prevent="saveProfile">
            <n-form-item label="用户名">
              <n-input :value="infoForm.username" disabled />
            </n-form-item>
            <n-form-item label="昵称">
              <n-input
                v-model:value="infoForm.displayName"
                placeholder="填写昵称"
                :maxlength="50"
                clearable
              />
              <div class="field-tip">显示名称，留空则显示用户名</div>
            </n-form-item>
            <n-form-item label="邮箱">
              <n-input v-model:value="infoForm.email" placeholder="example@mail.com" clearable />
              <div class="field-tip">用于 Jumbotron 账号绑定匹配</div>
            </n-form-item>
            <n-form-item>
              <n-button type="primary" :loading="savingInfo" attr-type="submit">保存修改</n-button>
            </n-form-item>
          </n-form>
        </n-card>
      </n-gi>

      <!-- 修改密码 -->
      <n-gi>
        <n-card title="修改密码">
          <n-form
            ref="pwdFormRef"
            :model="pwdForm"
            :rules="pwdRules"
            label-placement="top"
            @submit.prevent="savePassword"
          >
            <n-form-item label="旧密码" path="oldPassword">
              <n-input
                v-model:value="pwdForm.oldPassword"
                type="password"
                show-password-on="click"
                placeholder="输入当前密码"
              />
            </n-form-item>
            <n-form-item label="新密码" path="newPassword">
              <n-input
                v-model:value="pwdForm.newPassword"
                type="password"
                show-password-on="click"
                placeholder="输入新密码"
              />
              <div class="field-tip">至少 6 位</div>
            </n-form-item>
            <n-form-item label="确认新密码" path="confirmPassword">
              <n-input
                v-model:value="pwdForm.confirmPassword"
                type="password"
                show-password-on="click"
                placeholder="再次输入新密码"
              />
            </n-form-item>
            <n-form-item>
              <n-button type="primary" :loading="savingPwd" attr-type="submit">修改密码</n-button>
            </n-form-item>
          </n-form>
        </n-card>
      </n-gi>
    </n-grid>
  </div>
</template>

<script setup>
import { reactive, ref, onMounted } from 'vue';
import {
  NGrid,
  NGi,
  NCard,
  NForm,
  NFormItem,
  NInput,
  NButton,
  useMessage,
} from 'naive-ui';
import admin from '../api/admin';

const message = useMessage();

const infoForm = reactive({ username: '', displayName: '', email: '' });
const pwdForm = reactive({ oldPassword: '', newPassword: '', confirmPassword: '' });
const pwdFormRef = ref();
const savingInfo = ref(false);
const savingPwd = ref(false);

const pwdRules = {
  oldPassword: [
    { required: true, message: '请输入旧密码', trigger: ['input', 'blur'] },
  ],
  newPassword: [
    { required: true, message: '请输入新密码', trigger: ['input', 'blur'] },
    { min: 6, message: '新密码长度不能少于 6 位', trigger: ['input', 'blur'] },
  ],
  confirmPassword: [
    { required: true, message: '请再次输入新密码', trigger: ['input', 'blur'] },
    {
      trigger: ['input', 'blur'],
      validator: (_rule, value) => {
        if (!value) return true;
        return value === pwdForm.newPassword ? true : new Error('两次输入的密码不一致');
      },
    },
  ],
};

onMounted(async () => {
  try {
    const res = await admin.getMe();
    const me = res.data || {};
    infoForm.username = me.username || '';
    infoForm.displayName = me.display_name || '';
    infoForm.email = me.email || '';
  } catch (err) {
    message.error('加载个人信息失败: ' + err.message);
  }
});

/** 同步 localStorage 中的用户信息（顶栏显示名） */
function syncLocalUser(patch) {
  try {
    const stored = JSON.parse(localStorage.getItem('admin_user') || '{}');
    localStorage.setItem('admin_user', JSON.stringify({ ...stored, ...patch }));
    window.dispatchEvent(new Event('user-updated'));
  } catch { /* ignore */ }
}

async function saveProfile() {
  savingInfo.value = true;
  try {
    const res = await admin.updateProfile({
      displayName: infoForm.displayName,
      email: infoForm.email,
    });
    if (res.data) {
      infoForm.displayName = res.data.display_name || '';
      infoForm.email = res.data.email || '';
      syncLocalUser({ displayName: res.data.display_name || '' });
    }
    message.success('个人资料更新成功');
  } catch (err) {
    message.error(err.message || '保存失败');
  } finally {
    savingInfo.value = false;
  }
}

async function savePassword() {
  try {
    await pwdFormRef.value?.validate();
  } catch {
    return;
  }
  savingPwd.value = true;
  try {
    await admin.changePassword({
      oldPassword: pwdForm.oldPassword,
      newPassword: pwdForm.newPassword,
    });
    message.success('密码修改成功');
    pwdForm.oldPassword = '';
    pwdForm.newPassword = '';
    pwdForm.confirmPassword = '';
    pwdFormRef.value?.restoreValidation();
  } catch (err) {
    message.error(err.message || '密码修改失败');
  } finally {
    savingPwd.value = false;
  }
}
</script>

<style scoped>
.profile-page {
  max-width: 1100px;
}
.field-tip {
  font-size: 12px;
  color: var(--text-3);
  margin-top: 4px;
  width: 100%;
}
</style>
