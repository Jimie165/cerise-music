import { isMac } from '@/utils/platform';

/** Distance from the window edge to the floating sidebar (left, top and bottom). */
export const SIDEBAR_EDGE = 6;
/** Distance from the sidebar to the page content. */
export const SIDEBAR_CONTENT_GAP = 10;
export const SIDEBAR_COLLAPSED_WIDTH = 64;
export const SIDEBAR_EXPANDED_WIDTH = 200;

/** From the left window edge to the first button beside the window buttons of macOS. */
export const WINDOW_BUTTONS_INSET = 96;

/** macOS hides the sidebar instead of folding it. */
export const SIDEBAR_COLLAPSED_OFFSET = isMac
  ? SIDEBAR_CONTENT_GAP
  : SIDEBAR_EDGE + SIDEBAR_COLLAPSED_WIDTH + SIDEBAR_CONTENT_GAP;
export const SIDEBAR_EXPANDED_OFFSET = SIDEBAR_EDGE + SIDEBAR_EXPANDED_WIDTH + SIDEBAR_CONTENT_GAP;

/** 内容区窄于此宽度时，底部播放栏和正在播放界面都切换为窄布局。 */
export const NARROW_CONTENT_WIDTH = 560;
/**
 * 窗口窄于此宽度时侧栏改为浮层。取窄布局阈值加展开侧栏的占位，保证侧栏停靠展开时
 * 内容区不会先窄于阈值、随后又因侧栏收起变宽，造成布局来回切换。
 */
export const COMPACT_SIDEBAR_BREAKPOINT = NARROW_CONTENT_WIDTH + SIDEBAR_EXPANDED_OFFSET;
