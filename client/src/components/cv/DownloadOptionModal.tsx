'use client';

import React, { useEffect } from 'react';
import { FileText, Video, X } from 'lucide-react';

interface DownloadOptionModalProps {
  isOpen: boolean;
  format: 'pdf' | 'jpg' | 'doc';
  candidateCount?: number;
  candidateName?: string;
  onSelect: (includeVideo: boolean) => void;
  onClose: () => void;
}

const FORMAT_LABELS: Record<'pdf' | 'jpg' | 'doc', string> = {
  pdf: 'PDF',
  jpg: 'JPG',
  doc: 'DOCX',
};

/**
 * Prompts the user to download either CV files only or both CV and video files.
 */
export default function DownloadOptionModal({
  isOpen,
  format,
  candidateCount = 1,
  candidateName,
  onSelect,
  onClose,
}: DownloadOptionModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const formatLabel = FORMAT_LABELS[format] || format.toUpperCase();
  const isMultiple = candidateCount > 1;
  const heading = isMultiple
    ? `Download ${candidateCount} CVs (${formatLabel})`
    : candidateName
      ? `Download ${candidateName}'s CV (${formatLabel})`
      : `Download CV (${formatLabel})`;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-black/55 backdrop-blur-sm animate-fade-in"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-border overflow-hidden animate-scale-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-border bg-gray-50/70">
          <div className="min-w-0 pr-2">
            <h3 className="text-base font-bold text-text-primary truncate">{heading}</h3>
            <p className="text-xs text-text-secondary mt-0.5">
              Choose whether to include {isMultiple ? 'candidate videos' : 'the candidate video'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close download options"
            className="p-1.5 rounded-lg text-text-tertiary hover:text-text-primary hover:bg-gray-200/70 transition-colors cursor-pointer shrink-0"
          >
            <X size={18} />
          </button>
        </div>

        <div className="p-5 space-y-3">
          <button
            type="button"
            onClick={() => onSelect(false)}
            className="w-full flex items-center gap-3.5 p-4 rounded-xl border border-border hover:border-primary hover:bg-primary/5 transition-all text-left cursor-pointer group"
          >
            <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0 group-hover:bg-primary group-hover:text-white transition-colors">
              <FileText size={20} />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-bold text-text-primary">CV Only</div>
              <div className="text-xs text-text-secondary mt-0.5">
                {isMultiple
                  ? `Download only the ${formatLabel} CVs for the ${candidateCount} selected candidates`
                  : `Download only the ${formatLabel} CV file`}
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onSelect(true)}
            className="w-full flex items-center gap-3.5 p-4 rounded-xl border border-border hover:border-primary hover:bg-primary/5 transition-all text-left cursor-pointer group"
          >
            <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0 group-hover:bg-primary group-hover:text-white transition-colors">
              <Video size={20} />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-bold text-text-primary">CV with Video</div>
              <div className="text-xs text-text-secondary mt-0.5">
                {isMultiple
                  ? `Download both the ${formatLabel} CVs and their videos together`
                  : `Download the ${formatLabel} CV along with the candidate's video`}
              </div>
            </div>
          </button>
        </div>

        <div className="px-5 py-3.5 border-t border-border bg-gray-50/50 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-xs font-semibold text-text-secondary hover:bg-gray-100 border border-border transition-colors cursor-pointer"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
