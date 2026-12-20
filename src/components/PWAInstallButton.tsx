import { useState } from 'react';
import { PlusSquare, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'header' | 'menu';
  onAction?: () => void;
}

/**
 * In-app install button matching CJ PrintFlow's dark-orange design system.
 * Automatically hides when already running in standalone installed mode.
 */
export function PWAInstallButton({ variant = 'header', onAction }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled || (!isInstallable && !isIOS)) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      onAction?.();
      await install();
      return;
    }
    setShowIOSGuide(true);
  };

  const label = isInstallable ? 'Install App' : 'Install App';

  return (
    <>
      {variant === 'menu' ? (
        <button
          type="button"
          onClick={handleClick}
          className="pf-accent-surface pf-accent-text flex min-h-[42px] w-full touch-manipulation items-center justify-center gap-2 rounded-lg border px-3 text-xs font-semibold transition-colors hover:bg-[#FF6D29]/20"
        >
          <Smartphone className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{label}</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={handleClick}
          title={isInstallable ? 'Install CJ PrintFlow app' : 'Add CJ PrintFlow to Home Screen'}
          aria-label="Install CJ PrintFlow app"
          className="pf-chip inline-flex h-[36px] shrink-0 touch-manipulation items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 text-xs font-medium hover:border-[#FF6D29]/55 sm:h-[38px] sm:px-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6D29] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--pf-bg)]"
        >
          <Smartphone className="pf-accent-text h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="hidden sm:inline">{label}</span>
        </button>
      )}

      {showIOSGuide && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Install CJ PrintFlow on iPhone or iPad"
          className="pf-modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-sm"
          onClick={() => setShowIOSGuide(false)}
        >
          <div
            className="panel-surface w-full max-w-sm overflow-hidden rounded-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="pf-divider flex items-center justify-between border-b px-5 py-4">
              <h2 className="pf-text-primary text-base font-semibold">
                Add CJ PrintFlow to Home Screen
              </h2>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                aria-label="Close install instructions"
                className="pf-text-secondary flex h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-[var(--pf-chip-hover)] hover:text-[var(--pf-text)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="space-y-4 px-5 py-5 text-sm leading-relaxed">
              <p className="pf-text-secondary">
                Install CJ PrintFlow on your iPhone or iPad to open it fullscreen without Safari
                toolbars:
              </p>

              <ol className="space-y-3">
                <li className="flex items-start gap-3">
                  <span className="pf-accent-surface pf-accent-text flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border text-xs font-semibold">
                    1
                  </span>
                  <span className="pf-text-primary pt-0.5">
                    Tap the <strong className="inline-flex items-center gap-1">Share <Share className="inline h-3.5 w-3.5" aria-hidden="true" /></strong> button in Safari.
                  </span>
                </li>
                <li className="flex items-start gap-3">
                  <span className="pf-accent-surface pf-accent-text flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border text-xs font-semibold">
                    2
                  </span>
                  <span className="pf-text-primary pt-0.5">
                    Scroll down and tap <strong className="inline-flex items-center gap-1">Add to Home Screen <PlusSquare className="inline h-3.5 w-3.5" aria-hidden="true" /></strong>.
                  </span>
                </li>
                <li className="flex items-start gap-3">
                  <span className="pf-accent-surface pf-accent-text flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border text-xs font-semibold">
                    3
                  </span>
                  <span className="pf-text-primary pt-0.5">
                    Tap <strong>Add</strong>, then launch CJ PrintFlow from your home screen icon.
                  </span>
                </li>
              </ol>
            </div>

            <div className="pf-divider border-t px-5 py-3.5">
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="inline-flex min-h-[40px] w-full items-center justify-center rounded-lg bg-[#FF6D29] px-4 text-sm font-semibold text-[#161316] transition-colors hover:bg-[#FF8043]"
              >
                Got it
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
