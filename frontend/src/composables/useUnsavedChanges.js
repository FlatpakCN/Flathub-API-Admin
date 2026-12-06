import { onMounted, onBeforeUnmount } from 'vue';
import { onBeforeRouteLeave } from 'vue-router';
import { Modal } from 'ant-design-vue';

export function confirmDiscardChanges() {
  return new Promise(resolve => {
    Modal.confirm({
      title: '放弃未保存的更改？',
      content: '离开后，尚未保存的更改会丢失。',
      okText: '放弃更改',
      okType: 'danger',
      cancelText: '继续编辑',
      onOk: () => resolve(true),
      onCancel: () => resolve(false),
    });
  });
}

export function useUnsavedChanges(dirty) {
  function beforeUnload(event) {
    if (!dirty.value) return;
    event.preventDefault();
    event.returnValue = '';
  }

  onBeforeRouteLeave(() => !dirty.value || confirmDiscardChanges());
  onMounted(() => window.addEventListener('beforeunload', beforeUnload));
  onBeforeUnmount(() => window.removeEventListener('beforeunload', beforeUnload));
}
