import { ref } from 'vue';
import admin from '../api/admin';

function readStoredUser() {
  try {
    return JSON.parse(localStorage.getItem('admin_user') || 'null');
  } catch {
    return null;
  }
}

export const adminUser = ref(readStoredUser());
let checkedToken;
let refresh;

function normalizeUser(user) {
  return {
    ...user,
    displayName: user.display_name ?? user.displayName,
    isSuperAdmin: Boolean(user.is_super_admin ?? user.isSuperAdmin),
  };
}

function storeUser(user) {
  adminUser.value = normalizeUser(user);
  localStorage.setItem('admin_user', JSON.stringify(adminUser.value));
}

export function startAdminSession(token, user) {
  localStorage.setItem('admin_token', token);
  storeUser(user);
  checkedToken = token;
}

export function endAdminSession() {
  localStorage.removeItem('admin_token');
  localStorage.removeItem('admin_user');
  adminUser.value = null;
  checkedToken = undefined;
}

export function updateAdminUser(patch) {
  if (adminUser.value) storeUser({ ...adminUser.value, ...patch });
}

export function hasAdminPermission(permission) {
  return Boolean(adminUser.value?.isSuperAdmin || adminUser.value?.permissions?.includes(permission));
}

export async function refreshAdminSession(token) {
  if (checkedToken === token) return;
  if (refresh?.token === token) return refresh.promise;

  const promise = admin.getMe().then(({ data }) => {
    if (localStorage.getItem('admin_token') !== token) return;
    storeUser(data);
    checkedToken = token;
  }).finally(() => {
    if (refresh?.token === token) refresh = undefined;
  });
  refresh = { token, promise };
  return promise;
}

export function findAdminLanding(router) {
  if (hasAdminPermission('dashboard:view')) return { name: 'Dashboard' };
  const available = router.getRoutes().find(({ meta }) =>
    meta.permission && !meta.hidden && hasAdminPermission(meta.permission)
  );
  return { name: available?.name || 'Profile' };
}
