import { useTranslation } from 'react-i18next';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import clsx from 'clsx';
import { circleButtonClassName } from '@/components/common/circleButton';
import CustomTooltip from '@/components/common/CustomTooltip';
import RefreshIcon from '@/components/common/RefreshIcon';

export default function RefreshButton({
  label: labelProp,
  refreshing = false,
  circle = false,
  disabled,
  children,
  className,
  ...props
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & {
  label?: string;
  refreshing?: boolean;
  circle?: boolean;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const label = labelProp ?? t('common.refresh');
  const button = (
    <button
      {...props}
      type="button"
      aria-label={label}
      aria-busy={refreshing}
      disabled={disabled || refreshing}
      className={clsx(
        circle
          ? circleButtonClassName
          : 'inline-flex items-center justify-center rounded-full text-on-surface-variant transition-colors enabled:hover:bg-menu-hover enabled:hover:text-on-surface',
        'shrink-0 gap-1.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-default disabled:opacity-40',
        children ? 'px-3 py-1 text-[13px]' : 'size-8',
        className,
      )}
    >
      <RefreshIcon spinning={refreshing} className="text-[18px]" />
      {children}
    </button>
  );
  return children ? (
    button
  ) : (
    <CustomTooltip text={label} placement="bottom">
      {button}
    </CustomTooltip>
  );
}
