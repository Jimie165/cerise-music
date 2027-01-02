import { isMac } from '@/utils/platform';

const NON_TEXT_INPUT_TYPES = new Set(['range', 'checkbox', 'radio']);

/** 正在输入文字的控件；滑块和勾选框不算，焦点停在上面时快捷键仍有效。 */
export function isTextInput(target: EventTarget | null): boolean {
  if (target instanceof HTMLInputElement) return !NON_TEXT_INPUT_TYPES.has(target.type);
  return target instanceof HTMLElement && (target.matches('textarea') || target.isContentEditable);
}

/** 对话框或菜单打开时，跳转页面会丢掉其中的内容。 */
export const hasOpenOverlay = () =>
  document.querySelector('[role="dialog"], [role="menu"], [role="listbox"], [data-menu-portal]') !==
  null;

/** 元素是否由键盘选中；鼠标点过的控件在按键或切回窗口后也会匹配 :focus-visible。 */
export function isKeyboardFocused(element: Element) {
  return (
    element.matches(':focus-visible') &&
    !document.documentElement.hasAttribute('data-pointer-focus')
  );
}

/** 快捷键和多选的主修饰键：macOS 上是 Command，其他系统是 Ctrl。 */
export const hasPrimaryModifier = (event: { ctrlKey: boolean; metaKey: boolean }) =>
  isMac ? event.metaKey : event.ctrlKey;

/** 按键组合，主修饰键统一写作 Ctrl，如 `Ctrl+Shift+F`；输入法组字和 AltGr 输入字符时为 null。 */
export function getShortcut(event: KeyboardEvent): string | null {
  if (
    event.isComposing ||
    (isMac ? event.ctrlKey : event.metaKey) ||
    event.getModifierState('AltGraph')
  )
    return null;
  const key = event.key === ' ' ? 'Space' : event.key;
  return [
    hasPrimaryModifier(event) && 'Ctrl',
    event.altKey && 'Alt',
    event.shiftKey && 'Shift',
    key.length === 1 ? key.toUpperCase() : key,
  ]
    .filter(Boolean)
    .join('+');
}
