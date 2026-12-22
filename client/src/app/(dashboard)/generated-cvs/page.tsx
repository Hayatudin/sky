'use client';

import React, { useState, useEffect, useRef, useCallback, useLayoutEffect } from 'react';
import ReactDOM from 'react-dom';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  FolderOpen, FileText, ChevronRight, ArrowLeft, Download,
  RefreshCw, Trash2, MoreVertical, LayoutTemplate, X, Check, AlertTriangle,
  FileDown, Image as ImageIcon, ChevronDown, PackageOpen, Flag, Eye, Search, Lock,
  Loader2, ArrowRightLeft, Video
} from 'lucide-react';
import { cn, getFileUrl, hasWorkExperience } from '@/lib/utils';
import { api } from '@/lib/api';
import Button from '@/components/ui/Button';
import { CV_TEMPLATES, getTemplatesForAgency, getUserMajorAgency, DEFAULT_CV_TEMPLATE_ID, getTemplateComponent, normalizeTemplateId, getTemplateName } from '@/lib/cv-templates';
import { clearCandidatesCache } from '@/hooks/useCandidates';
import { makeSafeCandidate } from '@/components/cv/CVTemplateRenderer';
import { getCleanNationality } from '@/components/cv/cvHelpers';
import CVPreviewModal from '@/components/cv/CVPreviewModal';
import DownloadOptionModal from '@/components/cv/DownloadOptionModal';
import { downloadCvAndVideo, fetchCandidateVideoBlob, getBulkCvFileName, getSingleCvFileName, isYouTubeUrl } from '@/lib/cv-download';
import { useSession } from '@/lib/auth-client';

