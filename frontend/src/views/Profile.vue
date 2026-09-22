<template>
  <div class="profile-page">
    <a-row :gutter="16">
      <!-- 个人信息 -->
      <a-col :xs="24" :lg="12">
        <a-card title="个人信息" :bordered="false">
          <a-form layout="vertical" :model="infoForm" @finish="saveProfile">
            <a-form-item label="用户名">
              <a-input :value="infoForm.username" disabled />
            </a-form-item>
            <a-form-item label="昵称" extra="显示名称，留空则显示用户名">
              <a-input
                v-model:value="infoForm.displayName"
                placeholder="填写昵称"
                :maxlength="50"
                allow-clear
              />
            </a-form-item>
            <a-form-item label="邮箱" extra="用于 Jumbotron 账号绑定匹配">
              <a-input v-model:value="infoForm.email" placeholder="example@mail.com" allow-clear />
            </a-form-item>
            <a-form-item>
              <a-button type="primary" :loading="savingInfo" html-type="submit">保存修改</a-button>
            </a-form-item>
          </a-form>
        </a-card>
      </a-col>

      <!-- 修改密码 -->
      <a-col :xs="24" :lg="12">
        <a-card title="修改密码" :bordered="false">
          <a-form ref="pwdFormRef" layout="vertical" :model="pwdForm" :rules="pwdRules" @finish="savePassword">
            <a-form-item label="旧密码" name="oldPassword">
              <a-input-password v-model:value="pwdForm.oldPassword" placeholder="输入当前密码" />
            </a-form-item>
            <a-form-item label="新密码" name="newPassword" extra="至少 6 位">
              <a-input-password v-model:value="pwdForm.newPassword" placeholder="输入新密码" />
            </a-form-item>
            <a-form-item label="确认新密码" name="confirmPassword">
              <a-input-password v-model:value="pwdForm.confirmPassword" placeholder="再次输入新密码" />
            </a-form-item>
            <a-form-item>
              <a-button type="primary" :loading="savingPwd" html-type="submit">修改密码</a-button>
            </a-form-item>
          </a-form>
        </a-card>
      </a-col>
    </a-row>
  </div>
</template>

<script setup>
import { reactive, ref, onMounted } from 'vue';
import { message } from 'ant-design-vue';
import admin from '../api/admin';

const infoForm = reactive({ username: '', displayName: '', email: '' });
const pwdForm = reactive({ oldPassword: '', newPassword: '', confirmPassword: '' });
const pwdFormRef = ref();
const savingInfo = ref(false);
const savingPwd = ref(false);

const pwdRules = {
  oldPassword: [{ required: true, message: '请输入旧密码' }],
  newPassword: [
    { required: true, message: '请输入新密码' },
    { min: 6, message: '新密码长度不能少于 6 位' },
  ],
  confirmPassword: [
    { required: true, message: '请再次输入新密码' },
    {
      validator: async (_rule, value) => {
        if (value && value !== pwdForm.newPassword) {
          throw new Error('两次输入的密码不一致');
        }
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
    pwdFormRef.value?.clearValidate();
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
</style>
