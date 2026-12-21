'use client';

import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import {
  ClipboardList, Loader2, MoreVertical, CheckCircle, Trash2, Edit3, Eye, UserCheck,
  Download, ChevronDown, FileText, Image as ImageIcon, FileDown, X, AlertCircle,
  Flag, LayoutTemplate, Check, AlertTriangle
} from 'lucide-react';
import Badge from '@/components/ui/Badge';
import { api } from '@/lib/api';
import Input from '@/components/ui/Input';
import Select from '@/components/ui/Select';
import { Candidate } from '@/types';

import { useCandidates, clearCandidatesCache } from '@/hooks/useCandidates';
import { cn, getFileUrl, hasWorkExperience } from '@/lib/utils';
import { countries as presetCountries } from '@/data/mockData';
import { getExperienceSummary } from '@/components/cv/cvHelpers';

import { getTemplatesForAgency, getTemplateOptionsForAgency, getUserMajorAgency, DEFAULT_CV_TEMPLATE_ID, getTemplateComponent, normalizeTemplateId, resolveCandidateOfficeId } from '@/lib/cv-templates';
import { makeSafeCandidate } from '@/components/cv/CVTemplateRenderer';
import CVPreviewModal from '@/components/cv/CVPreviewModal';
import DownloadOptionModal from '@/components/cv/DownloadOptionModal';
import { downloadCvAndVideo, fetchCandidateVideoBlob, getBulkCvFileName, getSingleCvFileName } from '@/lib/cv-download';
import { useSession } from '@/lib/auth-client';

