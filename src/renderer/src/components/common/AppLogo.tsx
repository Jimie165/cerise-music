import lightLogo from '@/assets/logo.png';
import darkLogo from '@/assets/logo-dark.png';
import { useThemeStore } from '@/store/useThemeStore';

export default function AppLogo({
  className,
  alt = 'Cerise Music',
}: {
  className?: string;
  alt?: string;
}) {
  const isDark = useThemeStore((state) => state.isDark);
  return <img src={isDark ? darkLogo : lightLogo} alt={alt} className={className} />;
}
