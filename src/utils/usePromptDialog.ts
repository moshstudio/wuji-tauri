import type { FieldType } from 'vant';
import { closeDialog, showDialog, showToast } from 'vant';
import { h, ref } from 'vue';
import PromptDialog from '@/components/dialog/PromptDialog.vue';

interface PromptDialogOptions {
  title?: string;
  message?: string;
  placeholder?: string;
  inputType?: FieldType;
  formatter?: (value: string) => string; // 格式化函数，返回处理后的字符串
  defaultValue?: string;
  confirmText?: string;
  cancelText?: string;
}

export function showPromptDialog(
  options: PromptDialogOptions = {},
): Promise<string | null> {
  const input = ref(options.defaultValue || '');
  const formatter = options.formatter || ((value: string) => value.replace(/[^\w\u4E00-\u9FA5\-]/g, ''));
  return new Promise((resolve) => {
    function finish(confirm: boolean) {
      const value = input.value.trim();
      if (confirm && !value) {
        showToast('请输入内容');
        return false;
      }
      resolve(confirm ? value : null);
      return true;
    }

    void showDialog({
      title: options.title || '输入',
      message: () => h(PromptDialog, {
        'modelValue': input.value,
        'onUpdate:modelValue': (value: string) => input.value = value,
        'onEnter': () => {
          if (finish(true))
            closeDialog();
        },
        'onCancel': () => {
          finish(false);
          closeDialog();
        },
        'onDismiss': () => resolve(null),
        'placeholder': options.placeholder || options.message || '请输入内容',
        'inputType': options.inputType || 'text',
        formatter,
      }),
      closeOnClickOverlay: true,
      destroyOnClose: true,
      className: 'media-form-dialog',
      showCancelButton: true,
      confirmButtonText: options.confirmText || '确认',
      cancelButtonText: options.cancelText || '取消',
      closeOnPopstate: true,
      messageAlign: 'left',
      teleport: 'body',
      beforeClose: action => finish(action === 'confirm'),
    }).catch(() => resolve(null));
  });
}
