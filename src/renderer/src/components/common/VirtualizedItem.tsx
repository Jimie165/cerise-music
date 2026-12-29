import { memo } from 'react';
import type { ReactNode } from 'react';

function VirtualizedItem<TItem>({
  index,
  item,
  renderItem,
}: {
  index: number;
  item: TItem;
  renderItem: (index: number, item: TItem) => ReactNode;
}) {
  return renderItem(index, item);
}

// 保留泛型签名；滚动和尺寸测量更新虚拟列表时，复用未变化的子树。
export default memo(VirtualizedItem) as typeof VirtualizedItem;
