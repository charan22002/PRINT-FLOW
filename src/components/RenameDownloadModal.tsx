import { useEffect, useRef, useState } from 'react';
import { Download, FileText, X } from 'lucide-react';
import { DEFAULT_PDF_FILENAME, normalizeDownloadFilename } from '../lib/pdfGenerator';

interface RenameDownloadModalProps {
  format: 'pdf' | 'docx' | null;
  defaultPdfName?: string;
  isBusy: boolean;
  onClose: () => void;
  onConfirm: (finalFilename: string) => void;
}

export function RenameDownloadModal({
  format,
  defaultPdfName = '',
  isBusy,
  onClose,
  onConfirm,
}: RenameDownloadModalProps) {
  const [nameInput, setNameInput] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!format) return;
    setNameInput(format === 'pdf' ? defaultPdfName : '');
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 30);
    return () => window.clearTimeout(timer);
  }, [format, defaultPdfName]);

  useEffect(() => {
    if (!format) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isBusy) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [format, isBusy, onClose]);

  if (!format) return null;

  const finalFilename = normalizeDownloadFilename(nameInput, format);
  const isValidName = finalFilename.length > 0;
  const label = format === 'pdf' ? 'PDF' : 'Word';
  const placeholder =
    format === 'pdf' ? DEFAULT_PDF_FILENAME.replace(/\.pdf$/i, '') : 'My Stories';

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isBusy || !isValidName) return;
    onConfirm(finalFilename);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Rename ${label} file before download`}
      className="pf-modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-sm"
      onClick={() => {
        if (!isBusy) onClose();
      }}
    >
      <form
        onSubmit={handleSubmit}
        className="panel-surface w-full max-w-md overflow-hidden rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="pf-divider flex items-center justify-between border-b px-5 py-4">
          <div className="flex items-center gap-2.5">
            {format === 'pdf' ? (
              <Download className="pf-accent-text h-4 w-4" aria-hidden="true" />
            ) : (
              <FileText className="pf-accent-text h-4 w-4" aria-hidden="true" />
            )}
            <h2 className="pf-text-primary text-base font-semibold">Rename File</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isBusy}
            aria-label="Close download dialog"
            className="pf-text-secondary flex h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-[var(--pf-chip-hover)] hover:text-[var(--pf-text)] disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 px-5 py-5">
          <div>
            <label
              htmlFor="download-filename-input"
              className="pf-text-secondary mb-1.5 block text-xs font-medium"
            >
              File name
            </label>
            <div className="pf-control flex items-center overflow-hidden rounded-lg border focus-within:border-[#FF6D29] focus-within:ring-1 focus-within:ring-[#FF6D29]">
              <input
                ref={inputRef}
                id="download-filename-input"
                type="text"
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                placeholder={placeholder}
                autoComplete="off"
                className="pf-text-primary min-w-0 flex-1 bg-transparent px-3.5 py-2.5 text-sm placeholder:text-[var(--pf-placeholder)] focus:outline-none"
              />
              <span className="pf-divider pf-text-secondary shrink-0 select-none border-l bg-[var(--pf-chip-bg)] px-3 py-2.5 font-mono text-xs">
                .{format}
              </span>
            </div>
            <p className="pf-text-muted mt-2 text-xs">
              {isValidName ? (
                <>
                  Saves as <span className="pf-text-primary font-mono">{finalFilename}</span>
                </>
              ) : (
                'Enter a file name to download.'
              )}
            </p>
          </div>
        </div>

        <div className="pf-divider flex items-center justify-end gap-2.5 border-t px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            disabled={isBusy}
            className="pf-chip inline-flex min-h-[38px] items-center rounded-lg border px-4 text-xs font-medium disabled:opacity-40"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isBusy || !isValidName}
            className="inline-flex min-h-[38px] items-center gap-2 rounded-lg bg-[#FF6D29] px-4 text-xs font-semibold text-[#161316] transition-colors hover:bg-[#FF8043] disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{isBusy ? 'Preparing...' : `Download ${label}`}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