export default function FitCandidatesPage() {
  const router = useRouter();
  const { data: session } = useSession();
  const userAgency = getUserMajorAgency(session?.user);
  const TEMPLATES = getTemplatesForAgency(userAgency);
  const AGENCIES = [
    { id: 'all', name: 'All' },
    ...getTemplateOptionsForAgency(userAgency),
  ];
  const { candidates: allCandidates, isLoading, mutate } = useCandidates();
  const [searchQuery, setSearchQuery] = useState('');
  const [religionFilter, setReligionFilter] = useState('');
  const [experienceFilter, setExperienceFilter] = useState('');
  const [flaggedFilter, setFlaggedFilter] = useState('unflagged');
  const [countryFilter, setCountryFilter] = useState('');
  const [agencyFilter, setAgencyFilter] = useState('all');
  const [visaFilter, setVisaFilter] = useState<'visa-selected' | 'pending'>('pending');

  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const [menuCoords, setMenuCoords] = useState<{ top: number; left: number } | null>(null);

  // Mark CV status helpers
  const markAsCvDownloaded = async (id: string) => {
    try {
      const res = await api(`/api/candidates/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cvDownloaded: true }),
      });
      if (!res.ok) throw new Error();
      mutate(prev => prev.map(c => c.id === id ? { ...c, cvDownloaded: true } : c));
    } catch (err) {
      console.error('Failed to mark CV as downloaded:', err);
    }
  };

  const markAsCvAvailable = async (id: string) => {
    try {
      const res = await api(`/api/candidates/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cvDownloaded: false }),
      });
      if (!res.ok) throw new Error();
      mutate(prev => prev ? prev.map(c => c.id === id ? { ...c, cvDownloaded: false } : c) : prev);
      showToast('Candidate marked as CV Available');
    } catch (err) {
      console.error('Failed to mark CV as available:', err);
      showToast('Failed to mark CV as available', 'error');
    }
  };

  const handleBulkMarkAsCvAvailable = async () => {
    if (selectedIds.length === 0) return;
    if (!window.confirm(`Are you sure you want to mark ${selectedIds.length} selected candidates as CV Available?`)) return;

    setActionLoading(true);
    try {
      const res = await api('/api/candidates/bulk-cv-downloaded', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ candidateIds: selectedIds, cvDownloaded: false }),
      });
      if (!res.ok) throw new Error('Failed to update candidates');
      
      showToast(`${selectedIds.length} candidates marked as CV Available`);
      
      // Update local state
      mutate(prev => prev ? prev.map(c => selectedIds.includes(c.id) ? { ...c, cvDownloaded: false } : c) : prev);
      setSelectedIds([]);
    } catch (err: any) {
      console.error(err);
      showToast(err.message || 'Failed to update candidates', 'error');
    } finally {
      setActionLoading(false);
    }
  };

  // Selection & Modal states
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [previewCv, setPreviewCv] = useState<any | null>(null);
  const [isPreviewLoading, setIsPreviewLoading] = useState(false);
  const [downloadAllOpen, setDownloadAllOpen] = useState(false);
  const [isDownloadingAll, setIsDownloadingAll] = useState(false);
  const [downloadingCv, setDownloadingCv] = useState<any | null>(null);
  const [downloadFormat, setDownloadFormat] = useState<'pdf' | 'jpg' | 'doc' | null>(null);
  const [downloadIncludeVideo, setDownloadIncludeVideo] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const cvRenderRef = useRef<HTMLDivElement>(null);
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' } | null>(null);
  const [renderingCandidates, setRenderingCandidates] = useState<any[]>([]);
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

  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const ITEMS_PER_PAGE = 10;

  // Template Change States
  const [changeTarget, setChangeTarget] = useState<any | null>(null); // Candidate object or 'bulk'
  const [actionLoading, setActionLoading] = useState(false);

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

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        (menuRef.current && menuRef.current.contains(target)) ||
        (dropdownRef.current && dropdownRef.current.contains(target))
      ) {
        return;
      }
      setOpenMenuId(null);
      setMenuCoords(null);
    };

    const handleScrollOrResize = () => {
      setOpenMenuId(null);
      setMenuCoords(null);
    };

    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('scroll', handleScrollOrResize, true);
    window.addEventListener('resize', handleScrollOrResize);

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('scroll', handleScrollOrResize, true);
      window.removeEventListener('resize', handleScrollOrResize);
    };
  }, []);

  // Filter candidates list
  const fitCandidates = useMemo(() => {
    return allCandidates.filter(c => (c.personalInfo?.medicalStatus || '').trim().toLowerCase() === 'fit');
  }, [allCandidates]);

  // Helper to extract normalized country list for a candidate (work experience countries + country)
  const getCandidateCountries = useCallback((c: Candidate): string[] => {
    const found = new Set<string>();
    const addCountry = (val?: string | null) => {
      if (!val || typeof val !== 'string') return;
      const clean = val.trim().toUpperCase();
      if (clean && clean !== '-' && clean !== 'N/A' && clean !== 'NONE') {
        found.add(clean);
      }
    };

    const exps = Array.isArray(c.personalInfo?.workExperience) ? c.personalInfo.workExperience : [];
    for (const exp of exps) {
      addCountry((exp as any)?.country);
    }

    const { expCountry } = getExperienceSummary(c);
    if (expCountry) {
      for (const part of expCountry.split(',')) {
        addCountry(part);
      }
    }

    addCountry(c.personalInfo?.country);
    return Array.from(found);
  }, []);

  const countryOptions = useMemo(() => {
    const set = new Set<string>();
    for (const c of presetCountries) {
      set.add(c.trim().toUpperCase());
    }
    for (const c of fitCandidates) {
      for (const countryName of getCandidateCountries(c)) {
        set.add(countryName);
      }
    }
    return [
      { value: '', label: 'All Countries' },
      ...Array.from(set).sort().map(c => ({ value: c, label: c })),
    ];
  }, [fitCandidates, getCandidateCountries]);

  // Helper to extract candidate template ID
  const getNormalizedTemplateId = (c: Candidate) => {
    const officeId = resolveCandidateOfficeId(c as any);
    return officeId ? normalizeTemplateId(officeId) : null;
  };

  const filtered = useMemo(() => {
    return fitCandidates.filter(c => {
      // 1. Search Query
      const name = `${c.passportData?.givenNames ?? ''} ${c.passportData?.surname ?? ''}`.toLowerCase();
      const passport = (c.passportData?.passportNumber ?? '').toLowerCase();
      const shelfId = (c.shelfId || '').toLowerCase();
      const query = searchQuery.toLowerCase();
      const matchesSearch = name.includes(query) || passport.includes(query) || shelfId.includes(query);

      // 2. Religion Filter
      const rel = (c.personalInfo?.religion || '').toLowerCase().trim();
      const matchesReligion = !religionFilter
        ? true
        : religionFilter === 'muslim'
          ? (rel === 'muslim' || rel === 'islam')
          : (rel !== 'muslim' && rel !== 'islam');

      // 3. Experience Filter
      const matchesExperience = !experienceFilter
        ? true
        : experienceFilter === 'experienced'
          ? hasWorkExperience(c)
          : !hasWorkExperience(c);

      // 4. Flagged Filter
      const matchesFlagged = flaggedFilter
        ? flaggedFilter === 'flagged' ? c.isFlagged === true : c.isFlagged === false
        : true;

      // 5. Country Filter
      const matchesCountry = !countryFilter
        ? true
        : getCandidateCountries(c).includes(countryFilter.toUpperCase());

      // 6. Agency (template) Filter
      const matchesAgency = agencyFilter === 'all'
        ? true
        : getNormalizedTemplateId(c) === agencyFilter.toLowerCase();

      // 7. Visa Status Filter
      const matchesVisa = visaFilter === 'visa-selected'
        ? c.visaSelected === true
        : c.visaSelected !== true;

      return matchesSearch && matchesReligion && matchesExperience && matchesFlagged && matchesCountry && matchesAgency && matchesVisa;
    });
  }, [fitCandidates, searchQuery, religionFilter, experienceFilter, flaggedFilter, countryFilter, agencyFilter, visaFilter, getCandidateCountries]);

  // Reset to page 1 on filter changes
  useEffect(() => {
    setCurrentPage(1);
    setSelectedIds([]);
  }, [searchQuery, religionFilter, experienceFilter, flaggedFilter, countryFilter, agencyFilter, visaFilter]);

  const deleteCandidate = async (id: string) => {
    setOpenMenuId(null);
    if (!confirm('Are you sure you want to delete this candidate?')) return;
    try {
      const res = await api(`/api/candidates/${id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error();
      mutate(prev => prev.filter(c => c.id !== id));
      setSelectedIds(prev => prev.filter(v => v !== id));
      showToast('Candidate deleted successfully');
    } catch {
      showToast('Failed to delete candidate', 'error');
    }
  };

  const handleSelectAll = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.checked) {
      setSelectedIds(filtered.map(c => c.id));
    } else {
      setSelectedIds([]);
    }
  };

  const handleSelect = (id: string, checked: boolean) => {
    if (checked) {
      setSelectedIds(prev => [...prev, id]);
    } else {
      setSelectedIds(prev => prev.filter(v => v !== id));
    }
  };

  const toggleFlag = async (id: string, current: boolean) => {
    setOpenMenuId(null);
    try {
      const res = await api(`/api/candidates/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isFlagged: !current }),
      });
      if (!res.ok) throw new Error();
      mutate(prev => prev.map(c => c.id === id ? { ...c, isFlagged: !current } : c));
      showToast(!current ? 'Candidate Flagged' : 'Candidate Unflagged');
    } catch {
      showToast('Failed to update flag status', 'error');
    }
  };

  const handleOpenCV = async (candidate: Candidate) => {
    setOpenMenuId(null);
    const templateId = getNormalizedTemplateId(candidate) || DEFAULT_CV_TEMPLATE_ID;

    try {
      setIsPreviewLoading(true);
      const res = await api(`/api/candidates/${candidate.id}`);
      if (!res.ok) throw new Error('Failed to fetch details');
      const fullCandidate = await res.json();

      setPreviewCv({
        id: candidate.id,
        templateId,
        facePhotoUrl: candidate.facePhotoUrl,
        fullBodyPhotoUrl: candidate.fullBodyPhotoUrl,
        candidate: fullCandidate
      });
    } catch (err) {
      console.error(err);
      showToast('Failed to load candidate CV', 'error');
    } finally {
      setIsPreviewLoading(false);
    }
  };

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

  // Single CV template changing
  const handleConfirmChange = async (newTemplateId: string) => {
    if (!changeTarget) return;
    setActionLoading(true);
    try {
      const isBulk = changeTarget === 'bulk';
      if (isBulk) {
        let successCount = 0;
        for (const id of selectedIds) {
          const cand = fitCandidates.find(c => c.id === id);
          if (!cand) continue;
          const cv = cand.generatedCVs?.[0];
          const cvId = typeof cv === 'object' ? cv?.id : null;

          try {
            if (cvId) {
              await api(`/api/generated-cvs/${cvId}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ templateId: newTemplateId }),
              });
            } else {
              await api('/api/generated-cvs', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  candidateId: cand.id,
                  templateId: newTemplateId,
                  facePhotoUrl: cand.facePhotoUrl,
                  fullBodyPhotoUrl: cand.fullBodyPhotoUrl,
                }),
              });
            }
            successCount++;
          } catch (err) {
            console.error(err);
          }
        }
        clearCandidatesCache();
        await mutate();
        showToast(`Successfully updated templates for ${successCount} candidates`);
        setSelectedIds([]);
        setChangeTarget(null);
      } else {
        const cv = changeTarget.generatedCVs?.[0];
        const cvId = typeof cv === 'object' ? cv?.id : null;

        if (cvId) {
          const res = await api(`/api/generated-cvs/${cvId}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ templateId: newTemplateId }),
          });
          if (!res.ok) throw new Error();
        } else {
          const res = await api('/api/generated-cvs', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              candidateId: changeTarget.id,
              templateId: newTemplateId,
              facePhotoUrl: changeTarget.facePhotoUrl,
              fullBodyPhotoUrl: changeTarget.fullBodyPhotoUrl,
            }),
          });
          if (!res.ok) throw new Error();
        }
        clearCandidatesCache();
        await mutate();
        showToast('Template updated successfully');
        setChangeTarget(null);
      }
    } catch (err) {
      console.error(err);
      showToast('Failed to update template', 'error');
    } finally {
      setActionLoading(false);
    }
  };

  // Single CV download capturing handler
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
            candidateId: downloadingCv.candidateId || downloadingCv.id,
            templateId: `tmpl-${downloadingCv.templateId}`,
            format: 'doc',
            deadline: downloadingCv.candidate.cvDeadline || new Date().toISOString().split('T')[0],
            facePhoto: getFileUrl(downloadingCv.facePhotoUrl || downloadingCv.candidate.facePhotoUrl || downloadingCv.candidate.passportImageUrl),
            fullBodyPhoto: getFileUrl(downloadingCv.fullBodyPhotoUrl || downloadingCv.candidate.fullBodyPhotoUrl)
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

        const candidateId = downloadingCv.candidate?.id || downloadingCv.candidateId || downloadingCv.id;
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

  // Bulk ZIP CV download handler
  const requestBulkDownload = (format: 'pdf' | 'jpg' | 'doc') => {
    if (selectedIds.length === 0) return;
    setDownloadAllOpen(false);
    const first = allCandidates.find(c => c.id === selectedIds[0]);
    const candidateName = selectedIds.length === 1 && first
      ? `${first?.passportData?.givenNames || ''} ${first?.passportData?.surname || ''}`.trim()
      : undefined;
    setPendingDownload({
      mode: 'bulk',
      format,
      candidateCount: selectedIds.length,
      candidateName,
    });
  };

  const handleBulkDownload = async (format: 'pdf' | 'jpg' | 'doc', includeVideo = false) => {
    if (selectedIds.length === 0) return;

    if (selectedIds.length === 1) {
      setDownloadAllOpen(false);
      const singleId = selectedIds[0];
      const localCand = allCandidates.find(c => c.id === singleId);
      let fullCand: any = localCand;
      try {
        const res = await api(`/api/candidates/${singleId}`);
        if (res.ok) fullCand = await res.json();
      } catch {}
      if (fullCand) {
        const templateId = getNormalizedTemplateId(localCand || fullCand) || DEFAULT_CV_TEMPLATE_ID;
        setSelectedIds([]);
        startDownload({
          id: fullCand.id,
          candidateId: fullCand.id,
          templateId,
          facePhotoUrl: fullCand.facePhotoUrl,
          fullBodyPhotoUrl: fullCand.fullBodyPhotoUrl,
          candidate: fullCand,
        }, format, includeVideo);
        return;
      }
    }

    setIsDownloadingAll(true);
    setDownloadAllOpen(false);
    isCancelledRef.current = false;

    setDownloadTask({
      type: 'bulk',
      format,
      progress: 0,
      total: selectedIds.length,
      status: 'pending',
      message: 'Initializing bulk export...',
      candidateIds: selectedIds,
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
          body: JSON.stringify({ candidateIds: selectedIds, format, includeVideo })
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
        a.download = `Fit_Candidates_CVs_DOC.zip`;
        document.body.appendChild(a);
        a.click();
        setTimeout(() => { document.body.removeChild(a); window.URL.revokeObjectURL(url); }, 2000);
        setDownloadTask(prev => prev ? { ...prev, progress: selectedIds.length, status: 'complete', message: 'Download complete!' } : null);
      } else {
        // PDF and JPG format download via optimized client zipping
        setDownloadTask(prev => prev ? { ...prev, status: 'processing', message: 'Fetching candidate details in batch...' } : null);
        const batchRes = await api('/api/cv/candidates-batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ candidateIds: selectedIds })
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

            const safeName = getBulkCvFileName(candidate, TEMPLATES, DEFAULT_CV_TEMPLATE_ID);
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
        a.download = `Fit_Candidates_CVs_${format.toUpperCase()}.zip`;
        document.body.appendChild(a);
        a.click();
        setTimeout(() => { document.body.removeChild(a); window.URL.revokeObjectURL(url); }, 2000);
        setDownloadTask(prev => prev ? { ...prev, status: 'complete', message: 'Download complete!' } : null);

        // Update cvDownloaded status on server
        await api('/api/candidates/bulk-cv-downloaded', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ candidateIds: selectedIds, cvDownloaded: true }),
        });
      }

      // Local state updates
      mutate(prev => prev ? prev.map(c => selectedIds.includes(c.id) ? { ...c, cvDownloaded: true } : c) : prev);
      setSelectedIds([]);
    } catch (err: any) {
      console.error(err);
      if (isCancelledRef.current || err.message === 'Cancelled') {
        setDownloadTask(prev => prev ? { ...prev, status: 'cancelled', message: 'Download cancelled.' } : null);
      } else {
        showToast(err.message || 'Failed to download CVs', 'error', true);
        setDownloadTask(prev => prev ? { ...prev, status: 'failed', message: err.message || 'Download failed.' } : null);
      }
    } finally {
      setIsDownloadingAll(false);
      setRenderingCandidates([]);
      timerWorker.terminate();
    }
  };

  // Pagination Slice
  const totalPages = Math.ceil(filtered.length / ITEMS_PER_PAGE);
  const paginatedCandidates = useMemo(() => {
    const start = (currentPage - 1) * ITEMS_PER_PAGE;
    return filtered.slice(start, start + ITEMS_PER_PAGE);
  }, [filtered, currentPage]);

  return (
    <div className="space-y-6 animate-fade-in pb-20">
      {/* Hidden container for optimized bulk rendering */}
      <div style={{ position: 'fixed', top: -9999, left: -9999, width: '210mm', zIndex: -1 }}>
        {renderingCandidates.map(c => {
          const firstCv = c.generatedCVs?.[0];
          const rawTemplateId = firstCv ? (typeof firstCv === 'string' ? firstCv : firstCv.templateId) : DEFAULT_CV_TEMPLATE_ID;
          const templateId = rawTemplateId.replace('tmpl-', '').toLowerCase();
          const FolderTemplate = TEMPLATES.find(t => t.id === templateId)?.component || getTemplateComponent();

          return (
            <div key={c.id} id={`bulk-render-${c.id}`} style={{ width: '210mm', backgroundColor: '#ffffff' }}>
              <FolderTemplate
                candidate={makeSafeCandidate(c)}
                facePhoto={getFileUrl(c.facePhotoUrl || c.passportImageUrl)}
                fullBodyPhoto={getFileUrl(c.fullBodyPhotoUrl)}
              />
            </div>
          );
        })}
      </div>
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-text-primary flex items-center gap-3">
            <div className="p-2 rounded-xl bg-primary-50"><UserCheck size={22} className="text-primary" /></div>
            Fit Candidates
          </h1>
          <p className="text-text-secondary mt-1 ml-12">Candidates who are marked as Medically Fit</p>
        </div>

        {/* Total Fit Candidates Counter */}
        {!isLoading && (
          <div className="flex items-center gap-3 px-4 py-2.5 bg-primary-50 rounded-xl border border-primary-100 self-start md:self-auto">
            <div className="flex items-center gap-2">
              <span className="text-2xl font-black text-primary leading-none">{fitCandidates.length}</span>
              <div className="flex flex-col">
                <span className="text-[10px] font-bold uppercase tracking-wider text-primary/70 leading-none mb-0.5">Total</span>
                <span className="text-xs font-semibold text-primary leading-none">Fit Candidates</span>
              </div>
            </div>
            {filtered.length !== fitCandidates.length && (
              <div className="pl-3 border-l border-primary-200 flex items-center gap-1.5">
                <span className="text-lg font-black text-primary/80 leading-none">{filtered.length}</span>
                <span className="text-[10px] font-bold text-primary/70 uppercase tracking-wider">Showing</span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Filters Container */}
      <div className="bg-surface rounded-[2rem] border border-border/30 shadow-[0_8px_30px_rgb(0,0,0,0.02)] p-5 space-y-4">
        <div className="flex flex-col md:flex-row gap-4 items-center justify-between">
          <div className="w-full md:flex-1 md:max-w-md">
            <Input placeholder="Search by name, passport, or ID..." value={searchQuery} onChange={e => setSearchQuery(e.target.value)} />
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0 w-full md:w-auto">
            {/* Visa Status Filter Tabs */}
            <div className="bg-gray-100 p-1.5 rounded-2xl flex items-center gap-1 shadow-inner">
              <button
                type="button"
                onClick={() => setVisaFilter('pending')}
                className={cn(
                  "px-4 py-2.5 rounded-xl text-xs font-black transition-all uppercase tracking-widest cursor-pointer",
                  visaFilter === 'pending'
                    ? "bg-white text-text-primary shadow-md"
                    : "text-text-tertiary hover:bg-white/50"
                )}
              >
                Available
              </button>
              <button
                type="button"
                onClick={() => setVisaFilter('visa-selected')}
                className={cn(
                  "px-4 py-2.5 rounded-xl text-xs font-black transition-all uppercase tracking-widest cursor-pointer",
                  visaFilter === 'visa-selected'
                    ? "bg-white text-text-primary shadow-md"
                    : "text-text-tertiary hover:bg-white/50"
                )}
              >
                Visa Selected
              </button>
            </div>
          </div>
        </div>

        <div className="flex flex-col lg:flex-row gap-3 items-center justify-between border-t border-border pt-4">
          <div className="flex flex-wrap w-full lg:w-auto items-center gap-3">
            <div className="w-full sm:w-44">
              <Select
                placeholder="All Religions"
                value={religionFilter}
                onChange={setReligionFilter}
                options={[
                  { value: '', label: 'All Religions' },
                  { value: 'muslim', label: 'Muslim' },
                  { value: 'non-muslim', label: 'Non-Muslim' }
                ]}
              />
            </div>
            <div className="w-full sm:w-44">
              <Select
                placeholder="All Experience"
                value={experienceFilter}
                onChange={setExperienceFilter}
                options={[
                  { value: '', label: 'All Experience' },
                  { value: 'experienced', label: 'Experienced' },
                  { value: 'new', label: 'New / No Experience' }
                ]}
              />
            </div>
            <div className="w-full sm:w-44">
              <Select
                placeholder="All Candidates"
                value={flaggedFilter}
                onChange={setFlaggedFilter}
                options={[
                  { value: '', label: 'All Candidates' },
                  { value: 'flagged', label: 'Flagged Only' },
                  { value: 'unflagged', label: 'Unflagged Only' }
                ]}
              />
            </div>
            <div className="w-full sm:w-48">
              <Select
                placeholder="All Countries"
                value={countryFilter}
                onChange={setCountryFilter}
                options={countryOptions}
                searchable={true}
              />
            </div>
          </div>

          {(searchQuery || religionFilter || experienceFilter || flaggedFilter !== 'unflagged' || countryFilter || agencyFilter !== 'all') && (
            <button
              onClick={() => { setSearchQuery(''); setReligionFilter(''); setExperienceFilter(''); setFlaggedFilter('unflagged'); setCountryFilter(''); setAgencyFilter('all'); }}
              className="w-full lg:w-auto px-4 py-2.5 rounded-xl text-[10px] font-black text-red-500 uppercase tracking-widest hover:bg-red-50 transition-colors flex items-center justify-center gap-2 border border-red-200 cursor-pointer shrink-0"
            >
              <Trash2 size={12} /> Clear All Filters
            </button>
          )}
        </div>

        {/* Agency Template Filter Tabs Bar */}
        <div className="border-t border-border pt-4">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
            <span className="text-xs font-bold text-text-tertiary uppercase tracking-wider mr-2 hidden md:inline-block">Agency CV:</span>
            {AGENCIES.map(agency => {
              const isActive = agencyFilter === agency.id;
              return (
                <button
                  key={agency.id}
                  onClick={() => setAgencyFilter(agency.id)}
                  className={cn(
                    "px-4 py-2 text-xs font-bold rounded-xl transition-all whitespace-nowrap cursor-pointer border",
                    isActive
                      ? "bg-primary text-white border-primary shadow-sm"
                      : "bg-surface text-text-secondary border-border hover:bg-gray-50/50 hover:text-text-primary"
                  )}
                >
                  {agency.name}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Main Table Card Container */}
      <div className="bg-surface rounded-[2rem] border border-border/30 shadow-[0_8px_30px_rgb(0,0,0,0.02)] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-gray-50/50 border-b border-border/30 text-[10px] uppercase tracking-wider font-bold text-text-tertiary/90">
                <th className="px-6 py-4 w-12 text-center">
                  <input
                    type="checkbox"
                    className="w-4 h-4 rounded border-border text-primary focus:ring-primary accent-primary cursor-pointer"
                    checked={filtered.length > 0 && filtered.every(c => selectedIds.includes(c.id))}
                    onChange={handleSelectAll}
                  />
                </th>
                <th className="px-6 py-4 font-semibold">Shelf ID</th>
                <th className="px-6 py-4 font-semibold">Candidate</th>
                <th className="px-6 py-4 font-semibold">Passport No.</th>
                <th className="px-6 py-4 font-semibold">Medical Status</th>
                <th className="px-6 py-4 font-semibold hidden xl:table-cell">Active Template</th>
                {flaggedFilter === 'flagged' && (
                  <>
                    <th className="px-6 py-4 font-semibold text-center">Date Flagged</th>
                    <th className="px-6 py-4 font-semibold text-center">Days Flagged</th>
                  </>
                )}
                <th className="px-6 py-4 font-semibold text-center w-24">Preview</th>
                <th className="px-6 py-4 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/20">
              {isLoading ? (
                <tr>
                  <td colSpan={7} className="px-6 py-12 text-center">
                    <div className="flex flex-col items-center gap-3">
                      <Loader2 size={32} className="text-primary animate-spin" />
                      <p className="text-sm font-medium text-text-tertiary">Loading candidates...</p>
                    </div>
                  </td>
                </tr>
              ) : paginatedCandidates.length > 0 ? (
                paginatedCandidates.map(c => {
                  const activeTmpl = getNormalizedTemplateId(c);
                  return (
                    <tr key={c.id} className="hover:bg-gray-50/30 transition-colors">
                      <td className="px-6 py-4 text-center">
                        <input
                          type="checkbox"
                          className="w-4 h-4 rounded border-border text-primary focus:ring-primary accent-primary cursor-pointer"
                          checked={selectedIds.includes(c.id)}
                          onChange={(e) => handleSelect(c.id, e.target.checked)}
                        />
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap">
                        <span className="px-2.5 py-1 bg-gray-100 text-gray-700 rounded-lg text-xs font-mono font-bold inline-block border border-gray-200/60 shadow-sm">
                          {c.shelfId || 'UNASSIGNED'}
                        </span>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap">
                        <div className="flex items-center gap-3">
                          <div className="w-10 h-10 rounded-full bg-emerald-50 flex items-center justify-center shrink-0 border border-emerald-100">
                            <span className="text-emerald-600 font-bold text-sm">
                              {c.passportData?.givenNames?.charAt(0) ?? "?"}{c.passportData?.surname?.charAt(0) ?? "?"}
                            </span>
                          </div>
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-text-primary text-sm">
                                {c.passportData?.givenNames} {c.passportData?.surname}
                              </span>
                              {c.isFlagged && (
                                <Flag size={14} className="text-red-500 fill-red-500 animate-pulse" />
                              )}
                            </div>
                            <span className="text-xs text-text-tertiary hidden sm:block">{c.personalInfo?.phone || "No Phone"}</span>
                          </div>
                        </div>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-text-primary">
                        {c.passportData?.passportNumber ?? ""}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-full bg-emerald-50 text-emerald-700 border border-emerald-100">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                          Fit
                        </span>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap hidden xl:table-cell">
                        {activeTmpl ? (
                          <span className="px-2.5 py-1 text-[10px] uppercase font-bold bg-blue-50 text-blue-700 border border-blue-100 rounded-lg">
                            {activeTmpl}
                          </span>
                        ) : (
                          <span className="text-xs text-text-tertiary">No Template</span>
                        )}
                      </td>
                      {flaggedFilter === 'flagged' && (() => {
                        const targetDate = c.flaggedAt ? new Date(c.flaggedAt) : null;
                        let daysAgoText = '-';
                        if (targetDate) {
                          const now = new Date();
                          now.setHours(0, 0, 0, 0);
                          const selected = new Date(targetDate);
                          selected.setHours(0, 0, 0, 0);
                          const diffTime = now.getTime() - selected.getTime();
                          const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));
                          if (diffDays <= 0) daysAgoText = 'Today';
                          else if (diffDays === 1) daysAgoText = '1 day ago';
                          else daysAgoText = `${diffDays} days ago`;
                        }
                        return (
                          <>
                            <td className="px-6 py-4 whitespace-nowrap text-center text-sm font-medium text-text-secondary">
                              {targetDate ? targetDate.toLocaleDateString() : '-'}
                            </td>
                            <td className="px-6 py-4 whitespace-nowrap text-center text-sm font-medium">
                              {targetDate ? (
                                <span className="inline-flex items-center px-2 py-1 bg-red-50 text-red-700 border border-red-100 rounded-md text-xs font-semibold">
                                  {daysAgoText}
                                </span>
                              ) : '-'}
                            </td>
                          </>
                        );
                      })()}
                      <td className="px-6 py-4 whitespace-nowrap text-center">
                        <button
                          onClick={() => handleOpenCV(c)}
                          className="p-1.5 text-text-tertiary hover:text-primary hover:bg-gray-50 rounded-lg transition-colors border border-border/30 inline-flex items-center justify-center cursor-pointer"
                          title="Preview CV"
                        >
                          <Eye size={16} />
                        </button>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium">
                        <div className="relative inline-block" ref={openMenuId === c.id ? menuRef : null}>
                          <button
                            onClick={(e) => {
                              const isOpen = openMenuId === c.id;
                              if (isOpen) {
                                setOpenMenuId(null);
                                setMenuCoords(null);
                              } else {
                                const rect = e.currentTarget.getBoundingClientRect();
                                setMenuCoords({
                                  top: rect.bottom + 4,
                                  left: Math.max(16, rect.right - 208)
                                });
                                setOpenMenuId(c.id);
                              }
                            }}
                            className="text-text-tertiary hover:text-primary transition-colors p-1.5 rounded-lg hover:bg-gray-100"
                          >
                            <MoreVertical size={16} />
                          </button>
                          {openMenuId === c.id && menuCoords && typeof window !== 'undefined' && createPortal(
                            <div
                              ref={dropdownRef}
                              className="fixed w-52 bg-white border border-border rounded-xl shadow-2xl z-[9999] py-1 animate-fade-in text-left"
                              style={{
                                top: menuCoords.top,
                                left: menuCoords.left,
                              }}
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                onClick={() => { setOpenMenuId(null); setMenuCoords(null); setChangeTarget(c); }}
                                className="w-full flex items-center gap-3 px-4 py-2.5 text-sm hover:bg-gray-50 transition-colors text-left text-text-primary font-semibold cursor-pointer"
                              >
                                <LayoutTemplate size={16} className="text-text-secondary" />
                                <span>Change Template</span>
                              </button>

                              <button
                                onClick={() => { setOpenMenuId(null); setMenuCoords(null); toggleFlag(c.id, c.isFlagged || false); }}
                                className="w-full flex items-center gap-3 px-4 py-2.5 text-sm hover:bg-gray-50 transition-colors text-left text-text-primary font-semibold cursor-pointer"
                              >
                                <Flag size={16} className={cn("text-text-secondary", c.isFlagged && "text-red-500 fill-red-500")} />
                                <span>{c.isFlagged ? 'Unflag Candidate' : 'Flag Candidate'}</span>
                              </button>

                              {c.cvDownloaded && (
                                <button
                                  onClick={() => { setOpenMenuId(null); setMenuCoords(null); markAsCvAvailable(c.id); }}
                                  className="w-full flex items-center gap-3 px-4 py-2.5 text-sm hover:bg-gray-50 transition-colors text-left text-emerald-600 font-semibold cursor-pointer"
                                >
                                  <CheckCircle size={16} className="text-emerald-600" />
                                  <span>Mark as CV Available</span>
                                </button>
                              )}

                              <div className="border-t border-border/60 my-1" />

                              <button
                                onClick={() => { setOpenMenuId(null); setMenuCoords(null); deleteCandidate(c.id); }}
                                className="w-full flex items-center gap-3 px-4 py-2.5 text-sm hover:bg-red-50 transition-colors text-left text-red-600 font-semibold cursor-pointer"
                              >
                                <Trash2 size={16} />
                                <span>Delete</span>
                              </button>
                            </div>,
                            document.body
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={7} className="px-6 py-12 text-center text-text-tertiary text-sm">
                    No fit candidates found matching the filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Pagination component */}
      {!isLoading && totalPages > 1 && (
        <div className="flex items-center justify-center gap-2 py-4">
          <button
            onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
            disabled={currentPage === 1}
            className="w-9 h-9 flex items-center justify-center rounded-xl border border-border text-text-secondary hover:bg-primary hover:text-white hover:border-primary disabled:opacity-30 disabled:cursor-not-allowed transition-all font-bold cursor-pointer"
          >
            ‹
          </button>

          {Array.from({ length: totalPages }, (_, i) => i + 1).map(page => {
            if (page === 1 || page === totalPages || Math.abs(page - currentPage) <= 1) {
              return (
                <button
                  key={page}
                  onClick={() => setCurrentPage(page)}
                  className={`w-9 h-9 flex items-center justify-center rounded-xl text-sm font-bold transition-all border cursor-pointer ${page === currentPage
                      ? 'bg-primary text-white border-primary shadow-md'
                      : 'border-border text-text-secondary hover:bg-primary/10 hover:border-primary/30'
                    }`}
                >
                  {page}
                </button>
              );
            }
            if (page === currentPage - 2 || page === currentPage + 2) {
              return <span key={page} className="text-text-tertiary px-1 font-bold">…</span>;
            }
            return null;
          })}

          <button
            onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
            disabled={currentPage === totalPages}
            className="w-9 h-9 flex items-center justify-center rounded-xl border border-border text-text-secondary hover:bg-primary hover:text-white hover:border-primary disabled:opacity-30 disabled:cursor-not-allowed transition-all font-bold cursor-pointer"
          >
            ›
          </button>
        </div>
      )}

      {/* Floating Bulk Action Bar */}
      {selectedIds.length > 0 && (
        <div className="fixed bottom-8 left-1/2 -translate-x-1/2 z-40 bg-surface/90 backdrop-blur-md border border-border/80 rounded-2xl shadow-2xl px-6 py-4 flex items-center gap-4 animate-in slide-in-from-bottom-6 duration-300">
          <span className="text-sm font-bold text-text-primary">
            {selectedIds.length} Selected
          </span>
          <div className="h-6 w-px bg-border" />

          {/* Change template bulk */}
          <button
            onClick={() => setChangeTarget('bulk')}
            className="px-4 py-2.5 bg-white border border-border text-text-primary hover:bg-gray-50 text-xs font-bold rounded-xl flex items-center gap-2 shadow-sm transition-all cursor-pointer"
          >
            <LayoutTemplate size={14} className="text-primary" />
            Change Template
          </button>



          <div className="relative">
            <button
              onClick={() => setDownloadAllOpen(prev => !prev)}
              disabled={isDownloadingAll}
              className="px-5 py-2.5 bg-primary text-white text-xs font-bold rounded-xl hover:bg-primary-dark transition-all flex items-center gap-2 shadow-md disabled:opacity-50 cursor-pointer"
            >
              {isDownloadingAll ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Download size={14} />
              )}
              Download CVs
              <ChevronDown size={12} className={`transition-transform duration-200 ${downloadAllOpen ? 'rotate-180' : ''}`} />
            </button>

            {downloadAllOpen && (
              <div className="absolute bottom-full right-0 mb-2 w-48 bg-white border border-border rounded-xl shadow-xl overflow-hidden z-50 animate-in fade-in slide-in-from-bottom-2">
                <button
                  onClick={() => requestBulkDownload('pdf')}
                  className="w-full flex items-center gap-2 px-4 py-3 text-xs text-text-primary hover:bg-surface transition-colors font-semibold cursor-pointer text-left"
                >
                  <FileDown size={14} className="text-red-500" /> As PDF
                </button>
                <button
                  onClick={() => requestBulkDownload('jpg')}
                  className="w-full flex items-center gap-2 px-4 py-3 text-xs text-text-primary hover:bg-surface transition-colors border-t border-border font-semibold cursor-pointer text-left"
                >
                  <ImageIcon size={14} className="text-emerald-500" /> As JPG
                </button>
                <button
                  onClick={() => requestBulkDownload('doc')}
                  className="w-full flex items-center gap-2 px-4 py-3 text-xs text-text-primary hover:bg-surface transition-colors border-t border-border font-semibold cursor-pointer text-left"
                >
                  <FileText size={14} className="text-blue-500" /> As DOCX
                </button>
              </div>
            )}
          </div>

          <button
            onClick={() => setSelectedIds([])}
            className="px-4 py-2.5 bg-gray-100 text-text-secondary text-xs font-bold rounded-xl hover:bg-gray-200 transition-all cursor-pointer"
          >
            Deselect
          </button>
        </div>
      )}

      {/* Hidden full-resolution CV render for download capture */}
      {downloadingCv && (() => {
        const DlTemplate = TEMPLATES.find(t => t.id === downloadingCv.templateId)?.component || getTemplateComponent();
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

      {/* Preview CV Modal */}
      {previewCv && (
        <CVPreviewModal
          candidate={previewCv.candidate}
          templateId={previewCv.templateId}
          facePhotoUrl={previewCv.facePhotoUrl}
          fullBodyPhotoUrl={previewCv.fullBodyPhotoUrl}
          onClose={() => setPreviewCv(null)}
          headerActions={
            <div className="flex items-center gap-1 bg-black/60 p-1.5 rounded-xl backdrop-blur-md">
              <button
                type="button"
                onClick={() => requestSingleDownload(previewCv, 'pdf')}
                disabled={isDownloading}
                className="text-xs font-semibold text-white flex items-center gap-1 hover:bg-white/20 px-2.5 py-1.5 rounded-lg disabled:opacity-50 cursor-pointer"
              >
                <FileDown size={14} className="text-red-400" /> PDF
              </button>
              <span className="text-white/30 font-light">|</span>
              <button
                type="button"
                onClick={() => requestSingleDownload(previewCv, 'jpg')}
                disabled={isDownloading}
                className="text-xs font-semibold text-white flex items-center gap-1 hover:bg-white/20 px-2.5 py-1.5 rounded-lg disabled:opacity-50 cursor-pointer"
              >
                <ImageIcon size={14} className="text-emerald-400" /> JPG
              </button>
              <span className="text-white/30 font-light">|</span>
              <button
                type="button"
                onClick={() => requestSingleDownload(previewCv, 'doc')}
                disabled={isDownloading}
                className="text-xs font-semibold text-white flex items-center gap-1 hover:bg-white/20 px-2.5 py-1.5 rounded-lg disabled:opacity-50 cursor-pointer"
              >
                <FileText size={14} className="text-blue-400" /> DOCX
              </button>
            </div>
          }
        />
      )}

      {/* Change Template Modal */}
      {changeTarget && (() => {
        return (
          <ChangeTemplateModal
            candidate={changeTarget === 'bulk' ? { passportData: { givenNames: 'Selected', surname: 'Candidates' } } : changeTarget}
            currentTemplateId={changeTarget === 'bulk' ? '' : (getNormalizedTemplateId(changeTarget) || '')}
            onChange={handleConfirmChange}
            onClose={() => setChangeTarget(null)}
            isLoading={actionLoading}
            templates={getTemplatesForAgency(getUserMajorAgency(session?.user))}
          />
        );
      })()}

      {/* Preview Loading Spinner */}
      {isPreviewLoading && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 backdrop-blur-[2px]">
          <div className="bg-white rounded-2xl p-6 shadow-2xl flex flex-col items-center gap-3">
            <Loader2 size={32} className="text-primary animate-spin" />
            <p className="text-xs font-bold text-text-secondary uppercase tracking-widest">Fetching CV Details...</p>
          </div>
        </div>
      )}

      {/* Toast Alert */}
      {toast && <Toast msg={toast.msg} type={toast.type} />}

      {/* CV Download Progress Panel */}
      {downloadTask && (
        <div className="fixed bottom-6 right-6 z-[120] w-80 bg-white/95 backdrop-blur-md rounded-2xl shadow-2xl border border-gray-100 p-4.5 animate-in slide-in-from-bottom-5 duration-300">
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
                    handleBulkDownload(downloadTask.format, downloadTask.includeVideo ?? false);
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
            handleBulkDownload(req.format, includeVideo);
          }
        }}
      />
    </div>
  );
}

// ── Change-Template Modal ─────────────────────────────────────────────────────
function ChangeTemplateModal({
  candidate,
  currentTemplateId,
  onChange,
  onClose,
  isLoading,
  templates,
}: {
  candidate: any;
  currentTemplateId: string;
  onChange: (newTemplateId: string) => void;
  onClose: () => void;
  isLoading: boolean;
  templates: any[];
}) {
  const TEMPLATES = templates;
  const [selected, setSelected] = useState<string | null>(null);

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
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm animate-fade-in" onClick={onClose}>
      <div
        className="bg-white rounded-[2rem] shadow-2xl w-full max-w-4xl max-h-[85vh] overflow-hidden flex flex-col scale-in"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-5 border-b border-border bg-gray-50">
          <div>
            <h2 className="text-lg font-bold text-text-primary">Change CV Template</h2>
            <p className="text-xs text-text-secondary mt-0.5">
              Select a new design layout for <strong>{candidate.passportData?.givenNames} {candidate.passportData?.surname}</strong>
            </p>
          </div>
          <button onClick={onClose} className="p-2 rounded-lg hover:bg-gray-200 transition-colors text-text-tertiary hover:text-text-primary">
            <X size={20} />
          </button>
        </div>

        {/* Template Grid */}
        <div className="flex-1 overflow-y-auto p-6 bg-gray-50/30">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            {TEMPLATES.map(template => {
              const TC = template.component;
              const isSelected = selected === template.id;
              const isCurrent = template.id === currentTemplateId;

              return (
                <button
                  key={template.id}
                  onClick={() => setSelected(template.id)}
                  disabled={isCurrent}
                  className={cn(
                    'relative rounded-2xl border-2 overflow-hidden transition-all text-left flex flex-col cursor-pointer bg-white group',
                    isCurrent && 'opacity-65 cursor-not-allowed border-gray-200 bg-gray-50',
                    isSelected
                      ? 'border-primary shadow-lg shadow-primary/10 scale-[1.02]'
                      : 'border-border/60 hover:border-primary/40'
                  )}
                >
                  <div className="h-44 bg-gray-100 overflow-hidden relative border-b border-border/40 shrink-0">
                    <div className="origin-top-left scale-[0.22] w-[800px] absolute top-0 left-0 pointer-events-none">
                      <TC
                        candidate={candidate.id ? candidate : {
                          passportData: { givenNames: 'FIRSTNAME', surname: 'LASTNAME', passportNumber: 'AB123456', nationality: 'NATIONALITY', gender: 'F', placeOfBirth: 'BIRTHPLACE', dateOfBirth: '1995-01-01', dateOfIssue: '2020-01-01', dateOfExpiry: '2030-01-01', issuingCountry: 'COUNTRY' },
                          personalInfo: { idNumber: '1234567890', job: 'HOUSEMAID', maritalStatus: 'Single', numberOfChildren: 0, religion: 'Christian', phone: '0501234567', languages: ['English', 'Somali'], workExperience: [], skills: [] }
                        }}
                        facePhoto="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"
                        fullBodyPhoto="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"
                      />
                    </div>
                    {isSelected && (
                      <div className="absolute top-2 right-2 w-6 h-6 bg-primary rounded-full flex items-center justify-center shadow z-10">
                        <Check size={12} className="text-white" strokeWidth={3} />
                      </div>
                    )}
                    {isCurrent && (
                      <div className="absolute inset-0 bg-white/70 flex items-center justify-center z-10">
                        <span className="bg-gray-800 text-white text-[10px] font-bold px-2 py-1 rounded-md uppercase tracking-wider">Active</span>
                      </div>
                    )}
                  </div>
                  <div className="px-3 py-2 flex items-center gap-2 mt-auto">
                    <span className={cn('w-2 h-2 rounded-full shrink-0', template.color)} />
                    <span className="text-xs font-bold text-text-primary truncate">{template.name}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-border bg-gray-50">
          <button onClick={onClose} className="px-4 py-2 rounded-xl text-sm font-medium text-text-secondary hover:bg-gray-100 transition-colors border border-border">
            Cancel
          </button>
          <button
            onClick={() => selected && onChange(selected)}
            disabled={!selected || isLoading}
            className="flex items-center gap-2 px-6 py-2.5 bg-primary text-white text-sm font-bold hover:bg-primary-dark transition-colors disabled:opacity-50 rounded-xl cursor-pointer shadow-md hover:shadow-lg"
          >
            {isLoading ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <LayoutTemplate size={16} />
            )}
            {isLoading ? 'Changing…' : 'Change Template'}
          </button>
        </div>
      </div>
    </div>
  );
}

// Toast Component
function Toast({ msg, type }: { msg: string; type: 'success' | 'error' }) {
  return (
    <div className="fixed bottom-6 right-6 z-[100] animate-in fade-in slide-in-from-bottom-3">
      <div className={cn(
        "flex items-center gap-3 px-5 py-3 rounded-xl shadow-2xl text-white text-sm font-medium",
        type === 'success' ? 'bg-gray-900' : 'bg-red-600'
      )}>
        {type === 'success' ? <CheckCircle size={16} /> : <AlertCircle size={16} />}
        {msg}
      </div>
    </div>
  );
}
