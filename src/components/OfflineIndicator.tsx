import { useEffect, useState } from 'react';
import { WifiOff } from 'lucide-react';

/**
 * Displays a compact non-intrusive notice only when the device loses network connectivity.
 */
export function OfflineIndicator() {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 left-4 z-40 mb-[env(safe-area-inset-bottom)] ml-[env(safe-area-inset-left)] inline-flex items-center gap-2 rounded-lg border border-[#FF6D29]/50 bg-[#161316]/95 px-3 py-2 text-xs font-medium text-white shadow-lg backdrop-blur-sm"
    >
      <WifiOff className="h-3.5 w-3.5 text-[#FF8043]" aria-hidden="true" />
      <span>Offline mode — app still works locally</span>
    </div>
  );
}
