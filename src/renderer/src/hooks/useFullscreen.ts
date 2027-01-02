import { useEffect, useState } from 'react';
import { systemService } from '@/services/systemService';

export function useFullscreen(): boolean {
  const [isFullscreen, setIsFullscreen] = useState(false);
  useEffect(() => {
    void systemService.isFullscreen().then(setIsFullscreen).catch(console.error);
    return systemService.onFullscreenChange(setIsFullscreen);
  }, []);
  return isFullscreen;
}
