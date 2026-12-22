import { useState } from 'react';
import { Download, FileText, Loader2, Menu, Moon, Sun, X } from 'lucide-react';
import { PWAInstallButton } from './PWAInstallButton';

interface HeaderProps {
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onDownloadPdf: () => void;
  onDownloadWord: () => void;
  canDownload: boolean;
  isExportingPdf: boolean;
  isExportingDocx: boolean;
  showSequenceLink?: boolean;
}

export function Header({
  theme,
  onToggleTheme,
  onDownloadPdf,
  onDownloadWord,
  canDownload,
  isExportingPdf,
  isExportingDocx,
  showSequenceLink = true,
}: HeaderProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const isDark = theme === 'dark';

  const closeMenuAndRun = (fn: () => void) => {
    setMobileMenuOpen(false);
    fn();
  };

  return (
    <header className="pf-header sticky top-0 z-30 border-b pt-[env(safe-area-inset-top)] backdrop-blur-md">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 py-2.5 pl-[max(0.875rem,env(safe-area-inset-left))] pr-[max(0.875rem,env(safe-area-inset-right))] sm:gap-6 sm:px-6 sm:py-3.5 lg:px-8">
        {/* Zone 1: Official PrintFlow logo & subtitle */}
        <a
          href="#top"
          onClick={() => setMobileMenuOpen(false)}
          className="group flex min-w-0 shrink-0 items-center gap-2 whitespace-nowrap rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6D29] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--pf-bg)] sm:gap-2.5"
        >
          <span
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[#FF6D29] text-[#161316]"
            aria-hidden="true"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
              <rect x="2" y="2" width="5" height="5" rx="0.75" fill="currentColor" />
              <rect x="9" y="2" width="5" height="5" rx="0.75" fill="currentColor" opacity="0.72" />
              <rect x="2" y="9" width="5" height="5" rx="0.75" fill="currentColor" opacity="0.72" />
              <rect x="9" y="9" width="5" height="5" rx="0.75" fill="currentColor" />
            </svg>
          </span>
          <span className="flex flex-col leading-none">
            <span className="pf-text-primary text-[14px] font-bold tracking-[0.06em] sm:text-[15px]">
              PRINTFLOW
            </span>
            <span className="pf-text-secondary mt-0.5 text-[10px] font-normal tracking-[0.01em] sm:text-[11px]">
              Smart Print Sequence
            </span>
          </span>
        </a>

        {/* Zone 2: Desktop horizontal navigation */}
        <nav
          aria-label="Primary"
          className="pf-text-secondary hidden items-center gap-7 text-sm font-medium md:flex"
        >
          <a
            href="#editor"
            className="shrink-0 whitespace-nowrap transition-colors duration-150 hover:text-[var(--pf-text)]"
          >
            Editor
          </a>
          <a
            href="#preview"
            className="shrink-0 whitespace-nowrap transition-colors duration-150 hover:text-[var(--pf-text)]"
          >
            Preview
          </a>
          {showSequenceLink && (
            <a
              href="#sequence"
              className="shrink-0 whitespace-nowrap transition-colors duration-150 hover:text-[var(--pf-text)]"
            >
              Sequence
            </a>
          )}
        </nav>

        {/* Zone 3: Install App + Theme switch + desktop Download PDF + mobile Menu button */}
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2.5">
          <PWAInstallButton variant="header" />
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
            title={isDark ? 'Switch to Light Theme' : 'Switch to Dark Theme'}
            className="pf-chip inline-flex h-[36px] w-[36px] shrink-0 touch-manipulation items-center justify-center rounded-lg border focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6D29] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--pf-bg)] sm:h-[38px] sm:w-[38px]"
          >
            {isDark ? (
              <Sun className="h-4 w-4 text-[#FF8043]" aria-hidden="true" />
            ) : (
              <Moon className="h-4 w-4 text-[#FF6D29]" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            onClick={onDownloadPdf}
            disabled={!canDownload || isExportingPdf || isExportingDocx}
            className="hidden min-h-[38px] shrink-0 items-center gap-2 whitespace-nowrap rounded-lg bg-[#FF6D29] px-4 py-2 text-sm font-semibold text-[#161316] transition-all duration-150 hover:bg-[#FF8043] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6D29] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--pf-bg)] disabled:cursor-not-allowed disabled:opacity-45 sm:inline-flex"
          >
            {isExportingPdf ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
            ) : (
              <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>{isExportingPdf ? 'Building...' : 'Download PDF'}</span>
          </button>

          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            aria-expanded={mobileMenuOpen}
            aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'}
            className="pf-chip inline-flex h-[36px] w-[36px] shrink-0 touch-manipulation items-center justify-center rounded-lg border md:hidden focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6D29]"
          >
            {mobileMenuOpen ? (
              <X className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Menu className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {/* Compact Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="pf-strip border-t py-3 pl-[max(0.875rem,env(safe-area-inset-left))] pr-[max(0.875rem,env(safe-area-inset-right))] md:hidden">
          <nav aria-label="Mobile navigation" className="flex flex-col gap-1">
            <a
              href="#editor"
              onClick={() => setMobileMenuOpen(false)}
              className="pf-text-primary flex min-h-[42px] items-center rounded-lg px-3 text-sm font-medium transition-colors hover:bg-[var(--pf-chip-hover)]"
            >
              Editor
            </a>
            <a
              href="#preview"
              onClick={() => setMobileMenuOpen(false)}
              className="pf-text-primary flex min-h-[42px] items-center rounded-lg px-3 text-sm font-medium transition-colors hover:bg-[var(--pf-chip-hover)]"
            >
              Preview
            </a>
            {showSequenceLink && (
              <a
                href="#sequence"
                onClick={() => setMobileMenuOpen(false)}
                className="pf-text-primary flex min-h-[42px] items-center rounded-lg px-3 text-sm font-medium transition-colors hover:bg-[var(--pf-chip-hover)]"
              >
                Sequence
              </a>
            )}
          </nav>

          <div className="pf-divider mt-3 grid grid-cols-2 gap-2 border-t pt-3">
            <button
              type="button"
              onClick={() => closeMenuAndRun(onDownloadPdf)}
              disabled={!canDownload || isExportingPdf || isExportingDocx}
              className="inline-flex min-h-[42px] touch-manipulation items-center justify-center gap-1.5 rounded-lg bg-[#FF6D29] px-3 text-xs font-semibold text-[#161316] transition-colors hover:bg-[#FF8043] disabled:cursor-not-allowed disabled:opacity-45"
            >
              {isExportingPdf ? (
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
              ) : (
                <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              )}
              <span>{isExportingPdf ? 'Building...' : 'Download PDF'}</span>
            </button>

            <button
              type="button"
              onClick={() => closeMenuAndRun(onDownloadWord)}
              disabled={!canDownload || isExportingPdf || isExportingDocx}
              className="pf-secondary-btn inline-flex min-h-[42px] touch-manipulation items-center justify-center gap-1.5 rounded-lg border px-3 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-45"
            >
              {isExportingDocx ? (
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
              ) : (
                <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              )}
              <span>{isExportingDocx ? 'Building...' : 'Download Word'}</span>
            </button>
          </div>

          <div className="mt-2">
            <PWAInstallButton variant="menu" onAction={() => setMobileMenuOpen(false)} />
          </div>
        </div>
      )}
    </header>
  );
}
