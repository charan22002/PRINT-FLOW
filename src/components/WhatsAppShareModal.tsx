import { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, ExternalLink, MessageCircle, X } from 'lucide-react';
import {
  DEFAULT_DOCX_FILENAME,
  DEFAULT_PDF_FILENAME,
  normalizeDownloadFilename,
  triggerBrowserDownload,
} from '../lib/pdfGenerator';

interface WhatsAppShareModalProps {
  isOpen: boolean;
  defaultPdfName?: string;
  onPdfFilenameChange?: (filename: string) => void;
  onClose: () => void;
  onBuildFile: (format: 'pdf' | 'docx', filename: string) => Promise<File>;
}

const WHATSAPP_FALLBACK_MESSAGE = 'Hello! I am sharing a document created using CJ PrintFlow.';

function sanitizePhoneDigits(input: string): string {
  return input.replace(/\D/g, '');
}

export function WhatsAppShareModal({
  isOpen,
  defaultPdfName = '',
  onPdfFilenameChange,
  onClose,
  onBuildFile,
}: WhatsAppShareModalProps) {
  const [phone, setPhone] = useState('+91 ');
  const [format, setFormat] = useState<'pdf' | 'docx'>('pdf');
  const [nameInput, setNameInput] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const [status, setStatus] = useState<{
    kind: 'native-shared' | 'downloaded-fallback' | 'error';
    message: string;
    waUrl?: string;
  } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setStatus(null);
    setNameInput(defaultPdfName);
  }, [isOpen, defaultPdfName]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isBusy) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, isBusy, onClose]);

  if (!isOpen) return null;

  const finalFilename = normalizeDownloadFilename(nameInput, format);
  const isNameValid = finalFilename.length > 0;
  const digits = sanitizePhoneDigits(phone);
  const isPhoneValid = digits.length >= 10 && digits.length <= 15;
  const placeholder =
    format === 'pdf'
      ? DEFAULT_PDF_FILENAME.replace(/\.pdf$/i, '')
      : DEFAULT_DOCX_FILENAME.replace(/\.docx$/i, '');

  const waUrl = `https://wa.me/${digits}?text=${encodeURIComponent(WHATSAPP_FALLBACK_MESSAGE)}`;

  const handleShare = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isBusy) return;

    if (!isNameValid) {
      setStatus({
        kind: 'error',
        message: 'Enter a file name before sharing.',
      });
      return;
    }

    setIsBusy(true);
    setStatus(null);

    try {
      const file = await onBuildFile(format, finalFilename);

      if (format === 'pdf') {
        onPdfFilenameChange?.(finalFilename);
      }

      // Share the actual generated document file directly via Android/iOS native Web Share API
      const canNativeFileShare =
        typeof navigator !== 'undefined' &&
        typeof navigator.share === 'function' &&
        typeof navigator.canShare === 'function' &&
        navigator.canShare({ files: [file] });

      if (canNativeFileShare) {
        try {
          await navigator.share({
            files: [file],
            title: finalFilename,
          });
          setStatus({
            kind: 'native-shared',
            message: `Share sheet opened with ${finalFilename}. Select WhatsApp to send it as a ${format.toUpperCase()} document attachment.`,
          });
          return;
        } catch (shareErr) {
          if (shareErr instanceof Error && shareErr.name === 'AbortError') {
            return;
          }
        }
      }

      // Fallback when browser does not support native file sharing
      triggerBrowserDownload(file, finalFilename);
      setStatus({
        kind: 'downloaded-fallback',
        message: isPhoneValid
          ? `${finalFilename} was downloaded to your device. Attach this file inside WhatsApp to send it as a document.`
          : `${finalFilename} was downloaded to your device. This browser cannot share files directly — open WhatsApp and attach ${finalFilename} as a document.`,
        waUrl: isPhoneValid ? waUrl : undefined,
      });
    } catch (err) {
      setStatus({
        kind: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Unable to prepare file for sharing. Please try again.',
      });
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Share on WhatsApp"
      className="pf-modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-sm"
      onClick={() => {
        if (!isBusy) onClose();
      }}
    >
      <form
        onSubmit={handleShare}
        className="panel-surface w-full max-w-md overflow-hidden rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="pf-divider flex items-center justify-between border-b px-5 py-4">
          <div className="flex items-center gap-2.5">
            <MessageCircle className="pf-accent-text h-4 w-4" aria-hidden="true" />
            <h2 className="pf-text-primary text-base font-semibold">WhatsApp Share</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isBusy}
            aria-label="Close WhatsApp share dialog"
            className="pf-text-secondary flex h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-[var(--pf-chip-hover)] hover:text-[var(--pf-text)] disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 px-5 py-5">
          {/* Format selector */}
          <div>
            <span className="pf-text-secondary mb-1.5 block text-xs font-medium">File format</span>
            <div className="pf-control grid grid-cols-2 gap-1 rounded-lg border p-1">
              <button
                type="button"
                onClick={() => {
                  setFormat('pdf');
                  setStatus(null);
                }}
                className={`min-h-[34px] rounded-md text-xs font-medium transition-colors ${
                  format === 'pdf'
                    ? 'bg-[#FF6D29] text-[#161316]'
                    : 'pf-text-secondary hover:bg-[var(--pf-chip-hover)] hover:text-[var(--pf-text)]'
                }`}
              >
                PDF (.pdf)
              </button>
              <button
                type="button"
                onClick={() => {
                  setFormat('docx');
                  setStatus(null);
                }}
                className={`min-h-[34px] rounded-md text-xs font-medium transition-colors ${
                  format === 'docx'
                    ? 'bg-[#FF6D29] text-[#161316]'
                    : 'pf-text-secondary hover:bg-[var(--pf-chip-hover)] hover:text-[var(--pf-text)]'
                }`}
              >
                Word (.docx)
              </button>
            </div>
          </div>

          {/* Mobile number input with default +91 */}
          <div>
            <label
              htmlFor="whatsapp-phone-input"
              className="pf-text-secondary mb-1.5 block text-xs font-medium"
            >
              WhatsApp number
            </label>
            <input
              id="whatsapp-phone-input"
              type="tel"
              value={phone}
              onChange={(e) => {
                setPhone(e.target.value);
                setStatus(null);
              }}
              placeholder="+91 9876543210"
              className="pf-control pf-text-primary w-full rounded-lg border px-3.5 py-2.5 font-mono text-sm placeholder:text-[var(--pf-placeholder)] focus:border-[#FF6D29] focus:outline-none focus:ring-1 focus:ring-[#FF6D29]"
            />
          </div>

          {/* User filename */}
          <div>
            <label
              htmlFor="whatsapp-filename-input"
              className="pf-text-secondary mb-1.5 block text-xs font-medium"
            >
              File name
            </label>
            <div className="pf-control flex items-center overflow-hidden rounded-lg border focus-within:border-[#FF6D29] focus-within:ring-1 focus-within:ring-[#FF6D29]">
              <input
                id="whatsapp-filename-input"
                type="text"
                value={nameInput}
                onChange={(e) => {
                  setNameInput(e.target.value);
                  setStatus(null);
                }}
                placeholder={placeholder}
                autoComplete="off"
                className="pf-text-primary min-w-0 flex-1 bg-transparent px-3.5 py-2.5 text-sm placeholder:text-[var(--pf-placeholder)] focus:outline-none"
              />
              <span className="pf-divider pf-text-secondary shrink-0 select-none border-l bg-[var(--pf-chip-bg)] px-3 py-2.5 font-mono text-xs">
                .{format}
              </span>
            </div>
            <p className="pf-text-muted mt-2 text-xs">
              {isNameValid ? (
                <>
                  Shares as <span className="pf-text-primary font-mono">{finalFilename}</span>
                </>
              ) : (
                'Enter a file name before sharing.'
              )}
            </p>
          </div>

          {status && (
            <div
              role="status"
              aria-live="polite"
              className={`rounded-lg border px-3.5 py-3 text-xs leading-relaxed ${
                status.kind === 'error'
                  ? 'border-red-500/40 bg-red-500/12 text-red-700 dark:text-red-200'
                  : 'pf-accent-surface pf-text-primary'
              }`}
            >
              <div className="flex items-start gap-2">
                {status.kind === 'error' ? (
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-500" aria-hidden="true" />
                ) : (
                  <CheckCircle2
                    className="pf-accent-text mt-0.5 h-4 w-4 shrink-0"
                    aria-hidden="true"
                  />
                )}
                <span>{status.message}</span>
              </div>

              {status.kind === 'downloaded-fallback' && status.waUrl && (
                <a
                  href={status.waUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-3 inline-flex min-h-[36px] w-full items-center justify-center gap-2 rounded-lg bg-[#FF6D29] px-4 text-xs font-semibold text-[#161316] transition-colors hover:bg-[#FF8043]"
                >
                  <span>Open WhatsApp Chat</span>
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              )}
            </div>
          )}
        </div>

        <div className="pf-divider flex items-center justify-end gap-2.5 border-t px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            disabled={isBusy}
            className="pf-chip inline-flex min-h-[38px] items-center rounded-lg border px-4 text-xs font-medium disabled:opacity-40"
          >
            Close
          </button>
          <button
            type="submit"
            disabled={isBusy || !isNameValid}
            className="inline-flex min-h-[38px] items-center gap-2 rounded-lg bg-[#FF6D29] px-4 text-xs font-semibold text-[#161316] transition-colors hover:bg-[#FF8043] disabled:cursor-not-allowed disabled:opacity-45"
          >
            <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{isBusy ? 'Preparing...' : 'Share on WhatsApp'}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
