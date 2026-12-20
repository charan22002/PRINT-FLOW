import { ArrowDown, ArrowUp } from 'lucide-react';

/**
 * Floating circular navigation buttons fixed on the right side for fast smooth scrolling
 * to the top or bottom of long documents without covering editor controls on mobile or desktop.
 */
export function ScrollNavButtons() {
  const scrollToTop = () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const scrollToBottom = () => {
    const target = Math.max(
      document.documentElement.scrollHeight,
      document.body.scrollHeight
    );
    window.scrollTo({ top: target, behavior: 'smooth' });
  };

  return (
    <div
      className="pointer-events-none fixed right-2.5 bottom-3 z-40 mr-[env(safe-area-inset-right)] mb-[env(safe-area-inset-bottom)] flex flex-col gap-1.5 sm:right-5 sm:bottom-6 sm:gap-2"
      aria-label="Page scroll navigation"
    >
      <button
        type="button"
        onClick={scrollToTop}
        aria-label="Scroll to top"
        title="Scroll to top"
        className="pointer-events-auto flex h-8 w-8 touch-manipulation items-center justify-center rounded-full border border-[#FF6D29]/55 bg-[#FF6D29]/90 text-[#161316] shadow-[0_8px_18px_-6px_rgba(255,109,41,0.65)] backdrop-blur-sm transition-all duration-150 hover:scale-105 hover:bg-[#FF8043] active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6D29] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--pf-bg)] sm:h-10 sm:w-10 sm:bg-[#FF6D29]"
      >
        <ArrowUp className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
      </button>

      <button
        type="button"
        onClick={scrollToBottom}
        aria-label="Scroll to bottom"
        title="Scroll to bottom"
        className="pointer-events-auto flex h-8 w-8 touch-manipulation items-center justify-center rounded-full border border-[#FF6D29]/55 bg-[#FF6D29]/90 text-[#161316] shadow-[0_8px_18px_-6px_rgba(255,109,41,0.65)] backdrop-blur-sm transition-all duration-150 hover:scale-105 hover:bg-[#FF8043] active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6D29] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--pf-bg)] sm:h-10 sm:w-10 sm:bg-[#FF6D29]"
      >
        <ArrowDown className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
