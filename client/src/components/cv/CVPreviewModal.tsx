'use client';

import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import { getFileUrl } from '@/lib/utils';
import { getTemplateComponent } from '@/lib/cv-templates';
import { makeSafeCandidate } from './CVTemplateRenderer';

interface CVPreviewModalProps {
  candidate: any;
  templateId?: string | null;
  facePhotoUrl?: string | null;
  fullBodyPhotoUrl?: string | null;
  onClose: () => void;
  headerActions?: React.ReactNode;
}

/**
 * Shared CV Preview Modal with an isolated top-right cancel button bar so template
 * layers (such as z-10 content wrappers) can never intercept clicks or scroll the close button off-screen.
 */
export default function CVPreviewModal({
  candidate,
  templateId,
  facePhotoUrl,
  fullBodyPhotoUrl,
  onClose,
  headerActions,
}: CVPreviewModalProps) {
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  if (!candidate) return null;

  const PrevTemplate = getTemplateComponent(templateId);
  const fullName = `${candidate?.passportData?.givenNames || candidate?.givenNames || ''} ${candidate?.passportData?.surname || candidate?.surname || ''}`.trim();

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fade-in"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-[860px] max-h-[95vh] bg-white rounded-xl shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="relative z-30 flex items-center justify-between gap-3 px-4 py-3 bg-white/95 border-b border-border shrink-0">
          <div className="min-w-0">
            <p className="text-sm font-bold text-text-primary truncate">{fullName || 'CV Preview'}</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {headerActions}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onClose();
              }}
              aria-label="Close CV preview"
              title="Close preview"
              className="w-10 h-10 bg-black/60 text-white rounded-full flex items-center justify-center hover:bg-black transition-colors backdrop-blur-md cursor-pointer shrink-0"
            >
              <X size={20} />
            </button>
          </div>
        </div>

        <div className="relative z-0 flex-1 overflow-auto p-3 sm:p-5 bg-gray-100 flex justify-center items-start">
          <div className="w-[800px] shrink-0 bg-white shadow-xl relative isolate">
            <PrevTemplate
              candidate={makeSafeCandidate(candidate)}
              facePhoto={getFileUrl(facePhotoUrl || candidate?.facePhotoUrl || candidate?.passportImageUrl)}
              fullBodyPhoto={getFileUrl(fullBodyPhotoUrl || candidate?.fullBodyPhotoUrl)}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