function getYouTubeEmbedUrl(url: string): string {
  if (!url) return '';
  const regExp = /^.*(youtu\.be\/|v\/|u\/\w\/|embed\/|shorts\/|watch\?v=|\&v=)([^#\&\?]*).*/;
  const match = url.match(regExp);
  if (match && match[2] && match[2].length === 11) {
    return `https://www.youtube.com/embed/${match[2]}?autoplay=1`;
  }
  if (url.includes('youtube.com/embed/')) return url;
  return url;
}

function getCandidateAge(dateOfBirthStr: string | null | undefined): number | null {
  if (!dateOfBirthStr) return null;
  const dob = new Date(dateOfBirthStr);
  if (isNaN(dob.getTime())) return null;
  const today = new Date();
  let age = today.getFullYear() - dob.getFullYear();
  const m = today.getMonth() - dob.getMonth();
  if (m < 0 || (m === 0 && today.getDate() < dob.getDate())) {
    age--;
  }
  return age >= 0 ? age : null;
}

function resolveCandidateVideoUrl(candidate: any): string | null {
  if (!candidate) return null;
  const sources = [candidate.videoUrl, candidate.Youtube_URL, candidate.quickVideoUrl];
  for (const raw of sources) {
    if (!raw || typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed || trimmed === 'null' || trimmed === 'undefined') continue;
    return trimmed;
  }
  return null;
}

// ── Action Dropdown — portal with fixed positioning so it escapes overflow:hidden ──
function ActionMenu({
  currentTemplateId,
  onDelete,
  onChangeTemplate,
  isFlagged,
  onToggleFlag,
  cvDownloaded,
  onMarkAsCvAvailable,
}: {
  cvId: string;
  currentTemplateId: string;
  onDelete: () => void;
  onChangeTemplate: () => void;
  isFlagged: boolean;
  onToggleFlag: () => void;
  cvDownloaded?: boolean;
  onMarkAsCvAvailable?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const [pos, setPos] = useState({ top: 0, right: 0 });

  useLayoutEffect(() => {
    if (open && btnRef.current) {
      const r = btnRef.current.getBoundingClientRect();
      setPos({ top: r.bottom + window.scrollY + 4, right: window.innerWidth - r.right });
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (btnRef.current && !btnRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  const dropdown = open ? ReactDOM.createPortal(
    <div
      style={{ position: 'fixed', top: pos.top, right: pos.right, zIndex: 9999 }}
      className="w-48 bg-white border border-border rounded-xl shadow-2xl overflow-hidden"
      onMouseDown={e => e.stopPropagation()}
    >
      <button onClick={() => { setOpen(false); onChangeTemplate(); }}
        className="w-full flex items-center gap-2.5 px-4 py-3 text-sm text-text-primary hover:bg-surface transition-colors"
      >
        <LayoutTemplate size={14} className="text-primary" /> Change Template
      </button>
      <button onClick={() => { setOpen(false); onToggleFlag(); }}
        className="w-full flex items-center gap-2.5 px-4 py-3 text-sm text-text-primary hover:bg-red-50 transition-colors"
      >
        <Flag size={14} className={isFlagged ? "text-red-500 fill-red-500" : "text-text-tertiary"} /> 
        {isFlagged ? 'Unflag Candidate' : 'Flag Candidate'}
      </button>

      {cvDownloaded && onMarkAsCvAvailable && (
        <button onClick={() => { setOpen(false); onMarkAsCvAvailable(); }}
          className="w-full flex items-center gap-2.5 px-4 py-3 text-sm text-emerald-600 hover:bg-emerald-50 transition-colors font-semibold"
        >
          <Check size={14} className="text-emerald-600" /> Mark as CV Available
        </button>
      )}

      <div className="border-t border-border" />
      <button onClick={() => { setOpen(false); onDelete(); }}
        className="w-full flex items-center gap-2.5 px-4 py-3 text-sm text-red-600 hover:bg-red-50 transition-colors"
      >
        <Trash2 size={14} /> Delete CV
      </button>
    </div>,
    document.body
  ) : null;

  return (
    <div className="relative">
      <button ref={btnRef} onClick={(e) => { e.stopPropagation(); setOpen(p => !p); }}
        onMouseDown={(e) => e.stopPropagation()}
        className="p-1.5 rounded-lg text-text-tertiary hover:text-text-primary hover:bg-surface-hover transition-colors"
        title="Actions"
      >
        <MoreVertical size={16} />
      </button>
      {dropdown}
    </div>
  );
}

// ── Change-Template Modal ─────────────────────────────────────────────────────
function ChangeTemplateModal({
  cv,
  currentTemplateId,
  onChange,
  onClose,
  isLoading,
}: {
  cv: any;
  currentTemplateId: string;
  onChange: (newTemplateId: string) => void;
  onClose: () => void;
  isLoading: boolean;
}) {
  const { data: session } = useSession();
  const userAgency = getUserMajorAgency(session?.user);
  const agencyTemplates = getTemplatesForAgency(userAgency);
  const [selected, setSelected] = useState<string | null>(null);
  const others = agencyTemplates.filter(t => t.id !== currentTemplateId);

  // Add Enter key trigger
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && selected && !isLoading) {
        onChange(selected);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selected, isLoading, onChange]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm" onClick={onClose}>
      <div
        className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl max-h-[90vh] overflow-hidden flex flex-col"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-border">
          <div>
            <h2 className="text-lg font-bold text-text-primary">Change Template</h2>
            <p className="text-sm text-text-secondary mt-0.5">
              Select a new template for <strong>{cv.candidate.passportData?.givenNames} {cv.candidate.passportData?.surname}</strong>
            </p>
          </div>
          <button onClick={onClose} className="p-2 rounded-lg hover:bg-surface transition-colors text-text-tertiary hover:text-text-primary">
            <X size={20} />
          </button>
        </div>

        {/* Template grid with live previews */}
        <div className="flex-1 overflow-y-auto p-6">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            {others.map(template => {
              const TC = template.component;
              const isSelected = selected === template.id;
              return (
                <button
                  key={template.id}
                  onClick={() => setSelected(template.id)}
                  className={cn(
                    'relative rounded-xl border-2 overflow-hidden transition-all text-left group cursor-pointer',
                    isSelected
                      ? 'border-primary shadow-lg shadow-primary/20 scale-[1.02]'
                      : 'border-border hover:border-primary/40 hover:shadow-md'
                  )}
                >
                  <div className="h-44 bg-gray-100 overflow-hidden relative">
                    <div className="origin-top-left scale-[0.22] w-[800px] absolute top-0 left-0 pointer-events-none">
                      {cv.candidate && (
                        <TC
                          candidate={makeSafeCandidate(cv.candidate)}
                          facePhoto={getFileUrl(cv.facePhotoUrl || cv.candidate?.facePhotoUrl || cv.candidate?.passportImageUrl)}
                          fullBodyPhoto={getFileUrl(cv.fullBodyPhotoUrl || cv.candidate?.fullBodyPhotoUrl)}
                        />
                      )}
                    </div>
                    {isSelected && (
                      <div className="absolute top-2 right-2 w-6 h-6 bg-primary rounded-full flex items-center justify-center shadow z-10">
                        <Check size={12} className="text-white" strokeWidth={3} />
                      </div>
                    )}
                  </div>
                  <div className={cn('px-3 py-2 flex items-center gap-2', isSelected ? 'bg-primary/5' : 'bg-white')}>
                    <span className={cn('w-2 h-2 rounded-full shrink-0', template.color)} />
                    <span className="text-sm font-medium text-text-primary truncate">{template.name}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-border bg-gray-50/50">
          <button onClick={onClose} className="px-4 py-2 rounded-lg text-sm font-medium text-text-secondary hover:bg-surface transition-colors border border-border">
            Cancel
          </button>
          <button
            onClick={() => selected && onChange(selected)}
            disabled={!selected || isLoading}
            className="flex items-center gap-2 px-6 py-2 bg-primary text-white text-sm font-semibold hover:bg-primary/90 transition-colors disabled:opacity-50 rounded-xl"
          >
            {isLoading
              ? <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
              : <LayoutTemplate size={15} />}
            {isLoading ? 'Changing…' : 'Change Template'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Delete Confirm Modal ──────────────────────────────────────────────────────
function DeleteModal({
  cv,
  bulkCount,
  onConfirm,
  onClose,
  isLoading,
}: {
  cv?: any;
  bulkCount?: number;
  onConfirm: () => void;
  onClose: () => void;
  isLoading: boolean;
}) {
  // Add Enter key trigger
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && !isLoading) {
        onConfirm();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isLoading, onConfirm]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm" onClick={onClose}>
      <div
        className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        <div className="p-6 text-center">
          <div className="w-14 h-14 rounded-full bg-red-50 flex items-center justify-center mx-auto mb-4">
            <AlertTriangle size={28} className="text-red-500" />
          </div>
          <h2 className="text-lg font-bold text-text-primary mb-2">
            {bulkCount ? `Delete ${bulkCount} Generated CVs?` : 'Delete Generated CV?'}
          </h2>
          <p className="text-sm text-text-secondary">
            {bulkCount ? (
              <>This will permanently remove <strong>{bulkCount} selected CVs</strong> from the database.</>
            ) : (
              <>This will permanently remove the generated CV record for <strong>{cv?.candidate.givenNames} {cv?.candidate.surname}</strong> from the database.</>
            )}
            <br/>This action cannot be undone.
          </p>
        </div>
        <div className="flex items-center gap-3 px-6 pb-6">
          <button
            onClick={onClose}
            className="flex-1 px-4 py-2.5 rounded-xl text-sm font-medium text-text-secondary hover:bg-surface transition-colors border border-border"
          >
            Cancel
          </button>
          <button
            onClick={onConfirm}
            disabled={isLoading}
            className="flex-1 px-4 py-2.5 rounded-xl text-sm font-semibold bg-red-600 text-white hover:bg-red-700 transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
          >
            {isLoading ? (
              <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
            ) : (
              <Trash2 size={14} />
            )}
            {isLoading ? 'Deleting…' : 'Yes, Delete'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Main Content ──────────────────────────────────────────────────────────────
function GeneratedCVsContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { data: session } = useSession();
  const userAgency = getUserMajorAgency(session?.user);
  const agencyTemplates = React.useMemo(() => getTemplatesForAgency(userAgency), [userAgency]);

  const [cvs, setCvs] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [selectedFolder, setSelectedFolder] = useState<string | null>(null);
  const [religionFilter, setReligionFilter] = useState<string>('');
  const [experienceFilter, setExperienceFilter] = useState<'all' | 'experienced' | 'first-timer'>('all');
  const [maritalFilter, setMaritalFilter] = useState<'all' | 'single' | 'married'>('all');
  const [childrenFilter, setChildrenFilter] = useState<'all' | 'yes' | 'no'>('all');
  const [flagFilter, setFlagFilter] = useState<'all' | 'flagged' | 'unflagged'>('all');
  const [minAgeFilter, setMinAgeFilter] = useState<string>('');
  const [maxAgeFilter, setMaxAgeFilter] = useState<string>('');
  const [sortOrder, setSortOrder] = useState<'new' | 'old'>('new');
  const [downloadAllOpen, setDownloadAllOpen] = useState(false);
  const [isDownloadingAll, setIsDownloadingAll] = useState(false);
  const [previewCv, setPreviewCv] = useState<any | null>(null);
  const [previewFullImageUrl, setPreviewFullImageUrl] = useState<string | null>(null);
  const [playVideoUrl, setPlayVideoUrl] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [cvStatusFilter, setCvStatusFilter] = useState<'cv-available' | 'cv-downloaded'>('cv-available');

  const markAsCvDownloaded = async (candidateId: string) => {
    try {
      const res = await api(`/api/candidates/${candidateId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cvDownloaded: true }),
      });
      if (!res.ok) throw new Error();
      setCvs(prev => prev.map(c =>
        c.candidateId === candidateId
          ? { ...c, candidate: { ...c.candidate, cvDownloaded: true } }
          : c
      ));
      clearCandidatesCache();
    } catch (err) {
      console.error('Failed to mark CV as downloaded:', err);
    }
  };

  const markAsCvAvailable = async (candidateId: string) => {
    try {
      const res = await api(`/api/candidates/${candidateId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cvDownloaded: false }),
      });
      if (!res.ok) throw new Error();
      setCvs(prev => prev.map(c =>
        c.candidateId === candidateId
          ? { ...c, candidate: { ...c.candidate, cvDownloaded: false } }
          : c
      ));
      clearCandidatesCache();
      showToast('Candidate marked as CV Available');
    } catch (err) {
      console.error('Failed to mark CV as available:', err);
      showToast('Failed to mark CV as available', 'error');
    }
  };

  useEffect(() => {
    const folder = searchParams.get('folder');
    const search = searchParams.get('search');
    if (folder) setSelectedFolder(folder);
    if (search) setSearchQuery(search);
  }, [searchParams]);

  // Modals
  const [changeTarget, setChangeTarget] = useState<any | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<any | null>(null);
  const [actionLoading, setActionLoading] = useState(false);
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' } | null>(null);

  // Bulk select
  const [selectedCVIds, setSelectedCVIds] = useState<Set<string>>(new Set());
  const [bulkChangeOpen, setBulkChangeOpen] = useState(false);

  // Download state
  const [downloadingCv, setDownloadingCv] = useState<any | null>(null);
  const [downloadFormat, setDownloadFormat] = useState<'pdf' | 'jpg' | 'doc' | null>(null);
  const [downloadIncludeVideo, setDownloadIncludeVideo] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [renderingCandidates, setRenderingCandidates] = useState<any[]>([]);
  const cvRenderRef = useRef<HTMLDivElement>(null);
  const [pendingDownload, setPendingDownload] = useState<{
    mode: 'single' | 'bulk';
    format: 'pdf' | 'jpg' | 'doc';
    cv?: any;
    candidateCount: number;
    candidateName?: string;
  } | null>(null);

  // Download task progress control
  const [downloadTask, setDownloadTask] = useState<{
    type: 'single' | 'bulk';
    format: 'pdf' | 'jpg' | 'doc';
    progress: number;
    total: number;
    status: 'pending' | 'processing' | 'generating_zip' | 'complete' | 'failed' | 'cancelled';
    message: string;
    candidateIds?: string[];
    singleCv?: any;
    includeVideo?: boolean;
  } | null>(null);
  const isCancelledRef = useRef(false);

  const toastTimeoutRef = useRef<any>(null);
  const showToast = useCallback((msg: string, type: 'success' | 'error' = 'success', autoClose = true) => {
    if (toastTimeoutRef.current) {
      clearTimeout(toastTimeoutRef.current);
    }
    setToast({ msg, type });
    if (autoClose) {
      toastTimeoutRef.current = setTimeout(() => setToast(null), 3000);
    }
  }, []);

  const fetchCVs = async () => {
    try {
      setIsLoading(true);
      const res = await api('/api/generated-cvs', { cache: 'no-store' } as any);
      const data = await res.json();
      // Guard: ensure data is an array before calling .filter()
      const list = Array.isArray(data) ? data : [];
      setCvs(list.filter((c: any) => {
        if (!c.candidate) return false;
        const brokerName = (c.candidate.broker?.name || c.candidate.personalInfo?.brokerId || '').toLowerCase().trim();
        if (brokerName === 'calling' || brokerName === 'calling-broker') return false;
        if (c.candidate.processStatus === 'Arrived') return false;
        return (
          !c.candidate.isRequested && 
          c.candidate.personalInfo?.medicalStatus !== 'Unfit' && 
          c.candidate.medicalStatus !== 'Unfit' && 
          !c.candidate.visaSelected
        );
      }));
      setSelectedCVIds(new Set());
    } catch (err: any) {
      console.error('[GeneratedCVs] fetchCVs error:', err?.message || err);
      showToast('Failed to load CVs', 'error');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => { fetchCVs(); }, []);

  useEffect(() => {
    setSelectedCVIds(new Set());
  }, [selectedFolder, cvStatusFilter]);

  // ── Delete ─────────────────────────────────────────────────────────────────
  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setActionLoading(true);
    
    if (deleteTarget === 'bulk') {
      try {
        const ids = Array.from(selectedCVIds);
        for (const id of ids) {
          await api(`/api/generated-cvs/${id}`, { method: 'DELETE' });
        }
        setCvs(prev => prev.filter(c => !selectedCVIds.has(c.id)));
        setSelectedCVIds(new Set());
        clearCandidatesCache();
        showToast(`Deleted ${ids.length} CVs successfully`);
      } catch (err) {
        showToast('Failed to delete some CVs', 'error');
      } finally {
        setActionLoading(false);
        setDeleteTarget(null);
      }
    } else {
      try {
        const res = await api(`/api/generated-cvs/${deleteTarget.id}`, { method: 'DELETE' });
        if (!res.ok) throw new Error('Failed');
        setCvs(prev => prev.filter(c => c.id !== deleteTarget.id));
        clearCandidatesCache();
        showToast('CV record deleted successfully');
      } catch {
        showToast('Failed to delete CV record', 'error');
      } finally {
        setActionLoading(false);
        setDeleteTarget(null);
      }
    }
  };

  // Toggle per-card selection (keep card text freely selectable)
  const toggleCardSelection = (cvId: string) => {
    setSelectedCVIds(prev => {
      const next = new Set(prev);
      if (next.has(cvId)) next.delete(cvId);
      else next.add(cvId);
      return next;
    });
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPreviewFullImageUrl(null);
        setPlayVideoUrl(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleConfirmChange = async (newTemplateId: string) => {
    if (!changeTarget) return;
    setActionLoading(true);
    try {
      const res = await api(`/api/generated-cvs/${changeTarget.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ templateId: newTemplateId }),
      });
      
      if (res.status === 409) {
        showToast('Candidate already generated in that template', 'error');
        setChangeTarget(null);
        return;
      }
      
      if (!res.ok) throw new Error('Failed');
      const newTemplateName = agencyTemplates.find(t => t.id === newTemplateId)?.name;
      setCvs(prev => prev.map(c => c.id === changeTarget.id ? { ...c, templateId: newTemplateId, candidate: c.candidate ? { ...c.candidate, cvDownloaded: false } : c.candidate } : c));
      clearCandidatesCache();
      showToast(`Moved to "${newTemplateName}" folder`);
      setChangeTarget(null);
      setSelectedFolder(newTemplateId); // jump to new folder
    } catch {
      showToast('Failed to change template', 'error');
    } finally {
      setActionLoading(false);
    }
  };

  const handleBulkMarkAsCvAvailable = async () => {
    if (selectedCVIds.size === 0) return;
    if (!window.confirm(`Are you sure you want to mark ${selectedCVIds.size} selected CVs as CV Available?`)) return;

    setActionLoading(true);
    try {
      const selectedCvsList = cvs.filter(c => selectedCVIds.has(c.id));
      const candidateIds = selectedCvsList.map(c => c.candidateId).filter(Boolean);

      const res = await api('/api/candidates/bulk-cv-downloaded', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ candidateIds, cvDownloaded: false }),
      });
      if (!res.ok) throw new Error('Failed to update candidates');
      
      showToast(`${candidateIds.length} candidates marked as CV Available`);
      
      // Update local state
      setCvs(prev => prev.map(c =>
        candidateIds.includes(c.candidateId)
          ? { ...c, candidate: { ...c.candidate, cvDownloaded: false } }
          : c
      ));
      clearCandidatesCache();
      setSelectedCVIds(new Set());
    } catch (err: any) {
      console.error(err);
      showToast(err.message || 'Failed to update candidates', 'error');
    } finally {
      setActionLoading(false);
    }
  };

  // ── Bulk Change Template ───────────────────────────────────────────────────
  const handleBulkChangeTemplate = async (newTemplateId: string) => {
    if (selectedCVIds.size === 0) return;
    setActionLoading(true);
    setBulkChangeOpen(false);
    const ids = Array.from(selectedCVIds);
    let successCount = 0;
    for (const id of ids) {
      try {
        const res = await api(`/api/generated-cvs/${id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ templateId: newTemplateId }),
        });
        if (res.ok) {
          successCount++;
          setCvs(prev => prev.map(c => c.id === id ? { ...c, templateId: newTemplateId, candidate: c.candidate ? { ...c.candidate, cvDownloaded: false } : c.candidate } : c));
        }
      } catch { /* continue */ }
    }
    clearCandidatesCache();
    setSelectedCVIds(new Set());
    setActionLoading(false);
    const newTemplateName = agencyTemplates.find(t => t.id === newTemplateId)?.name;
    showToast(`${successCount} CV${successCount !== 1 ? 's' : ''} moved to "${newTemplateName}"`);
    setSelectedFolder(newTemplateId);
  };



  const handleBulkDelete = () => {
    if (selectedCVIds.size === 0) return;
    setDeleteTarget('bulk');
  };

  // ── Toggle Flag ────────────────────────────────────────────────────────────
  const toggleFlag = async (cvId: string, candidateId: string, currentFlagStatus: boolean) => {
    try {
      const res = await api(`/api/candidates/${candidateId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isFlagged: !currentFlagStatus }),
      });
      if (!res.ok) throw new Error('Failed');
      
      // Clear global candidates cache so the Candidates page will refetch
      clearCandidatesCache();
      
      // Update local state by finding all CVs with this candidateId and toggling them
      setCvs(prev => prev.map(c => 
        c.candidateId === candidateId 
          ? { ...c, candidate: { ...c.candidate, isFlagged: !currentFlagStatus } } 
          : c
      ));
      showToast(currentFlagStatus ? 'Candidate Unflagged' : 'Candidate Flagged');
    } catch {
      showToast('Failed to update flag status', 'error');
    }
  };

  // ── Inline Download ────────────────────────────────────────────────────────
  // Trigger download after downloadingCv state is set & hidden div is rendered
  useEffect(() => {
    if (!downloadingCv || !downloadFormat || !cvRenderRef.current) return;
    const el = cvRenderRef.current;
    let cancelled = false;

    (async () => {
      setIsDownloading(true);
      try {
        if (isCancelledRef.current) throw new Error('Cancelled');
        const videoPromise = downloadIncludeVideo
          ? fetchCandidateVideoBlob(downloadingCv.candidate, true)
          : Promise.resolve(null);
        const htmlToImage = await import('html-to-image');
        const fileName = getSingleCvFileName(downloadingCv.candidate);

        const origH = el.style.height; const origO = el.style.overflow;
        el.style.height = 'auto'; el.style.overflow = 'visible';
        
        if (isCancelledRef.current) throw new Error('Cancelled');
        const dataUrl = await htmlToImage.toJpeg(el, { 
          quality: 0.95, 
          backgroundColor: '#ffffff', 
          pixelRatio: 1.5,
          fontEmbedCSS: '',
          imagePlaceholder: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'
        });
        el.style.height = origH; el.style.overflow = origO;

        if (cancelled || isCancelledRef.current) throw new Error('Cancelled');

        if (downloadFormat === 'doc') {
          const payload = {
            candidateId: downloadingCv.candidateId,
            templateId: `tmpl-${downloadingCv.templateId}`,
            format: 'doc',
            deadline: downloadingCv.candidate?.cvDeadline || new Date().toISOString().split('T')[0],
            facePhoto: getFileUrl(downloadingCv.facePhotoUrl || downloadingCv.candidate?.facePhotoUrl || downloadingCv.candidate?.passportImageUrl),
            fullBodyPhoto: getFileUrl(downloadingCv.fullBodyPhotoUrl || downloadingCv.candidate?.fullBodyPhotoUrl)
          };

          const response = await api('/api/cv/generate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          });

          if (isCancelledRef.current) throw new Error('Cancelled');
          if (!response.ok) throw new Error('Failed to generate DOCX');

          const blob = await response.blob();
          const { videoDownloaded } = await downloadCvAndVideo(downloadingCv.candidate, blob, fileName, 'docx', {
            includeVideo: downloadIncludeVideo,
            videoPromise,
            isCancelled: () => cancelled || isCancelledRef.current,
          });
          showToast(videoDownloaded ? 'Editable DOCX & Video Downloaded!' : 'Editable DOCX Downloaded!');
        } else if (downloadFormat === 'jpg') {
          const res = await fetch(dataUrl);
          if (isCancelledRef.current) throw new Error('Cancelled');
          const { videoDownloaded } = await downloadCvAndVideo(downloadingCv.candidate, await res.blob(), fileName, 'jpg', {
            includeVideo: downloadIncludeVideo,
            videoPromise,
            isCancelled: () => cancelled || isCancelledRef.current,
          });
          showToast(videoDownloaded ? 'Downloaded JPG & Video' : 'Downloaded as JPG');
        } else {
          const { jsPDF } = await import('jspdf');
          if (isCancelledRef.current) throw new Error('Cancelled');
          const pdf = new jsPDF('p', 'mm', 'a4');
          const pdfW = pdf.internal.pageSize.getWidth();
          const props = pdf.getImageProperties(dataUrl);
          const totalH = props.height / (props.width / pdfW);
          pdf.addImage(dataUrl, 'JPEG', 0, 0, pdfW, totalH);
          if (totalH > pdf.internal.pageSize.getHeight() + 10) {
            pdf.addPage(); pdf.addImage(dataUrl, 'JPEG', 0, -297, pdfW, totalH);
          }
          if (isCancelledRef.current) throw new Error('Cancelled');
          const { videoDownloaded } = await downloadCvAndVideo(downloadingCv.candidate, pdf.output('blob'), fileName, 'pdf', {
            includeVideo: downloadIncludeVideo,
            videoPromise,
            isCancelled: () => cancelled || isCancelledRef.current,
          });
          showToast(videoDownloaded ? 'Downloaded PDF & Video' : 'Downloaded as PDF');
        }

        const candidateId = downloadingCv.candidate?.id || downloadingCv.candidateId;
        if (candidateId) {
          await markAsCvDownloaded(candidateId);
        }
        setDownloadTask(prev => prev ? { ...prev, progress: 1, status: 'complete', message: 'Download complete!' } : null);
      } catch (e: any) {
        if (cancelled || isCancelledRef.current || e.message === 'Cancelled') {
          setDownloadTask(prev => prev ? { ...prev, status: 'cancelled', message: 'Download cancelled.' } : null);
        } else {
          showToast('Download failed', 'error');
          setDownloadTask(prev => prev ? { ...prev, status: 'failed', message: e.message || 'Download failed.' } : null);
        }
      } finally {
        if (!cancelled) { setIsDownloading(false); setDownloadingCv(null); setDownloadFormat(null); setDownloadIncludeVideo(false); }
      }
    })();

    return () => { cancelled = true; };
  }, [downloadingCv, downloadFormat, downloadIncludeVideo]);

  const startDownload = (cv: any, format: 'pdf' | 'jpg' | 'doc', includeVideo = false) => {
    isCancelledRef.current = false;
    setDownloadIncludeVideo(includeVideo);
    setDownloadTask({
      type: 'single',
      format,
      progress: 0,
      total: 1,
      status: 'processing',
      message: 'Generating file...',
      singleCv: cv,
      includeVideo,
    });
    setDownloadingCv(cv);
    setDownloadFormat(format);
  };

  const requestSingleDownload = (cv: any, format: 'pdf' | 'jpg' | 'doc') => {
    const candidateName = `${cv?.candidate?.passportData?.givenNames || cv?.candidate?.givenNames || ''} ${cv?.candidate?.passportData?.surname || cv?.candidate?.surname || ''}`.trim();
    setPendingDownload({ mode: 'single', format, cv, candidateCount: 1, candidateName });
  };

  // Helper to check if a CV matches the search query (by candidate name or passport number)
  const cvMatchesSearch = useCallback((cv: any, query: string) => {
    if (!query) return true;
    const q = query.toLowerCase().trim();
    const givenNames = (cv.candidate?.passportData?.givenNames || cv.candidate?.givenNames || '').toLowerCase();
    const surname = (cv.candidate?.passportData?.surname || cv.candidate?.surname || '').toLowerCase();
    const fullName = `${givenNames} ${surname}`;
    const passportNumber = (cv.candidate?.passportData?.passportNumber || cv.candidate?.passportNumber || '').toLowerCase();
    return fullName.includes(q) || passportNumber.includes(q);
  }, []);

  // ── Group by template and filter out locked broker candidates ─────────────
  const processedFolders = agencyTemplates.map(t => {
    const folderCvs = cvs.filter(c => c.templateId === t.id && c.candidate?.isLocked !== true && c.candidate?.broker?.isLocked !== true);
    return {
      ...t,
      cvs: folderCvs,
    };
  });

  const displayedFolders = processedFolders;

  const someSelected = selectedCVIds.size > 0;

  // ── Keyboard Shortcuts ──────────────────────────────────────────────────
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      // Ignore if typing in input
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;

      if (e.key === 'Delete' && selectedCVIds.size > 0 && !deleteTarget) {
        setDeleteTarget('bulk');
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [selectedCVIds, deleteTarget]);

  // ── Folder View ───────────────────────────────────────────────────────────
  if (!selectedFolder) {
    return (
      <>
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-2xl font-bold text-text-primary flex items-center gap-3">
                <div className="p-2 rounded-xl bg-primary-50"><FolderOpen size={22} className="text-primary" /></div>
                Generated CVs
              </h1>
              <p className="text-text-secondary mt-1 ml-12">All generated CVs organized by template</p>
            </div>
            <Link href="/cv-generator">
              <Button className="flex items-center gap-2"><RefreshCw size={16} />Generate New CV</Button>
            </Link>
          </div>

          {isLoading ? (
            <div className="flex justify-center py-20">
              <div className="w-8 h-8 border-4 border-primary/30 border-t-primary rounded-full animate-spin" />
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-5">
              {displayedFolders.map(folder => (
                <div
                  key={folder.id}
                  onClick={() => setSelectedFolder(folder.id)}
                  className="bg-surface border border-border/50 rounded-[1.5rem] p-5 cursor-pointer shadow-[0_4px_20px_rgb(0,0,0,0.03)] hover:shadow-[0_8px_30px_rgb(0,0,0,0.08)] transition-all group relative overflow-hidden"
                >
                  <div className={cn('absolute top-0 inset-x-0 h-1 rounded-t-2xl', folder.color)} />
                  <div className="flex items-start justify-between mb-4 pt-1">
                    <div className={cn('p-2.5 rounded-xl', folder.bgLight)}>
                      {(folder.id as string) === '__backup__' ? <Lock size={22} className={folder.textColor} /> : <FolderOpen size={22} className={folder.textColor} />}
                    </div>
                    <span className="text-xs font-bold px-2 py-1 rounded-full bg-surface-hover border border-border text-text-secondary">
                      {folder.cvs.length}
                    </span>
                  </div>
                  <p className="font-bold text-text-primary mb-0.5">{folder.name}</p>
                  <p className="text-xs text-text-tertiary mb-4">{folder.category} layout</p>
                  <div className="flex -space-x-2">
                    {folder.cvs.slice(0, 4).map(cv => (
                      <div key={cv.id} className="w-7 h-7 rounded-full ring-2 ring-surface overflow-hidden bg-gray-100 flex items-center justify-center text-xs font-semibold text-gray-500">
                        {(cv.facePhotoUrl || cv.candidate.facePhotoUrl || cv.candidate.passportImageUrl)
                          ? <img src={getFileUrl(cv.facePhotoUrl || cv.candidate.facePhotoUrl || cv.candidate.passportImageUrl)} alt="" className="w-full h-full object-cover" crossOrigin="anonymous" />
                          : cv.candidate.passportData?.givenNames?.charAt(0) || ''}
                      </div>
                    ))}
                    {folder.cvs.length > 4 && (
                      <div className="w-7 h-7 rounded-full ring-2 ring-surface bg-gray-200 flex items-center justify-center text-[10px] font-bold text-gray-600">
                        +{folder.cvs.length - 4}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-1 text-primary text-xs font-medium mt-4 opacity-0 group-hover:opacity-100 transition-opacity">
                    Open <ChevronRight size={12} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Bulk Action Bar removed from top level page view to let the inside-folder one take care of it */}

        {toast && <Toast msg={toast.msg} type={toast.type} />}
      </>
    );
  }

  // ── Folder Detail View ────────────────────────────────────────────────────
  const isBackupFolder = selectedFolder === '__backup__';
  const activeTemplate = isBackupFolder
    ? {
        id: '__backup__',
        name: 'Back-up CVs',
        category: 'Archive',
        color: 'bg-rose-500',
        textColor: 'text-rose-600',
        bgLight: 'bg-rose-50',
      }
    : (agencyTemplates.find(t => t.id === selectedFolder) || CV_TEMPLATES.find(t => t.id === selectedFolder))!;

  const allFolderCVs = isBackupFolder
    ? cvs.filter(c => c.candidate?.isLocked === true || c.candidate?.broker?.isLocked === true)
    : cvs.filter(c => c.templateId === selectedFolder && c.candidate?.isLocked !== true && c.candidate?.broker?.isLocked !== true);

  const activeCVs = allFolderCVs.filter(cv => {
    // Guard: skip CVs with null/missing candidate data
    if (!cv.candidate) return false;

    const matchesCvStatus = cvStatusFilter === 'cv-downloaded'
      ? cv.candidate?.cvDownloaded === true
      : cv.candidate?.cvDownloaded !== true;
    if (!matchesCvStatus) return false;

    if (religionFilter) {
      const rel = (cv.candidate?.personalInfo?.religion || '').toLowerCase();
      if (religionFilter === 'muslim' && rel !== 'muslim') return false;
      if (religionFilter === 'non-muslim' && (rel === 'muslim' || rel === '')) return false;
    }

    if (experienceFilter !== 'all') {
      const experienced = hasWorkExperience(cv.candidate);
      if (experienceFilter === 'experienced' && !experienced) return false;
      if (experienceFilter === 'first-timer' && experienced) return false;
    }

    const marital = (cv.candidate?.personalInfo?.maritalStatus || cv.candidate?.maritalStatus || '').toString().toLowerCase().trim();
    const numKids = Number(cv.candidate?.personalInfo?.numberOfChildren ?? cv.candidate?.numberOfChildren ?? 0);

    if (maritalFilter === 'single') {
      if (marital !== 'single') return false;
    } else if (maritalFilter === 'married') {
      if (marital !== 'married') return false;

      if (childrenFilter === 'yes') {
        if (numKids <= 0) return false;
      } else if (childrenFilter === 'no') {
        if (numKids > 0) return false;
      }
    }
    if (flagFilter === 'flagged' && !cv.candidate?.isFlagged) return false;
    if (flagFilter === 'unflagged' && cv.candidate?.isFlagged) return false;

    const min = minAgeFilter ? parseInt(minAgeFilter) : null;
    const max = maxAgeFilter ? parseInt(maxAgeFilter) : null;
    if (min !== null || max !== null) {
      const age = getCandidateAge(cv.candidate?.passportData?.dateOfBirth);
      if (age === null) return false;
      if (min !== null && age < min) return false;
      if (max !== null && age > max) return false;
    }

    if (searchQuery && !cvMatchesSearch(cv, searchQuery)) return false;

    return true;
  }).sort((a, b) => {
    const tA = new Date(a.createdAt).getTime();
    const tB = new Date(b.createdAt).getTime();
    return sortOrder === 'new' ? tB - tA : tA - tB;
  });

  const allSelected = activeCVs.length > 0 && activeCVs.every(cv => selectedCVIds.has(cv.id));

  // ── Download All as ZIP ────────────────────────────────────────────────────
  const requestBulkDownload = (format: 'pdf' | 'jpg' | 'doc') => {
    const cvsToDownload = selectedCVIds.size > 0
      ? activeCVs.filter(c => selectedCVIds.has(c.id))
      : activeCVs;

    if (cvsToDownload.length === 0) {
      showToast('No downloadable candidates found', 'error');
      return;
    }

    setDownloadAllOpen(false);
    const first = cvsToDownload[0];
    const candidateName = cvsToDownload.length === 1
      ? `${first?.candidate?.passportData?.givenNames || first?.candidate?.givenNames || ''} ${first?.candidate?.passportData?.surname || first?.candidate?.surname || ''}`.trim()
      : undefined;

    setPendingDownload({
      mode: 'bulk',
      format,
      candidateCount: cvsToDownload.length,
      candidateName,
    });
  };

  const handleDownloadAll = async (format: 'pdf' | 'jpg' | 'doc', includeVideo = false) => {
    let cvsToDownload = selectedCVIds.size > 0 
      ? activeCVs.filter(c => selectedCVIds.has(c.id)) 
      : activeCVs;

    if (cvsToDownload.length === 0) {
      showToast('No downloadable candidates found', 'error');
      return;
    }
    
    if (cvsToDownload.length === 1) {
      setDownloadAllOpen(false);
      if (selectedCVIds.size > 0) setSelectedCVIds(new Set());
      startDownload(cvsToDownload[0], format, includeVideo);
      return;
    }

    setIsDownloadingAll(true);
    setDownloadAllOpen(false);
    isCancelledRef.current = false;

    const candidateIds = cvsToDownload.map(c => c.candidateId).filter(Boolean);
    if (candidateIds.length === 0) return;

    setDownloadTask({
      type: 'bulk',
      format,
      progress: 0,
      total: candidateIds.length,
      status: 'pending',
      message: 'Initializing bulk export...',
      candidateIds,
      includeVideo,
    });

    const timerWorker = (() => {
      const workerCode = `
        self.onmessage = function(e) {
          setTimeout(function() {
            self.postMessage('tick');
          }, e.data);
        };
      `;
      const blob = new Blob([workerCode], { type: 'application/javascript' });
      return new Worker(URL.createObjectURL(blob));
    })();
    const bgWait = (ms: number) => new Promise<void>(resolve => {
      timerWorker.onmessage = () => resolve();
      timerWorker.postMessage(ms);
    });

    try {
      if (isCancelledRef.current) throw new Error('Cancelled');

      if (format === 'doc') {
        // DOCX is fast and functional on the server
        const initRes = await api('/api/cv/bulk-generate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ candidateIds, format, includeVideo })
        });
        
        if (isCancelledRef.current) throw new Error('Cancelled');
        if (!initRes.ok) throw new Error('Failed to initialize bulk generation');
        const { jobId } = await initRes.json();

        let status = 'processing';
        while (status === 'processing' || status === 'pending') {
          if (isCancelledRef.current) throw new Error('Cancelled');
          await bgWait(1500);
          if (isCancelledRef.current) throw new Error('Cancelled');
          const statusRes = await api(`/api/cv/bulk-generate/status/${jobId}`);
          if (!statusRes.ok) throw new Error('Failed to fetch processing status');
          const progressData = await statusRes.json();
          
          status = progressData.status;
          if (status === 'failed') {
            throw new Error(progressData.error || 'Server-side bulk generation failed');
          }

          setDownloadTask(prev => prev ? {
            ...prev,
            progress: progressData.progress,
            total: progressData.total,
            status: 'processing',
            message: `Generating CVs: ${progressData.progress}/${progressData.total} (${Math.round((progressData.progress / progressData.total) * 100)}%)`
          } : null);
        }

        if (isCancelledRef.current) throw new Error('Cancelled');
        setDownloadTask(prev => prev ? { ...prev, status: 'generating_zip', message: 'Downloading ZIP archive...' } : null);
        const downloadRes = await api(`/api/cv/bulk-generate/download/${jobId}`);
        if (isCancelledRef.current) throw new Error('Cancelled');
        if (!downloadRes.ok) throw new Error('Failed to download ZIP file');
        const blob = await downloadRes.blob();

        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${activeTemplate.name.replace(/\s+/g, '_')}_CVs${selectedCVIds.size > 0 ? '_Selected' : ''}${religionFilter ? '_' + religionFilter : ''}.zip`;
        document.body.appendChild(a);
        a.click();
        setTimeout(() => { document.body.removeChild(a); window.URL.revokeObjectURL(url); }, 2000);
        setDownloadTask(prev => prev ? { ...prev, progress: candidateIds.length, status: 'complete', message: 'Download complete!' } : null);
      } else {
        // PDF and JPG format download via optimized client zipping
        setDownloadTask(prev => prev ? { ...prev, status: 'processing', message: 'Fetching candidate details in batch...' } : null);
        const batchRes = await api('/api/cv/candidates-batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ candidateIds })
        });
        if (isCancelledRef.current) throw new Error('Cancelled');
        if (!batchRes.ok) throw new Error('Failed to fetch candidate details');
        const candidatesData = await batchRes.json();
        const safeCandidatesData = Array.isArray(candidatesData) ? candidatesData : [];

        const JSZip = (await import('jszip')).default;
        const htmlToImage = await import('html-to-image');
        const { jsPDF } = await import('jspdf');
        const zip = new JSZip();

        const CHUNK_SIZE = 5;
        for (let i = 0; i < safeCandidatesData.length; i += CHUNK_SIZE) {
          if (isCancelledRef.current) throw new Error('Cancelled');
          const chunk = safeCandidatesData.slice(i, i + CHUNK_SIZE);
          setRenderingCandidates(chunk);
          await bgWait(60);

          await Promise.all(chunk.map(async (candidate: any) => {
            if (isCancelledRef.current) return;
            const element = document.getElementById(`bulk-render-${candidate.id}`);
            if (!element) return;

            const safeName = getBulkCvFileName(candidate, agencyTemplates, DEFAULT_CV_TEMPLATE_ID);
            const videoPromise = includeVideo
              ? fetchCandidateVideoBlob(candidate, false)
              : Promise.resolve(null);

            if (isCancelledRef.current) return;
            const dataUrl = await htmlToImage.toJpeg(element, {
              quality: 0.90,
              backgroundColor: '#ffffff',
              pixelRatio: 1.5,
              fontEmbedCSS: '',
              imagePlaceholder: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'
            });

            if (isCancelledRef.current) return;
            if (format === 'jpg') {
              const imgRes = await fetch(dataUrl);
              const blob = await imgRes.blob();
              zip.file(`${safeName}.jpg`, blob);
            } else {
              const pdf = new jsPDF('p', 'mm', 'a4');
              const pdfW = pdf.internal.pageSize.getWidth();
              const props = pdf.getImageProperties(dataUrl);
              const totalH = props.height / (props.width / pdfW);
              pdf.addImage(dataUrl, 'JPEG', 0, 0, pdfW, totalH);
              if (totalH > pdf.internal.pageSize.getHeight() + 10) {
                pdf.addPage();
                pdf.addImage(dataUrl, 'JPEG', 0, -297, pdfW, totalH);
              }
              zip.file(`${safeName}.pdf`, pdf.output('blob'));
            }

            const video = await videoPromise;
            if (video && !isCancelledRef.current) {
              zip.file(`${safeName}.${video.ext}`, video.blob);
            }

            setDownloadTask(prev => {
              if (!prev) return null;
              const nextProgress = Math.min(prev.progress + 1, prev.total);
              return {
                ...prev,
                progress: nextProgress,
                status: 'processing',
                message: `Rendering CVs: ${nextProgress}/${prev.total}`
              };
            });
          }));
        }

        if (isCancelledRef.current) throw new Error('Cancelled');
        setRenderingCandidates([]);
        setDownloadTask(prev => prev ? { ...prev, status: 'generating_zip', message: 'Generating ZIP file...' } : null);
        const zipBlob = await zip.generateAsync({ type: 'blob' });
        
        if (isCancelledRef.current) throw new Error('Cancelled');
        const url = window.URL.createObjectURL(zipBlob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${activeTemplate.name.replace(/\s+/g, '_')}_CVs_${format.toUpperCase()}.zip`;
        document.body.appendChild(a);
        a.click();
        setTimeout(() => { document.body.removeChild(a); window.URL.revokeObjectURL(url); }, 2000);
        setDownloadTask(prev => prev ? { ...prev, status: 'complete', message: 'Download complete!' } : null);

        // Update cvDownloaded status on server
        await api('/api/candidates/bulk-cv-downloaded', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ candidateIds, cvDownloaded: true }),
        });
      }

      // Local state updates
      setCvs(prev => prev.map(c =>
        candidateIds.includes(c.candidateId)
          ? { ...c, candidate: { ...c.candidate, cvDownloaded: true } }
          : c
      ));
      clearCandidatesCache();
      setSelectedCVIds(new Set());
    } catch (err: any) {
      console.error(err);
      if (isCancelledRef.current || err.message === 'Cancelled') {
        setDownloadTask(prev => prev ? { ...prev, status: 'cancelled', message: 'Download cancelled.' } : null);
      } else {
        showToast(err.message || 'Failed to download CVs', 'error');
        setDownloadTask(prev => prev ? { ...prev, status: 'failed', message: err.message || 'Download failed.' } : null);
      }
    } finally {
      setIsDownloadingAll(false);
      setRenderingCandidates([]);
    }
  };

  return (
    <>
      {/* Hidden container for optimized bulk rendering */}
      <div style={{ position: 'fixed', top: -9999, left: -9999, width: '210mm', zIndex: -1 }}>
        {renderingCandidates.map(c => {
          const correspondingCv = cvs.find(cv => cv.candidateId === c.id);
          const rawTemplateId = correspondingCv ? correspondingCv.templateId : DEFAULT_CV_TEMPLATE_ID;
          const templateId = normalizeTemplateId(rawTemplateId);
          const FolderTemplate = (agencyTemplates.find(t => t.id === templateId) || CV_TEMPLATES.find(t => t.id === templateId))?.component || getTemplateComponent();
          const facePhoto = getFileUrl(correspondingCv?.facePhotoUrl || c.facePhotoUrl || c.passportImageUrl);
          const fullBodyPhoto = getFileUrl(correspondingCv?.fullBodyPhotoUrl || c.fullBodyPhotoUrl);

          return (
            <div key={c.id} id={`bulk-render-${c.id}`} style={{ width: '210mm', backgroundColor: '#ffffff' }}>
              <FolderTemplate
                candidate={makeSafeCandidate(c)}
                facePhoto={facePhoto}
                fullBodyPhoto={fullBodyPhoto}
              />
            </div>
          );
        })}
      </div>
      <div className="space-y-5">
        {/* Top Header Row */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3.5">
            <button
              onClick={() => {
                setSelectedFolder(null);
                setReligionFilter('');
                setExperienceFilter('all');
                setMaritalFilter('all');
                setChildrenFilter('all');
                setFlagFilter('all');
                setMinAgeFilter('');
                setMaxAgeFilter('');
                setSearchQuery('');
              }}
              className="p-2 rounded-lg hover:bg-surface border border-border transition-colors text-text-secondary hover:text-text-primary cursor-pointer"
            >
              <ArrowLeft size={18} />
            </button>

            <div>
              <div className="flex items-center gap-1.5 text-xs text-text-tertiary mb-0.5">
                <span
                  className="hover:text-primary cursor-pointer"
                  onClick={() => {
                    setSelectedFolder(null);
                    setReligionFilter('');
                    setExperienceFilter('all');
                    setMaritalFilter('all');
                    setChildrenFilter('all');
                    setFlagFilter('all');
                    setMinAgeFilter('');
                    setMaxAgeFilter('');
                    setSearchQuery('');
                  }}
                >
                  Folders
                </span>
                <ChevronRight size={12} />
                <span className="text-text-primary font-medium">{activeTemplate.name}</span>
              </div>
              <h1 className="text-2xl font-bold text-text-primary flex items-center gap-2">
                {activeTemplate.name}
                <span className={cn('text-sm font-semibold px-2 py-0.5 rounded-full', activeTemplate.bgLight, activeTemplate.textColor)}>
                  {activeCVs.length} CV{activeCVs.length !== 1 ? 's' : ''}
                </span>
              </h1>
            </div>

            {/* CV Status Filter Tabs */}
            <div className="bg-gray-100 p-1 rounded-2xl flex items-center gap-1 shadow-inner ml-1">
              <button
                type="button"
                onClick={() => setCvStatusFilter('cv-available')}
                className={cn(
                  "px-4 py-2 rounded-xl text-[11px] font-black transition-all uppercase tracking-widest cursor-pointer",
                  cvStatusFilter === 'cv-available'
                    ? "bg-white text-text-primary shadow-sm"
                    : "text-text-tertiary hover:bg-white/50"
                )}
              >
                CV Available
              </button>
              <button
                type="button"
                onClick={() => setCvStatusFilter('cv-downloaded')}
                className={cn(
                  "px-4 py-2 rounded-xl text-[11px] font-black transition-all uppercase tracking-widest cursor-pointer",
                  cvStatusFilter === 'cv-downloaded'
                    ? "bg-white text-text-primary shadow-sm"
                    : "text-text-tertiary hover:bg-white/50"
                )}
              >
                CV Downloaded
              </button>
            </div>

            {/* Sort Toggle (New | Old) */}
            <div className="bg-surface border border-border p-1 rounded-xl flex items-center gap-1 shadow-xs">
              <button
                type="button"
                onClick={() => setSortOrder('new')}
                className={cn(
                  'px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer',
                  sortOrder === 'new'
                    ? 'bg-primary text-white shadow-xs'
                    : 'text-text-secondary hover:bg-gray-100'
                )}
              >
                New
              </button>
              <button
                type="button"
                onClick={() => setSortOrder('old')}
                className={cn(
                  'px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer',
                  sortOrder === 'old'
                    ? 'bg-primary text-white shadow-xs'
                    : 'text-text-secondary hover:bg-gray-100'
                )}
              >
                Old
              </button>
            </div>
          </div>

          {/* Right side: Download All */}
          <div className="flex items-center gap-3 self-start lg:self-auto">
            <div className="relative">
              <button
                onClick={() => setDownloadAllOpen(p => !p)}
                disabled={activeCVs.length === 0 || isDownloadingAll}
                className={cn(
                  'flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold transition-all border cursor-pointer',
                  activeCVs.length > 0
                    ? 'bg-primary text-white border-primary hover:bg-primary/90 shadow-md shadow-primary/20'
                    : 'bg-gray-100 text-gray-400 border-gray-200 cursor-not-allowed'
                )}
              >
                {isDownloadingAll ? (
                  <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                ) : (
                  <PackageOpen size={16} />
                )}
                {isDownloadingAll
                  ? 'Creating ZIP...'
                  : selectedCVIds.size > 0
                    ? `Download Selected (${selectedCVIds.size})`
                    : `Download All (${activeCVs.length})`
                }
                <ChevronDown size={14} className={cn('transition-transform', downloadAllOpen && 'rotate-180')} />
              </button>
              {downloadAllOpen && (
                <div className="absolute right-0 top-full mt-2 w-52 bg-white border border-border rounded-xl shadow-2xl overflow-hidden z-50">
                  <button
                    onClick={() => requestBulkDownload('pdf')}
                    className="w-full flex items-center gap-2 px-4 py-2.5 text-sm text-text-primary hover:bg-surface transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <FileDown size={14} className="text-red-500 shrink-0" /> {selectedCVIds.size > 0 ? 'Selected as PDF' : 'All as PDF'}
                  </button>
                  <button
                    onClick={() => requestBulkDownload('jpg')}
                    className="w-full flex items-center gap-2 px-4 py-2.5 text-sm text-text-primary hover:bg-surface transition-colors border-t border-border whitespace-nowrap cursor-pointer"
                  >
                    <ImageIcon size={14} className="text-emerald-500 shrink-0" /> {selectedCVIds.size > 0 ? 'Selected as JPG' : 'All as JPG'}
                  </button>
                  <button
                    onClick={() => requestBulkDownload('doc')}
                    className="w-full flex items-center gap-2 px-4 py-2.5 text-sm text-text-primary hover:bg-surface transition-colors border-t border-border whitespace-nowrap cursor-pointer"
                  >
                    <FileText size={14} className="text-blue-500 shrink-0" /> {selectedCVIds.size > 0 ? 'Selected as DOCX' : 'All as DOCX'}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Filter Bar Box */}
        <div className="bg-surface border border-border/80 rounded-2xl p-4 shadow-xs space-y-3">
          <div className="w-full sm:w-72 relative">
            <input
              type="text"
              placeholder="Search candidates..."
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-8 py-2 rounded-xl border border-border bg-white text-text-primary text-sm focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all"
            />
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-text-tertiary" size={14} />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-text-tertiary hover:text-text-primary p-0.5 rounded-lg hover:bg-surface-hover transition-all cursor-pointer"
              >
                <X size={12} />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {/* Religion Filter */}
            <div className="w-36">
              <select
                value={religionFilter}
                onChange={e => setReligionFilter(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-border bg-white text-text-primary text-sm focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all cursor-pointer"
              >
                <option value="">All Religions</option>
                <option value="muslim">Muslim</option>
                <option value="non-muslim">Non-Muslim</option>
              </select>
            </div>

            {/* Experience Filter */}
            <div className="w-40">
              <select
                value={experienceFilter}
                onChange={e => setExperienceFilter(e.target.value as 'all' | 'experienced' | 'first-timer')}
                className="w-full px-3 py-2 rounded-xl border border-border bg-white text-text-primary text-sm focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all cursor-pointer"
              >
                <option value="all">All Experience</option>
                <option value="experienced">Experienced</option>
                <option value="first-timer">First-Timer</option>
              </select>
            </div>

            {/* Marital Status Filter */}
            <div className="w-40">
              <select
                value={maritalFilter}
                onChange={e => {
                  const val = e.target.value as 'all' | 'single' | 'married';
                  setMaritalFilter(val);
                  if (val !== 'married') {
                    setChildrenFilter('all');
                  }
                }}
                className="w-full px-3 py-2 rounded-xl border border-border bg-white text-text-primary text-sm focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all cursor-pointer font-medium"
              >
                <option value="all">Marital Status</option>
                <option value="single">Single</option>
                <option value="married">Married</option>
              </select>
            </div>

            {/* Children Filter - appears when Married is selected */}
            {maritalFilter === 'married' && (
              <div className="w-44 animate-fade-in">
                <select
                  value={childrenFilter}
                  onChange={e => setChildrenFilter(e.target.value as 'all' | 'yes' | 'no')}
                  className="w-full px-3 py-2 rounded-xl border border-primary/40 bg-primary-50/50 text-text-primary text-sm focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all cursor-pointer font-medium"
                >
                  <option value="all">Children Filter</option>
                  <option value="yes">Have children</option>
                  <option value="no">Don&apos;t have children</option>
                </select>
              </div>
            )}

            {/* Flag Filter */}
            <div className="w-36">
              <select
                value={flagFilter}
                onChange={e => setFlagFilter(e.target.value as any)}
                className="w-full px-3 py-2 rounded-xl border border-border bg-white text-text-primary text-sm focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all cursor-pointer"
              >
                <option value="all">All Status</option>
                <option value="flagged">Flagged Only</option>
                <option value="unflagged">Unflagged Only</option>
              </select>
            </div>

            {/* Age Filter */}
            <div className="flex items-center gap-2">
              <span className="text-sm font-medium text-text-secondary">Age:</span>
              <div className="flex items-center gap-1 w-32 bg-white border border-border rounded-xl px-2">
                <input
                  type="number"
                  placeholder="Min"
                  value={minAgeFilter}
                  onChange={e => setMinAgeFilter(e.target.value)}
                  className="w-full py-2 bg-transparent text-text-primary text-sm focus:outline-none text-center"
                />
                <span className="text-text-tertiary">-</span>
                <input
                  type="number"
                  placeholder="Max"
                  value={maxAgeFilter}
                  onChange={e => setMaxAgeFilter(e.target.value)}
                  className="w-full py-2 bg-transparent text-text-primary text-sm focus:outline-none text-center"
                />
              </div>
            </div>
          </div>
        </div>

        {activeCVs.length === 0 ? (
          <div className="bg-surface rounded-2xl border border-border p-16 flex flex-col items-center text-center">
            <div className="w-16 h-16 rounded-2xl bg-gray-50 border border-gray-100 flex items-center justify-center mb-4">
              <FileText size={28} className="text-gray-300" />
            </div>
            <h3 className="text-base font-semibold text-text-primary mb-1">{(religionFilter || experienceFilter !== 'all' || searchQuery) ? 'No matching candidates' : 'This folder is empty'}</h3>
            <p className="text-sm text-text-tertiary mb-6 max-w-xs">{(religionFilter || experienceFilter !== 'all' || searchQuery) ? `No matching candidates found in ${activeTemplate.name}.` : isBackupFolder ? 'No locked candidates\' CVs found.' : `No CVs generated with ${activeTemplate.name} yet.`}</p>
            {(religionFilter || experienceFilter !== 'all' || searchQuery) ? (
              <Button onClick={() => { setReligionFilter(''); setExperienceFilter('all'); setMaritalFilter('all'); setChildrenFilter('all'); setFlagFilter('all'); setMinAgeFilter(''); setMaxAgeFilter(''); setSearchQuery(''); }}>Clear Filters</Button>
            ) : isBackupFolder ? (
              <p className="text-xs text-text-tertiary">All candidate folders are operating normally.</p>
            ) : (
              <Link href="/cv-generator"><Button>Generate a CV</Button></Link>
            )}
          </div>
        ) : (
          <>
            {/* Select All & Bulk Actions Row */}
            <div className="flex flex-wrap items-center justify-between gap-3 py-1">
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    onChange={() => {
                      if (allSelected) {
                        setSelectedCVIds(prev => {
                          const next = new Set(prev);
                          activeCVs.forEach(cv => next.delete(cv.id));
                          return next;
                        });
                      } else {
                        setSelectedCVIds(prev => {
                          const next = new Set(prev);
                          activeCVs.forEach(cv => next.add(cv.id));
                          return next;
                        });
                      }
                    }}
                    className="w-4 h-4 accent-primary rounded cursor-pointer"
                  />
                  <span className="text-sm font-medium text-text-secondary">
                    {allSelected ? 'Deselect All' : 'Select All'}
                  </span>
                </label>

                {someSelected && (
                  <div className="flex flex-wrap items-center gap-2 bg-primary/5 border border-primary/20 rounded-xl px-3 py-1.5">
                    <span className="text-xs text-primary font-bold">
                      {selectedCVIds.size} of {activeCVs.length} selected
                    </span>
                    <button
                      onClick={() => setBulkChangeOpen(true)}
                      disabled={actionLoading || isBackupFolder}
                      className="flex items-center gap-1.5 px-3 py-1 bg-primary text-white rounded-lg text-xs font-bold hover:bg-primary/90 transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      <LayoutTemplate size={12} /> Change Template
                    </button>
                    {cvStatusFilter === 'cv-downloaded' && (
                      <button
                        onClick={handleBulkMarkAsCvAvailable}
                        disabled={actionLoading || isBackupFolder}
                        className="flex items-center gap-1.5 px-3 py-1 bg-primary text-white rounded-lg text-xs font-bold hover:bg-primary-dark transition-colors disabled:opacity-50 cursor-pointer"
                      >
                        <Check size={12} /> Mark as CV Available
                      </button>
                    )}
                    <button
                      onClick={() => setSelectedCVIds(new Set())}
                      className="p-1 rounded-lg text-text-tertiary hover:text-text-primary hover:bg-surface transition-colors cursor-pointer"
                      title="Clear selection"
                    >
                      <X size={14} />
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
              {activeCVs.map(cv => {
                const isSelected = selectedCVIds.has(cv.id);
                const isLocked = cv.candidate?.isLocked || cv.candidate?.broker?.isLocked;
                const cand = cv.candidate || {};
                const fullName = `${cand.passportData?.givenNames || ''} ${cand.passportData?.surname || ''}`.trim() || 'Unknown Candidate';
                const passportNo = cand.passportData?.passportNumber || '—';
                const job = cand.personalInfo?.job || 'HOUSE MAID';
                const nationality = getCleanNationality(cand) || cand.passportData?.nationality || '—';
                const experienceLabel = hasWorkExperience(cand) ? 'Experienced' : 'First-Timer (جديد)';
                const rawReligion = (cand.personalInfo?.religion || '').trim();
                const religionLabel = rawReligion
                  ? rawReligion.toLowerCase() === 'non-muslim' || rawReligion.toLowerCase() === 'non muslim'
                    ? 'Non muslim'
                    : rawReligion.charAt(0).toUpperCase() + rawReligion.slice(1)
                  : '—';
                const cityLabel = cand.personalInfo?.city || cand.passportData?.placeOfIssue || '—';
                const age = getCandidateAge(cand.passportData?.dateOfBirth);

                const faceImgUrl = getFileUrl(cv.facePhotoUrl || cand.facePhotoUrl || cand.passportImageUrl || '');
                const fullImgRaw = cv.fullBodyPhotoUrl || cand.fullBodyPhotoUrl || cv.facePhotoUrl || cand.facePhotoUrl || cand.passportImageUrl || '';
                const fullImgUrl = getFileUrl(fullImgRaw);
                const rawVideoUrl = resolveCandidateVideoUrl(cand);

                return (
                  <div
                    key={cv.id}
                    className={cn(
                      'bg-white border rounded-[1.25rem] p-4 shadow-[0_2px_14px_rgba(0,0,0,0.03)] hover:shadow-[0_6px_24px_rgba(0,0,0,0.07)] transition-all flex flex-col gap-3',
                      isSelected
                        ? 'border-primary ring-2 ring-primary/20'
                        : isLocked
                          ? 'border-red-300 bg-red-50/10'
                          : 'border-[#e2315a]/80'
                    )}
                  >
                    {/* Top Row: Checkbox & Age Pill */}
                    <div className="flex items-center justify-between gap-2">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleCardSelection(cv.id)}
                        aria-label={`Select ${fullName}`}
                        className="w-4 h-4 accent-primary rounded cursor-pointer"
                      />
                      <span className="bg-white border border-[#e2315a]/80 text-[#b81d45] text-[11px] font-bold px-2.5 py-0.5 rounded-md select-text">
                        {age !== null ? `${age} Years` : '—'}
                      </span>
                    </div>

                    {/* Photo & Full Image Button */}
                    <div className="flex items-center gap-3.5">
                      <div className="w-16 h-16 rounded-full p-0.5 border-2 border-[#e2315a] overflow-hidden bg-slate-100 shrink-0">
                        <img
                          src={faceImgUrl}
                          alt={fullName}
                          className="w-full h-full object-cover rounded-full"
                          onError={(e) => {
                            (e.target as HTMLImageElement).src =
                              'https://placehold.co/150x150/f472b6/ffffff?text=' + encodeURIComponent((fullName.charAt(0) || 'C').toUpperCase());
                          }}
                        />
                      </div>

                      <button
                        type="button"
                        disabled={!fullImgRaw}
                        onClick={() => fullImgUrl && setPreviewFullImageUrl(fullImgUrl)}
                        className="flex items-center gap-1.5 bg-[#d61f4d] hover:bg-[#be123c] disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-semibold px-3.5 py-1.5 rounded-lg transition-colors shadow-xs cursor-pointer"
                        title={fullImgRaw ? 'View full image' : 'No image available'}
                      >
                        <ImageIcon size={13} className="shrink-0" />
                        Full image
                      </button>
                    </div>

                    {/* Name + Move Button + Action Menu */}
                    <div className="flex items-start justify-between gap-2 pt-0.5">
                      <h3 className="font-black text-[#1e293b] text-[13.5px] uppercase leading-snug tracking-tight flex items-center gap-1.5 min-w-0 break-words select-text cursor-text">
                        <span className="select-text">{fullName}</span>
                        {cand.isFlagged && <Flag size={13} className="text-red-500 fill-red-500 shrink-0" />}
                      </h3>

                      <div className="flex items-center gap-1 shrink-0">
                        {isLocked ? (
                          <div
                            className="p-1.5 text-red-500 bg-red-50 rounded-lg border border-red-100"
                            title={cand.isLocked ? 'Candidate is locked. No actions allowed.' : `Broker "${cand.broker?.name}" is locked. No actions allowed.`}
                          >
                            <Lock size={14} />
                          </div>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => setChangeTarget(cv)}
                              className="flex items-center gap-1 px-2 py-1 rounded-md bg-blue-50 hover:bg-blue-100 text-blue-600 text-xs font-semibold transition-colors cursor-pointer"
                              title="Move to another template"
                            >
                              <ArrowRightLeft size={12} />
                              Move
                            </button>
                            <ActionMenu
                              cvId={cv.id}
                              currentTemplateId={cv.templateId}
                              onDelete={() => setDeleteTarget(cv)}
                              onChangeTemplate={() => setChangeTarget(cv)}
                              isFlagged={cand.isFlagged || false}
                              onToggleFlag={() => toggleFlag(cv.id, cv.candidateId, cand.isFlagged || false)}
                              cvDownloaded={cand.cvDownloaded}
                              onMarkAsCvAvailable={() => markAsCvAvailable(cv.candidateId)}
                            />
                          </>
                        )}
                      </div>
                    </div>

                    {/* Selectable Candidate Details (2 Columns) */}
                    <div className="grid grid-cols-2 gap-x-2.5 gap-y-1.5 text-[11.5px] text-slate-600 select-text cursor-text">
                      <div className="truncate select-text" title={passportNo}>
                        <span className="text-slate-400">Passport No : </span>
                        <span className="font-bold text-slate-900 select-text">{passportNo}</span>
                      </div>
                      <div className="truncate select-text" title={job}>
                        <span className="text-slate-400">Job : </span>
                        <span className="font-bold text-slate-900 uppercase select-text">{job}</span>
                      </div>
                      <div className="truncate select-text" title={nationality}>
                        <span className="text-slate-400">Nationality : </span>
                        <span className="font-bold text-slate-900 uppercase select-text">{nationality}</span>
                      </div>
                      <div className="truncate select-text" title={experienceLabel}>
                        <span className="text-slate-400">Experience : </span>
                        <span className="font-bold text-slate-900 select-text">{experienceLabel}</span>
                      </div>
                      <div className="truncate select-text" title={religionLabel}>
                        <span className="text-slate-400">Religion : </span>
                        <span className="font-bold text-slate-900 select-text">{religionLabel}</span>
                      </div>
                      <div className="truncate select-text" title={cityLabel}>
                        <span className="text-slate-400">City : </span>
                        <span className="font-bold text-slate-900 uppercase select-text">{cityLabel}</span>
                      </div>
                    </div>

                    {/* Preview CV & Watch Video Buttons */}
                    <div className="flex items-center gap-2 pt-0.5">
                      <button
                        type="button"
                        onClick={() => setPreviewCv(cv)}
                        className="flex-1 bg-[#00A4EF] hover:bg-[#008bcb] text-white text-xs font-bold py-2 px-2.5 rounded-lg transition-colors shadow-xs flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Eye size={14} />
                        Preview CV
                      </button>
                      <button
                        type="button"
                        disabled={!rawVideoUrl}
                        onClick={() => rawVideoUrl && setPlayVideoUrl(rawVideoUrl)}
                        className={cn(
                          'flex-1 text-xs font-bold py-2 px-2.5 rounded-lg transition-colors flex items-center justify-center gap-1.5',
                          rawVideoUrl
                            ? 'bg-[#d61f4d] hover:bg-[#be123c] text-white shadow-xs cursor-pointer'
                            : 'bg-slate-100 text-slate-400 cursor-not-allowed'
                        )}
                        title={rawVideoUrl ? 'Watch candidate video' : 'No video uploaded'}
                      >
                        <Video size={14} />
                        Watch Video
                      </button>
                    </div>

                    {/* Card Footer */}
                    <div className="mt-auto pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2">
                      <span className="text-[11px] text-slate-400 select-text">
                        {new Date(cv.createdAt).toLocaleDateString()}
                      </span>
                      {cand.personalInfo?.medicalStatus?.toLowerCase() === 'fit' ? (
                        <span className="text-[10px] font-bold text-emerald-600 bg-emerald-50 px-2.5 py-1 rounded-lg border border-emerald-100 uppercase tracking-wider">
                          Medical: Fit
                        </span>
                      ) : (
                        <div className="flex items-center gap-1">
                          <button
                            onClick={(e) => { e.stopPropagation(); requestSingleDownload(cv, 'pdf'); }}
                            disabled={isDownloading}
                            className="text-[11px] font-semibold text-slate-600 hover:text-primary flex items-center gap-1 disabled:opacity-50 px-1.5 py-1 rounded hover:bg-primary/5 transition-colors cursor-pointer"
                            title="Download as PDF"
                          >
                            <FileDown size={12} /> PDF
                          </button>
                          <span className="text-border">|</span>
                          <button
                            onClick={(e) => { e.stopPropagation(); requestSingleDownload(cv, 'jpg'); }}
                            disabled={isDownloading}
                            className="text-[11px] font-semibold text-slate-600 hover:text-primary flex items-center gap-1 disabled:opacity-50 px-1.5 py-1 rounded hover:bg-primary/5 transition-colors cursor-pointer"
                            title="Download as JPG"
                          >
                            <ImageIcon size={12} /> JPG
                          </button>
                          <span className="text-border">|</span>
                          <button
                            onClick={(e) => { e.stopPropagation(); requestSingleDownload(cv, 'doc'); }}
                            disabled={isDownloading}
                            className="text-[11px] font-semibold text-slate-600 hover:text-primary flex items-center gap-1 disabled:opacity-50 px-1.5 py-1 rounded hover:bg-primary/5 transition-colors cursor-pointer"
                            title="Download as DOCX"
                          >
                            <FileText size={12} /> DOCX
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}

        {/* Hidden full-resolution CV render for download capture */}
        {downloadingCv && (() => {
          const DlTemplate = (agencyTemplates.find(t => t.id === downloadingCv.templateId) || CV_TEMPLATES.find(t => t.id === downloadingCv.templateId))?.component || getTemplateComponent();
          return (
            <div style={{ position: 'fixed', top: '-9999px', left: '-9999px', width: 800, zIndex: -1 }}>
              <div ref={cvRenderRef}>
                {downloadingCv.candidate && (
                  <DlTemplate
                    candidate={makeSafeCandidate(downloadingCv.candidate)}
                    facePhoto={getFileUrl(downloadingCv.facePhotoUrl || downloadingCv.candidate?.facePhotoUrl || downloadingCv.candidate?.passportImageUrl)}
                    fullBodyPhoto={getFileUrl(downloadingCv.fullBodyPhotoUrl || downloadingCv.candidate?.fullBodyPhotoUrl)}
                  />
                )}
              </div>
            </div>
          );
        })()}

        {/* Sticky Floating Delete Selected Button */}
        {someSelected && (
          <button
            onClick={handleBulkDelete}
            disabled={actionLoading || isBackupFolder}
            className="fixed bottom-8 right-8 z-50 flex items-center gap-2 px-5 py-3 bg-red-600 hover:bg-red-700 text-white rounded-full text-sm font-bold shadow-lg shadow-red-500/30 hover:scale-[1.03] active:scale-[0.97] transition-all disabled:opacity-50"
          >
            <Trash2 size={16} /> Delete Selected ({selectedCVIds.size})
          </button>
        )}
      </div>

      {/* Modals */}
      {changeTarget && (
        <ChangeTemplateModal
          cv={changeTarget}
          currentTemplateId={changeTarget.templateId}
          onChange={handleConfirmChange}
          onClose={() => !actionLoading && setChangeTarget(null)}
          isLoading={actionLoading}
        />
      )}
      {/* Bulk Change Template Modal */}
      {bulkChangeOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm" onClick={() => setBulkChangeOpen(false)}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[85vh] overflow-hidden flex flex-col" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between px-6 py-4 border-b border-border">
              <div>
                <h2 className="text-lg font-bold text-text-primary">Bulk Change Template</h2>
                <p className="text-sm text-text-secondary mt-0.5">Move <strong>{selectedCVIds.size} selected CV{selectedCVIds.size !== 1 ? 's' : ''}</strong> to a new template</p>
              </div>
              <button onClick={() => setBulkChangeOpen(false)} className="p-2 rounded-lg hover:bg-surface transition-colors text-text-tertiary hover:text-text-primary"><X size={20} /></button>
            </div>
            <div className="flex-1 overflow-y-auto p-6">
              <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                {agencyTemplates.filter(t => t.id !== selectedFolder).map(template => {
                  const TC = template.component;
                  const sampleCv = activeCVs.find(c => selectedCVIds.has(c.id));
                  return (
                    <button
                      key={template.id}
                      onClick={() => handleBulkChangeTemplate(template.id)}
                      disabled={actionLoading}
                      className="relative rounded-xl border-2 border-border overflow-hidden hover:border-primary hover:shadow-md transition-all text-left group cursor-pointer disabled:opacity-50"
                    >
                      <div className="h-36 bg-gray-100 overflow-hidden relative">
                        {sampleCv && (
                          <div className="origin-top-left scale-[0.22] w-[800px] absolute top-0 left-0 pointer-events-none">
                            <TC
                              candidate={sampleCv.candidate ? makeSafeCandidate(sampleCv.candidate) : sampleCv.candidate}
                              facePhoto={getFileUrl(sampleCv.facePhotoUrl || sampleCv.candidate?.facePhotoUrl)}
                              fullBodyPhoto={getFileUrl(sampleCv.fullBodyPhotoUrl || sampleCv.candidate?.fullBodyPhotoUrl)}
                            />
                          </div>
                        )}
                      </div>
                      <div className="px-3 py-2 flex items-center gap-2 bg-white">
                        <span className={`w-2 h-2 rounded-full shrink-0 ${template.color}`} />
                        <span className="text-sm font-medium text-text-primary truncate">{template.name}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-border bg-gray-50/50">
              <button onClick={() => setBulkChangeOpen(false)} className="px-4 py-2 rounded-lg text-sm font-medium text-text-secondary hover:bg-surface transition-colors border border-border">Cancel</button>
              <p className="text-xs text-text-tertiary">Click a template above to move all selected CVs</p>
            </div>
          </div>
        </div>
      )}
        {/* Delete Modal */}
      {deleteTarget && (
        <DeleteModal
          cv={deleteTarget === 'bulk' ? undefined : deleteTarget}
          bulkCount={deleteTarget === 'bulk' ? selectedCVIds.size : undefined}
          isLoading={actionLoading}
          onConfirm={handleConfirmDelete}
          onClose={() => setDeleteTarget(null)}
        />
      )}
      {/* Preview Modal */}
      {previewCv && (
        <CVPreviewModal
          candidate={previewCv.candidate}
          templateId={previewCv.templateId}
          facePhotoUrl={previewCv.facePhotoUrl}
          fullBodyPhotoUrl={previewCv.fullBodyPhotoUrl}
          onClose={() => setPreviewCv(null)}
        />
      )}

      {/* Watch Video Modal */}
      {playVideoUrl && (
        <div
          className="fixed inset-0 bg-black/70 backdrop-blur-sm z-[70] flex items-center justify-center p-4 animate-fade-in"
          onClick={() => setPlayVideoUrl(null)}
        >
          <div
            className="bg-white rounded-3xl shadow-2xl max-w-2xl w-full overflow-hidden flex flex-col animate-scale-in"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-border bg-gray-50/50">
              <h3 className="font-extrabold text-text-primary text-sm flex items-center gap-2">
                <Video size={18} className="text-rose-600" />
                Watch Candidate Video
              </h3>
              <button
                onClick={() => setPlayVideoUrl(null)}
                className="text-text-tertiary hover:text-text-primary p-1.5 rounded-lg hover:bg-gray-100 font-bold transition-all text-sm cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-6 bg-slate-900 flex items-center justify-center aspect-video relative">
              {isYouTubeUrl(playVideoUrl) ? (
                <iframe
                  src={getYouTubeEmbedUrl(playVideoUrl)}
                  className="absolute inset-0 w-full h-full border-0"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen
                />
              ) : (
                <video
                  src={getFileUrl(playVideoUrl.includes('/api/files/') ? playVideoUrl.replace('/api/files/', '/api/assets/') : playVideoUrl)}
                  controls
                  autoPlay
                  playsInline
                  className="max-w-full max-h-full rounded-xl"
                />
              )}
            </div>

            <div className="p-4 border-t border-border bg-gray-50/50 flex justify-end">
              <button
                onClick={() => setPlayVideoUrl(null)}
                className="px-5 py-2 rounded-xl bg-white border border-gray-200 hover:bg-gray-50 text-xs font-bold text-gray-700 transition-colors cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Full Body Image Overlay Modal */}
      {previewFullImageUrl && (
        <div
          className="fixed inset-0 bg-black/70 backdrop-blur-sm z-[70] flex items-center justify-center p-4 animate-fade-in"
          onClick={() => setPreviewFullImageUrl(null)}
        >
          <div
            className="bg-white rounded-3xl shadow-2xl max-w-lg w-full overflow-hidden flex flex-col animate-scale-in"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-border bg-gray-50/50">
              <h3 className="font-extrabold text-text-primary text-sm flex items-center gap-2">
                <ImageIcon size={18} className="text-[#e2315a]" />
                Candidate Full Image
              </h3>
              <button
                onClick={() => setPreviewFullImageUrl(null)}
                className="text-text-tertiary hover:text-text-primary p-1.5 rounded-lg hover:bg-gray-100 font-bold transition-all text-sm cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-6 bg-slate-50 flex items-center justify-center max-h-[70vh] overflow-y-auto relative">
              <img
                src={previewFullImageUrl}
                alt="Full Candidate"
                className="max-w-full max-h-[60vh] object-contain rounded-lg shadow-sm"
                onError={(e) => {
                  (e.target as HTMLImageElement).src = 'https://placehold.co/300x450/f472b6/ffffff?text=Full+Photo+Unavailable';
                }}
              />
            </div>

            <div className="p-4 border-t border-border bg-gray-50/50 flex justify-end">
              <button
                onClick={() => setPreviewFullImageUrl(null)}
                className="px-5 py-2 rounded-xl bg-white border border-gray-200 hover:bg-gray-50 text-xs font-bold text-gray-700 transition-colors cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && <Toast msg={toast.msg} type={toast.type} />}

      {/* CV Download Progress Panel */}
      {downloadTask && (
        <div className="fixed bottom-6 right-6 z-50 w-80 bg-white/95 backdrop-blur-md rounded-2xl shadow-2xl border border-gray-100 p-4.5 animate-in slide-in-from-bottom-5 duration-300">
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-black uppercase tracking-wider text-[#464479] flex items-center gap-1.5">
              {downloadTask.status === 'processing' || downloadTask.status === 'pending' || downloadTask.status === 'generating_zip' ? (
                <Loader2 className="w-3.5 h-3.5 text-primary animate-spin" />
              ) : downloadTask.status === 'complete' ? (
                <Check className="w-3.5 h-3.5 text-emerald-500" />
              ) : downloadTask.status === 'cancelled' ? (
                <X className="w-3.5 h-3.5 text-slate-505" />
              ) : (
                <AlertTriangle className="w-3.5 h-3.5 text-red-500" />
              )}
              {downloadTask.type === 'bulk' ? 'Bulk Export' : 'Single Export'}
            </span>
            <button 
              onClick={() => setDownloadTask(null)}
              className="text-text-tertiary hover:text-text-primary p-1 rounded-lg hover:bg-gray-100 transition-colors"
            >
              <X size={14} />
            </button>
          </div>

          <p className="text-xs font-semibold text-text-primary mb-2.5 leading-normal">
            {downloadTask.message}
          </p>

          {(downloadTask.status === 'processing' || downloadTask.status === 'pending' || downloadTask.status === 'generating_zip') && (
            <div className="w-full h-1.5 bg-gray-100 rounded-full overflow-hidden mb-4">
              <div 
                className="h-full bg-[#464479] transition-all duration-300 rounded-full" 
                style={{ width: `${downloadTask.total > 0 ? (downloadTask.progress / downloadTask.total) * 100 : 0}%` }}
              />
            </div>
          )}

          <div className="flex gap-2">
            {(downloadTask.status === 'processing' || downloadTask.status === 'pending' || downloadTask.status === 'generating_zip') ? (
              <button
                onClick={() => {
                  isCancelledRef.current = true;
                  setDownloadTask(prev => prev ? { ...prev, status: 'cancelled', message: 'Cancelling export task...' } : null);
                }}
                className="flex-1 py-2 bg-red-50 hover:bg-red-100 text-red-600 text-xs font-bold rounded-xl border border-red-100 transition-colors cursor-pointer"
              >
                Cancel Download
              </button>
            ) : (
              <button
                onClick={() => {
                  if (downloadTask.type === 'bulk' && downloadTask.candidateIds) {
                    handleDownloadAll(downloadTask.format, downloadTask.includeVideo ?? false);
                  } else if (downloadTask.type === 'single' && downloadTask.singleCv) {
                    startDownload(downloadTask.singleCv, downloadTask.format, downloadTask.includeVideo ?? false);
                  }
                }}
                className="flex-1 py-2 bg-primary-50 hover:bg-primary-100 text-primary text-xs font-bold rounded-xl border border-primary-100 transition-colors cursor-pointer"
              >
                Restart Download
              </button>
            )}
          </div>
        </div>
      )}

      <DownloadOptionModal
        isOpen={!!pendingDownload}
        format={pendingDownload?.format || 'pdf'}
        candidateCount={pendingDownload?.candidateCount || 1}
        candidateName={pendingDownload?.candidateName}
        onClose={() => setPendingDownload(null)}
        onSelect={(includeVideo) => {
          if (!pendingDownload) return;
          const req = pendingDownload;
          setPendingDownload(null);
          if (req.mode === 'single' && req.cv) {
            startDownload(req.cv, req.format, includeVideo);
          } else {
            handleDownloadAll(req.format, includeVideo);
          }
        }}
      />
    </>
  );
}

export default function GeneratedCVsPage() {
  return (
    <React.Suspense fallback={
      <div className="flex justify-center py-20">
        <div className="w-8 h-8 border-4 border-primary/30 border-t-primary rounded-full animate-spin" />
      </div>
    }>
      <GeneratedCVsContent />
    </React.Suspense>
  );
}

// ── Toast ─────────────────────────────────────────────────────────────────────
function Toast({ msg, type }: { msg: string; type: 'success' | 'error' }) {
  return (
    <div className="fixed bottom-6 right-6 z-[60] animate-in fade-in slide-in-from-bottom-3">
      <div className={cn(
        'flex items-center gap-3 px-5 py-3 rounded-xl shadow-2xl text-white text-sm font-medium',
        type === 'success' ? 'bg-gray-900' : 'bg-red-600'
      )}>
        {type === 'success' ? <Check size={16} /> : <AlertTriangle size={16} />}
        {msg}
      </div>
    </div>
  );
}
