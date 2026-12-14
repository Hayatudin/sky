'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { 
  Search, 
  RotateCcw, 
  Download, 
  Eye, 
  Check, 
  X, 
  Calendar, 
  Loader2, 
  Building, 
  User, 
  Phone, 
  Mail, 
  MapPin, 
  Briefcase, 
  GraduationCap, 
  Heart, 
  Globe, 
  FileText, 
  ChevronDown,
  Info,
  Clock,
  Video,
  FileCheck,
  Image as ImageIcon
} from 'lucide-react';
import { api } from '@/lib/api';
import { getFileUrl, getDownloadUrl, cleanLabourId, cn } from '@/lib/utils';
import { Candidate } from '@/types';
import { useSession } from '@/lib/auth-client';

import { getTemplatesForAgency, getTemplateOptionsForAgency, getUserMajorAgency, CV_TEMPLATE_NAMES, getTemplateComponent, resolveCandidateOfficeId, resolveCandidateOfficeName } from '@/lib/cv-templates';
import { queryClient } from '@/lib/queryClient';
import { makeSafeCandidate } from '@/components/cv/CVTemplateRenderer';
import DownloadOptionModal from '@/components/cv/DownloadOptionModal';
import { downloadCvAndVideo, fetchCandidateVideoBlob } from '@/lib/cv-download';

const AGENCY_MAP: Record<string, string> = CV_TEMPLATE_NAMES;

// Simplified candidate data structure from agency endpoint
interface AgencyCandidate {
  id: string;
  givenNames: string;
  surname: string;
  passportNumber: string;
  embassyIssue: string;
  cocStatus: string;
  medicalStatus: string;
  tasheerStatus: string;
  wakalaStatus: string;
  qrCodeStatus: string;
  selectedType: string;
  travelDate: string | null;
  agencyStatus: string;
  latestCVTemplate: string | null;
  broker: { name: string } | null;
  agency?: string | null;
  religion?: string | null;
  job?: string | null;
  dateOfBirth?: string | null;
  city?: string | null;
  visaDate?: string | null;
  registeredAt?: string | null;
  labourId?: string | null;
  flightStatus?: string | null;
  lmisStatus?: string | null;
  embassyStatus?: string | null;
  sponsorName?: string | null;
  destination?: string | null;
  deployedDate?: string | null;
  visaOrContractNumber?: string | null;
}

const getCandidateAgencyName = (c: AgencyCandidate) => {
  return resolveCandidateOfficeName(c);
};

const formatToMDY = (dateStr: string | null | undefined) => {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return '—';
  return `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`;
};

const getVisiblePages = (current: number, total: number) => {
  if (total <= 5) return Array.from({ length: total }, (_, i) => i + 1);
  if (current <= 3) return [1, 2, 3, 4, '...', total];
  if (current >= total - 2) return [1, '...', total - 3, total - 2, total - 1, total];
  return [1, '...', current - 1, current, current + 1, '...', total];
};

export default function AgencyContractsPage() {
  const { data: session } = useSession();
  const userAgency = getUserMajorAgency(session?.user);
  const isFenero = userAgency?.toLowerCase().includes('fenero');
  const TEMPLATES = getTemplatesForAgency(userAgency);
  const AGENCIES = [
    { id: 'all', name: 'All Agencies' },
    ...getTemplateOptionsForAgency(userAgency),
  ];

  const [candidates, setCandidates] = useState<AgencyCandidate[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [currentPage, setCurrentPage] = useState(1);
  const ITEMS_PER_PAGE = 10;

  // Search and Filter States
  const [searchQuery, setSearchQuery] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [activeTab, setActiveTab] = useState<string>('All');
  const [openDropdownId, setOpenDropdownId] = useState<string | null>(null);
  const [editingSponsorId, setEditingSponsorId] = useState<string | null>(null);
  const [sponsorInputVal, setSponsorInputVal] = useState<string>('');
  const [editingDestinationId, setEditingDestinationId] = useState<string | null>(null);
  const [destinationInputVal, setDestinationInputVal] = useState<string>('');
  const [editingLabourId, setEditingLabourId] = useState<string | null>(null);
  const [labourIdInputVal, setLabourIdInputVal] = useState<string>('');
  const [dropdownCoords, setDropdownCoords] = useState<{
    top: number;
    left: number;
    width: number;
    alignUp: boolean;
  } | null>(null);

  const toggleDropdown = (dropdownType: string, candidateId: string, e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    const id = `${dropdownType}-${candidateId}`;
    if (openDropdownId === id) {
      setOpenDropdownId(null);
      setDropdownCoords(null);
    } else {
      const rect = e.currentTarget.getBoundingClientRect();
      let estimatedHeight = 160;
      if (dropdownType === 'status') estimatedHeight = 240;
      if (dropdownType === 'embassy') estimatedHeight = 160;
      if (dropdownType === 'lmis') estimatedHeight = 200;
      if (dropdownType === 'coc') estimatedHeight = 200;
      if (dropdownType === 'office') estimatedHeight = 200;
      
      const spaceBelow = window.innerHeight - rect.bottom;
      const alignUp = spaceBelow < estimatedHeight && rect.top > estimatedHeight;
      
      setDropdownCoords({
        top: alignUp ? rect.top : rect.bottom,
        left: rect.left + rect.width / 2,
        width: Math.max(rect.width, dropdownType === 'status' || dropdownType === 'embassy' || dropdownType === 'office' ? 176 : 144),
        alignUp
      });
      setOpenDropdownId(id);
    }
  };

  const userRole = ((session?.user as any)?.role ?? 'user') as string;
  const isSuperAdmin = userRole === 'super_admin';
  const [selectedAgency, setSelectedAgency] = useState<string>('all');

  // Agency Filter States
  const [filterReligion, setFilterReligion] = useState<string>('all');
  const [filterJob, setFilterJob] = useState<string>('all');
  const [filterMinAge, setFilterMinAge] = useState<string>('');
  const [filterMaxAge, setFilterMaxAge] = useState<string>('');

  // Dynamically compute unique jobs and religions from candidates list
  const uniqueJobs = useMemo(() => {
    const jobs = new Set<string>();
    candidates.forEach(c => {
      if (c.job) jobs.add(c.job.trim());
    });
    return Array.from(jobs).sort();
  }, [candidates]);

  const uniqueReligions = useMemo(() => {
    const religions = new Set<string>();
    candidates.forEach(c => {
      if (c.religion) religions.add(c.religion.trim());
    });
    return Array.from(religions).sort();
  }, [candidates]);

  // Helper to calculate candidate age
  const getAge = (dateOfBirthStr: string | null | undefined): number | null => {
    if (!dateOfBirthStr) return null;
    const dob = new Date(dateOfBirthStr);
    if (isNaN(dob.getTime())) return null;
    const today = new Date();
    let age = today.getFullYear() - dob.getFullYear();
    const m = today.getMonth() - dob.getMonth();
    if (m < 0 || (m === 0 && today.getDate() < dob.getDate())) {
      age--;
    }
    return age;
  };

  // Detail Modal States
  const [selectedCandidateId, setSelectedCandidateId] = useState<string | null>(null);
  const [candidateDetails, setCandidateDetails] = useState<Candidate | null>(null);
  const [loadingDetails, setLoadingDetails] = useState(false);
  const [activeDetailTab, setActiveDetailTab] = useState<'profile' | 'passport' | 'documents'>('profile');
  const [viewDocUrl, setViewDocUrl] = useState<string | null>(null);

  // Updating tracking states
  const [updatingField, setUpdatingField] = useState<{ candidateId: string; fieldName: string } | null>(null);

  // References for dropdowns and click-outside tracking
  const dropdownRef = useRef<HTMLDivElement>(null);

  // CV Preview States
  const [previewCv, setPreviewCv] = useState<{ candidate: Candidate; templateId: string } | null>(null);
  const [loadingCvId, setLoadingCvId] = useState<string | null>(null);
  const [isDownloading, setIsDownloading] = useState(false);
  const [pendingDownload, setPendingDownload] = useState<{
    format: 'pdf' | 'jpg' | 'doc';
    candidateName?: string;
  } | null>(null);
  const cvRenderRef = useRef<HTMLDivElement>(null);

  const handlePreviewCV = async (id: string, templateId: string) => {
    setLoadingCvId(id);
    try {
      const res = await api(`/api/candidates/${id}`);
      if (!res.ok) throw new Error('Failed to fetch candidate details');
      const details = await res.json();
      setPreviewCv({
        candidate: details,
        templateId: templateId.replace('tmpl-', '').toLowerCase()
      });
    } catch (err) {
      console.error(err);
      alert('Failed to retrieve candidate details for CV preview.');
    } finally {
      setLoadingCvId(null);
    }
  };

  const requestSingleDownload = (format: 'pdf' | 'jpg' | 'doc') => {
    if (!previewCv) return;
    const candidateName = `${previewCv.candidate?.passportData?.givenNames || ''} ${previewCv.candidate?.passportData?.surname || ''}`.trim();
    setPendingDownload({ format, candidateName });
  };

  const handleDownloadCV = async (format: 'pdf' | 'jpg' | 'doc', includeVideo = false) => {
    if (!previewCv || !cvRenderRef.current) return;
    const el = cvRenderRef.current;
    setIsDownloading(true);
    try {
      const videoPromise = includeVideo
        ? fetchCandidateVideoBlob(previewCv.candidate, true)
        : Promise.resolve(null);
      const htmlToImage = await import('html-to-image');
      const pNo = previewCv.candidate.passportData?.passportNumber || 'CV';
      const givenNames = previewCv.candidate.passportData?.givenNames || '';
      const surname = previewCv.candidate.passportData?.surname || '';
      const namePart = `${givenNames}_${surname}`.trim().replace(/\s+/g, '_');
      const safeName = `${namePart}_${previewCv.templateId.toUpperCase()}_${pNo}`.replace(/[^a-zA-Z0-9_]/g, '');

      if (format === 'doc') {
        const payload = {
          candidateId: previewCv.candidate.id,
          templateId: `tmpl-${previewCv.templateId}`,
          format: 'doc',
          deadline: previewCv.candidate.cvDeadline || new Date().toISOString().split('T')[0],
          facePhoto: getFileUrl(previewCv.candidate.facePhotoUrl || previewCv.candidate.passportImageUrl),
          fullBodyPhoto: getFileUrl(previewCv.candidate.fullBodyPhotoUrl)
        };

        const response = await api('/api/cv/generate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });

        if (!response.ok) throw new Error('Failed to generate DOCX');
        const blob = await response.blob();
        await downloadCvAndVideo(previewCv.candidate, blob, safeName, 'docx', { includeVideo, videoPromise });
      } else if (format === 'jpg') {
        const origH = el.style.height;
        const origO = el.style.overflow;
        el.style.height = 'auto';
        el.style.overflow = 'visible';
        
        const dataUrl = await htmlToImage.toJpeg(el, { 
          quality: 0.95, 
          backgroundColor: '#ffffff', 
          pixelRatio: 1.5,
          fontEmbedCSS: '',
          imagePlaceholder: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'
        });
        el.style.height = origH;
        el.style.overflow = origO;

        const res = await fetch(dataUrl);
        await downloadCvAndVideo(previewCv.candidate, await res.blob(), safeName, 'jpg', { includeVideo, videoPromise });
      } else {
        const { jsPDF } = await import('jspdf');
        const origH = el.style.height;
        const origO = el.style.overflow;
        el.style.height = 'auto';
        el.style.overflow = 'visible';

        const dataUrl = await htmlToImage.toJpeg(el, { 
          quality: 0.95, 
          backgroundColor: '#ffffff', 
          pixelRatio: 1.5,
          fontEmbedCSS: '',
          imagePlaceholder: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'
        });
        el.style.height = origH;
        el.style.overflow = origO;

        const pdf = new jsPDF('p', 'mm', 'a4');
        const pdfW = pdf.internal.pageSize.getWidth();
        const props = pdf.getImageProperties(dataUrl);
        const totalH = props.height / (props.width / pdfW);
        pdf.addImage(dataUrl, 'JPEG', 0, 0, pdfW, totalH);
        if (totalH > pdf.internal.pageSize.getHeight() + 10) {
          pdf.addPage();
          pdf.addImage(dataUrl, 'JPEG', 0, -297, pdfW, totalH);
        }
        await downloadCvAndVideo(previewCv.candidate, pdf.output('blob'), safeName, 'pdf', { includeVideo, videoPromise });
      }
    } catch (err) {
      console.error('Download failed:', err);
      alert('Failed to download CV file.');
    } finally {
      setIsDownloading(false);
    }
  };


  // Fetch candidates from /api/agency/candidates
  const fetchCandidates = async (agencyFilter?: string) => {
    setIsLoading(true);
    try {
      let url = '/api/agency/candidates';
      if (agencyFilter && agencyFilter !== 'all') {
        url += `?agency=${encodeURIComponent(agencyFilter)}`;
      }
      const res = await api(url);
      if (!res.ok) throw new Error('Failed to load agency candidates');
      const data = await res.json();
      setCandidates(Array.isArray(data) ? data : []);
      setError(null);
    } catch (err: any) {
      console.error(err);
      setError(err.message || 'Something went wrong while fetching data.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchCandidates(selectedAgency);

    const handleRefresh = () => {
      fetchCandidates(selectedAgency);
    };

    window.addEventListener('focus', handleRefresh);
    window.addEventListener('invoice-changed', handleRefresh);
    return () => {
      window.removeEventListener('focus', handleRefresh);
      window.removeEventListener('invoice-changed', handleRefresh);
    };
  }, [selectedAgency]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, activeTab, filterReligion, filterJob, filterMinAge, filterMaxAge, selectedAgency]);

  // Click outside listener for dropdowns
  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setOpenDropdownId(null);
        setDropdownCoords(null);
      }
    };
    const handleScroll = () => {
      setOpenDropdownId(null);
      setDropdownCoords(null);
    };
    document.addEventListener('mousedown', handleOutsideClick);
    window.addEventListener('scroll', handleScroll, true);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, []);

  // Update a candidate's status via PATCH /api/agency/candidates/:id
  const handleUpdateCandidate = async (id: string, updates: Partial<AgencyCandidate>) => {
    setOpenDropdownId(null);
    setDropdownCoords(null);
    const fieldName = Object.keys(updates)[0];
    setUpdatingField({ candidateId: id, fieldName });
    
    // Optimistic update local state
    const originalCandidates = [...candidates];
    setCandidates(prev => 
      prev.map(c => c.id === id ? {
        ...c,
        ...updates,
        ...(updates.agency !== undefined && c.latestCVTemplate ? { latestCVTemplate: updates.agency } : {})
      } : c)
    );
    if (candidateDetails && candidateDetails.id === id) {
      // also update details modal if open
      setCandidateDetails((prev: any) => {
        if (!prev) return null;
        if (fieldName === 'medicalStatus') {
          return {
            ...prev,
            personalInfo: { ...prev.personalInfo, medicalStatus: updates.medicalStatus }
          };
        }
        return { ...prev, ...updates };
      });
    }

    try {
      console.log('[API PATCH] Updating candidate ID:', id, 'with payload:', updates);
      const res = await api(`/api/agency/candidates/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updates),
      });

      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        const errMsg = errorData.message || errorData.error || `HTTP error ${res.status}`;
        throw new Error(errMsg);
      }
      
      // Update success - get fresh values
      const updatedData = await res.json();
      
      // Sync local state with exact DB response
      setCandidates(prev => 
        prev.map(c => c.id === id ? { 
          ...c, 
          embassyIssue: updatedData.embassyIssue ?? c.embassyIssue,
          cocStatus: updatedData.cocStatus ?? c.cocStatus,
          medicalStatus: updatedData.medicalStatus ?? c.medicalStatus,
          tasheerStatus: updatedData.tasheerStatus ?? c.tasheerStatus,
          wakalaStatus: updatedData.wakalaStatus ?? c.wakalaStatus,
          qrCodeStatus: updatedData.qrCodeStatus ?? c.qrCodeStatus,
          selectedType: updatedData.selectedType ?? c.selectedType,
          travelDate: updatedData.travelDate ? new Date(updatedData.travelDate).toISOString() : null,
          agencyStatus: updatedData.agencyStatus ?? c.agencyStatus,
          flightStatus: updatedData.flightStatus ?? c.flightStatus,
          lmisStatus: updatedData.lmisStatus ?? c.lmisStatus,
          embassyStatus: updatedData.embassyStatus ?? c.embassyStatus,
          sponsorName: updatedData.sponsorName ?? c.sponsorName,
          destination: updatedData.destination ?? c.destination,
          visaOrContractNumber: updatedData.visaOrContractNumber ?? c.visaOrContractNumber,
          labourId: updatedData.labourId !== undefined ? updatedData.labourId : c.labourId,
          agency: updatedData.agency ?? c.agency,
          latestCVTemplate: updatedData.latestCVTemplate !== undefined ? updatedData.latestCVTemplate : c.latestCVTemplate
        } : c)
      );
      queryClient.invalidateQueries({ queryKey: ['candidates'] });
    } catch (err: any) {
      console.error('[UPDATE ERROR DETAIL]', err);
      alert(`Failed to update candidate: ${err.message || String(err)}. Reverting changes...`);
      // Revert to original on error
      setCandidates(originalCandidates);
    } finally {
      setUpdatingField(null);
      setOpenDropdownId(null);
    }
  };

  const handleSaveSponsor = async (id: string, name: string) => {
    setEditingSponsorId(null);
    await handleUpdateCandidate(id, { sponsorName: name.trim() || null });
  };

  const handleSaveDestination = async (id: string, name: string) => {
    setEditingDestinationId(null);
    await handleUpdateCandidate(id, { destination: name.trim() || null });
  };

  const handleSaveLabourId = async (id: string, val: string) => {
    setEditingLabourId(null);
    await handleUpdateCandidate(id, { labourId: val.trim() || null });
  };

  // Helper to determine if date is within next 7 days
  const isTravelNext7Days = (dateStr: string | null | undefined) => {
    if (!dateStr) return false;
    const travel = new Date(dateStr);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const end = new Date();
    end.setDate(today.getDate() + 7);
    end.setHours(23, 59, 59, 999);
    return travel >= today && travel <= end;
  };

  // Compute counts for tabs dynamically
  const tabCounts = useMemo(() => {
    return {
      all: candidates.length,
      inProcess: candidates.filter(c => c.agencyStatus === 'Under Process').length,
      arrived: candidates.filter(c => c.agencyStatus === 'Arrived').length,
      returned: candidates.filter(c => c.agencyStatus === 'Returned').length,
      wakalaUnpaid: candidates.filter(c => c.wakalaStatus === 'Unpaid').length,
      company: candidates.filter(c => c.selectedType === 'Company').length,
      private: candidates.filter(c => c.selectedType === 'Private').length,
      travelNext7: candidates.filter(c => isTravelNext7Days(c.travelDate)).length,
      unfit: candidates.filter(c => c.medicalStatus?.toLowerCase() === 'unfit').length,
    };
  }, [candidates]);

  // Search logic on Search button or query change
  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    setSearchQuery(searchInput);
  };

  const handleResetFilters = () => {
    setSearchInput('');
    setSearchQuery('');
    setActiveTab('All');
    setFilterReligion('all');
    setFilterJob('all');
    setFilterMinAge('');
    setFilterMaxAge('');
  };

  // Filter candidates based on Search + Active Tab + Agency Filters
  const filteredCandidates = useMemo(() => {
    let list = candidates.filter((c: any) => c.processStatus !== 'Arrived');

    // Apply search filter (Name, Passport, Visa Number)
    if (searchQuery.trim() !== '') {
      const q = searchQuery.toLowerCase().trim();
      list = list.filter(c => {
        const fullName = `${c.surname} ${c.givenNames}`.toLowerCase();
        const passport = (c.passportNumber || '').toLowerCase();
        const visaNo = (c.visaOrContractNumber || '').toLowerCase();
        const labourId = (c.labourId || '').toLowerCase();
        return fullName.includes(q) || passport.includes(q) || visaNo.includes(q) || labourId.includes(q);
      });
    }

    // Apply active KPI tab filter
    switch (activeTab) {
      case 'In Process':
        list = list.filter(c => c.agencyStatus === 'Under Process');
        break;
      case 'Arrived':
        list = list.filter(c => c.agencyStatus === 'Arrived');
        break;
      case 'Returned':
        list = list.filter(c => c.agencyStatus === 'Returned');
        break;
      case 'Wakala Unpaid':
        list = list.filter(c => c.wakalaStatus === 'Unpaid');
        break;
      case 'Company':
        list = list.filter(c => c.selectedType === 'Company');
        break;
      case 'Private':
        list = list.filter(c => c.selectedType === 'Private');
        break;
      case 'Travel Next 7 Days':
        list = list.filter(c => isTravelNext7Days(c.travelDate));
        break;
      case 'Unfit':
        list = list.filter(c => c.medicalStatus?.toLowerCase() === 'unfit');
        break;
      default:
        break;
    }

    // Apply Agency-specific filters if user is NOT a super_admin
    if (!isSuperAdmin) {
      if (filterReligion && filterReligion !== 'all') {
        list = list.filter(c => c.religion?.toLowerCase() === filterReligion.toLowerCase());
      }
      if (filterJob && filterJob !== 'all') {
        list = list.filter(c => c.job?.toLowerCase() === filterJob.toLowerCase());
      }
      if (filterMinAge.trim() !== '') {
        const minAgeVal = parseInt(filterMinAge, 10);
        if (!isNaN(minAgeVal)) {
          list = list.filter(c => {
            const age = getAge(c.dateOfBirth);
            return age !== null && age >= minAgeVal;
          });
        }
      }
      if (filterMaxAge.trim() !== '') {
        const maxAgeVal = parseInt(filterMaxAge, 10);
        if (!isNaN(maxAgeVal)) {
          list = list.filter(c => {
            const age = getAge(c.dateOfBirth);
            return age !== null && age <= maxAgeVal;
          });
        }
      }
    }

    const getSortTime = (c: AgencyCandidate) => {
      const raw = c.visaDate || c.registeredAt;
      if (!raw) return Number.MAX_SAFE_INTEGER;
      const t = new Date(raw).getTime();
      return isNaN(t) ? Number.MAX_SAFE_INTEGER : t;
    };

    return [...list].sort((a, b) => {
      const diff = getSortTime(a) - getSortTime(b);
      if (diff !== 0) return diff;
      const regA = a.registeredAt ? new Date(a.registeredAt).getTime() : 0;
      const regB = b.registeredAt ? new Date(b.registeredAt).getTime() : 0;
      return (isNaN(regA) ? 0 : regA) - (isNaN(regB) ? 0 : regB);
    });
  }, [candidates, searchQuery, activeTab, filterReligion, filterJob, filterMinAge, filterMaxAge, isSuperAdmin]);

  const totalPages = Math.ceil(filteredCandidates.length / ITEMS_PER_PAGE) || 1;
  const paginatedCandidates = useMemo(() => {
    return filteredCandidates.slice((currentPage - 1) * ITEMS_PER_PAGE, currentPage * ITEMS_PER_PAGE);
  }, [filteredCandidates, currentPage]);

  // Fetch full details of the candidate for modal view
  const handleViewDetails = async (id: string) => {
    setSelectedCandidateId(id);
    setLoadingDetails(true);
    setCandidateDetails(null);
    setActiveDetailTab('profile');
    try {
      const res = await api(`/api/candidates/${id}`);
      if (!res.ok) throw new Error('Failed to load candidate details');
      const details = await res.json();
      setCandidateDetails(details);
    } catch (err: any) {
      console.error(err);
      alert('Failed to retrieve full candidate profile.');
      setSelectedCandidateId(null);
    } finally {
      setLoadingDetails(false);
    }
  };

  // CSV/Excel Exporter (Excel/WPS Compatible with Auto-fitting Widths)
  const handleExportCSV = () => {
    const headers = isFenero ? [
      'no', 'NAME', 'DATE', 'PASS NO', 'LABOUR ID', 'MEDICAL', 'coc', 'LMIS issue', 'Embassy Status', 'ID NAME', 'office', 'SPONSOR NAME', 'DESTINATION', 'DEPLOYMENT DATE'
    ] : [
      'no', 'NAME', 'PASS NO', 'LABOUR ID', 'DATE', 'MEDICAL', 'coc', 'LMIS issue', 'Embassy Status', 'ID NAME', 'office', 'SPONSOR NAME', 'DESTINATION', 'DEPLOYMENT DATE'
    ];

    const officeColIndex = headers.indexOf('office');

    const rowData = filteredCandidates.map((c, i) => {
      const cocVal = c.cocStatus === 'Yes' ? 'DONE' : (c.cocStatus === 'No' ? 'NONE' : c.cocStatus || 'NONE');
      const agencyName = getCandidateAgencyName(c);
      const isNotOnline = c.cocStatus === 'NOT ONLINE';
      const isNorthOffice = agencyName.toUpperCase().includes('NORTH');

      const values = isFenero ? [
        String(i + 1),
        `${c.surname} ${c.givenNames}`.toUpperCase(),
        formatToMDY(c.visaDate || c.registeredAt),
        c.passportNumber,
        c.labourId || '—',
        c.medicalStatus || 'Pending',
        cocVal,
        c.lmisStatus || 'Pending',
        c.embassyStatus || 'ready to embassy',
        c.broker?.name || 'calling',
        agencyName,
        c.sponsorName || '-',
        c.destination || '-',
        c.deployedDate ? new Date(c.deployedDate).toLocaleDateString() : '-'
      ] : [
        String(i + 1),
        `${c.surname} ${c.givenNames}`.toUpperCase(),
        c.passportNumber,
        c.labourId || '—',
        formatToMDY(c.visaDate || c.registeredAt),
        c.medicalStatus || 'Pending',
        cocVal,
        c.lmisStatus || 'Pending',
        c.embassyStatus || 'ready to embassy',
        c.broker?.name || 'calling',
        agencyName,
        c.sponsorName || '-',
        c.destination || '-',
        c.deployedDate ? new Date(c.deployedDate).toLocaleDateString() : '-'
      ];

      return { values, isNotOnline, isNorthOffice };
    });

    const rows = rowData.map(r => r.values);

    // Calculate custom column widths based on the maximum string length of each column's values
    const colWidths = headers.map((header, colIndex) => {
      let maxLen = header.length;
      rows.forEach(row => {
        const val = row[colIndex] || '';
        if (val.length > maxLen) {
          maxLen = val.length;
        }
      });
      // Convert character count to approximate pixel width (minimum 80px, maximum 350px)
      return Math.min(Math.max(maxLen * 8 + 30, 80), 350);
    });

    const htmlContent = `
      <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
      <head>
        <meta charset="utf-8">
        <!--[if gte mso 9]>
        <xml>
          <x:ExcelWorkbook>
            <x:ExcelWorksheets>
              <x:ExcelWorksheet>
                <x:Name>Contracts</x:Name>
                <x:WorksheetOptions>
                  <x:DisplayGridlines/>
                </x:WorksheetOptions>
              </x:ExcelWorksheet>
            </x:ExcelWorksheets>
          </x:ExcelWorkbook>
        </xml>
        <![endif]-->
        <style>
          table { border-collapse: collapse; }
          th { background-color: #f3f4f6; font-weight: bold; border: 0.5pt solid #d1d5db; text-align: left; }
          td { border: 0.5pt solid #e5e7eb; white-space: nowrap; }
          th, td { padding: 8px 12px; font-family: 'Segoe UI', sans-serif; font-size: 11px; }
        </style>
      </head>
      <body>
        <table>
          <colgroup>
            ${colWidths.map(w => `<col width="${w}" style="width: ${w}px;" />`).join('\n')}
          </colgroup>
          <thead>
            <tr>
              ${headers.map(h => `<th>${h}</th>`).join('')}
            </tr>
          </thead>
          <tbody>
            ${rowData.map(item => `
              <tr ${item.isNotOnline ? 'style="background-color: #fef08a; color: #713f12;"' : ''}>
                ${item.values.map((val, colIdx) => {
                  let cellStyle = '';
                  if (item.isNotOnline) {
                    cellStyle = 'background-color: #fef08a; color: #713f12; font-weight: bold;';
                  }
                  if (colIdx === officeColIndex && item.isNorthOffice) {
                    cellStyle = 'background-color: #dcfce7; color: #166534; font-weight: bold;';
                  }
                  const styleAttr = cellStyle ? ` style="${cellStyle}"` : '';
                  return `<td${styleAttr}>${val === null || val === undefined ? '' : String(val)}</td>`;
                }).join('')}
              </tr>
            `).join('')}
          </tbody>
        </table>
      </body>
      </html>
    `;

    const blob = new Blob([htmlContent], { type: 'application/vnd.ms-excel;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `sky-contracts-export-${new Date().toISOString().split('T')[0]}.xls`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };
  
  const renderDropdownPortal = () => {
    if (!openDropdownId || !dropdownCoords) return null;
    
    const parts = openDropdownId.split('-');
    const type = parts[0];
    const candId = parts[1];
    const cand = candidates.find(c => c.id === candId);
    if (!cand) return null;
    
    const { top, left, width, alignUp } = dropdownCoords;
    
    let menuContent = null;
    
    if (type === 'medical') {
      menuContent = (
        <div className="py-1">
          {['Pending', 'Fit', 'Unfit', 'New'].map((status) => (
            <button
              key={status}
              onClick={() => handleUpdateCandidate(cand.id, { medicalStatus: status })}
              className="w-full text-left px-3 py-1.5 text-xs text-gray-700 hover:bg-gray-50 flex items-center justify-between cursor-pointer font-bold"
            >
              <span>{status}</span>
              {(cand.medicalStatus === status || (!cand.medicalStatus && status === 'Pending')) && <Check size={12} className="text-primary" />}
            </button>
          ))}
        </div>
      );
    } else if (type === 'coc') {
      menuContent = (
        <div className="py-1">
          {['NONE', 'DONE', 'NOT ONLINE', 'Not approved', 'Other office'].map((status) => (
            <button
              key={status}
              onClick={() => handleUpdateCandidate(cand.id, { cocStatus: status === 'NONE' ? 'No' : (status === 'DONE' ? 'Yes' : status) })}
              className="w-full text-left px-3 py-1.5 text-xs text-gray-700 hover:bg-gray-50 flex items-center justify-between cursor-pointer font-bold"
            >
              <span>{status}</span>
              {((status === 'NONE' && (cand.cocStatus === 'No' || !cand.cocStatus)) ||
                (status === 'DONE' && (cand.cocStatus === 'Yes' || cand.cocStatus === 'DONE')) ||
                (status === cand.cocStatus && status !== 'NONE' && status !== 'DONE')) && <Check size={12} className="text-primary" />}
            </button>
          ))}
        </div>
      );
    } else if (type === 'lmis') {
      const lmisOptions = [
        'Pending', 'Draft', 'checked', 'verified', 'issued',
        ...(userAgency?.toLowerCase().includes('fenero') ? ['Not tested'] : [])
      ];
      menuContent = (
        <div className="py-1">
          {lmisOptions.map((status) => (
            <button
              key={status}
              onClick={() => handleUpdateCandidate(cand.id, { lmisStatus: status })}
              className="w-full text-left px-3 py-1.5 text-xs text-gray-700 hover:bg-gray-50 flex items-center justify-between cursor-pointer font-bold"
            >
              <span className="capitalize">{status}</span>
              {(cand.lmisStatus === status || (!cand.lmisStatus && status === 'Pending')) && <Check size={12} className="text-primary" />}
            </button>
          ))}
        </div>
      );
    } else if (type === 'embassy') {
      menuContent = (
        <div className="py-1">
          {['Tasheer', 'ready to embassy', 'submitted to embassy', 'stumped'].map((status) => (
            <button
              key={status}
              onClick={() => handleUpdateCandidate(cand.id, { embassyStatus: status })}
              className="w-full text-left px-3 py-1.5 text-xs text-gray-700 hover:bg-gray-50 flex items-center justify-between cursor-pointer font-bold"
            >
              <span className="capitalize">{status}</span>
              {(cand.embassyStatus === status || (!cand.embassyStatus && status === 'ready to embassy')) && <Check size={12} className="text-primary" />}
            </button>
          ))}
        </div>
      );
    } else if (type === 'office') {
      const currentOfficeId = resolveCandidateOfficeId(cand) || '';
      menuContent = (
        <div className="py-1">
          {TEMPLATES.map((tmpl) => (
            <button
              key={tmpl.id}
              onClick={() => handleUpdateCandidate(cand.id, { agency: tmpl.id })}
              className="w-full text-left px-3 py-1.5 text-xs text-gray-700 hover:bg-gray-50 flex items-center justify-between cursor-pointer font-bold"
            >
              <span>{tmpl.name}</span>
              {currentOfficeId === tmpl.id.toLowerCase() && <Check size={12} className="text-primary" />}
            </button>
          ))}
        </div>
      );
    }
    
    if (!menuContent) return null;
    
    return createPortal(
      <div 
        ref={dropdownRef}
        style={{
          position: 'fixed',
          top: alignUp ? `${top - 8}px` : `${top + 8}px`,
          left: `${left}px`,
          width: `${width}px`,
          transform: alignUp ? 'translate(-50%, -100%)' : 'translate(-50%, 0%)',
        }}
        className="bg-white border border-gray-200 rounded-xl shadow-lg z-[9999] overflow-hidden text-left"
      >
        {menuContent}
      </div>,
      document.body
    );
  };

  return (
    <div className="space-y-6 pb-12 animate-fade-in">
      
      {/* Title & Control Panel */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-black text-text-primary tracking-tight">Contracts</h1>
          <p className="text-text-secondary text-sm font-medium mt-1">Manage and track candidate workflows, status metrics and travel dates.</p>
        </div>
        {isSuperAdmin && (
          <div className="flex items-center gap-2 bg-white/80 backdrop-blur-md px-4 py-2.5 rounded-2xl border border-white/20 shadow-sm shrink-0">
            <Building className="w-4 h-4 text-primary" />
            <span className="text-xs font-bold text-text-secondary">Agency:</span>
            <select
              value={selectedAgency}
              onChange={(e) => setSelectedAgency(e.target.value)}
              className="bg-transparent text-xs font-black text-text-primary focus:outline-none cursor-pointer border-0 p-0 pr-8"
            >
              {AGENCIES.map((agency) => (
                <option key={agency.id} value={agency.id}>
                  {agency.name}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Error Banner */}
      {error && (
        <div className="flex items-center gap-3 p-4 bg-red-50 border border-red-200 text-red-700 rounded-3xl text-sm font-semibold animate-fade-in shadow-sm">
          <svg className="w-5 h-5 shrink-0 text-red-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
          </svg>
          <div>
            <p className="font-extrabold text-red-800">Error Loading Candidates</p>
            <p className="text-xs text-red-600/90 mt-0.5">{error}</p>
          </div>
        </div>
      )}

      {/* Agency-Only Filters */}
      {!isSuperAdmin && (
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4 bg-white/60 backdrop-blur-md p-4 rounded-3xl border border-white/20 shadow-sm animate-fade-in">
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-black text-text-secondary">Religion</label>
            <select
              value={filterReligion}
              onChange={(e) => setFilterReligion(e.target.value)}
              className="bg-white px-4 py-2.5 rounded-2xl border border-gray-200/80 text-xs font-bold text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/20 cursor-pointer"
            >
              <option value="all">All Religions</option>
              {uniqueReligions.map((r) => (
                <option key={r} value={r.toLowerCase()}>
                  {r}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-black text-text-secondary">Job Title</label>
            <select
              value={filterJob}
              onChange={(e) => setFilterJob(e.target.value)}
              className="bg-white px-4 py-2.5 rounded-2xl border border-gray-200/80 text-xs font-bold text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/20 cursor-pointer"
            >
              <option value="all">All Jobs</option>
              {uniqueJobs.map((j) => (
                <option key={j} value={j.toLowerCase()}>
                  {j}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-black text-text-secondary">Min Age</label>
            <input
              type="number"
              placeholder="e.g. 21"
              value={filterMinAge}
              onChange={(e) => setFilterMinAge(e.target.value)}
              className="bg-white px-4 py-2.5 rounded-2xl border border-gray-200/80 text-xs font-bold text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-black text-text-secondary">Max Age</label>
            <input
              type="number"
              placeholder="e.g. 45"
              value={filterMaxAge}
              onChange={(e) => setFilterMaxAge(e.target.value)}
              className="bg-white px-4 py-2.5 rounded-2xl border border-gray-200/80 text-xs font-bold text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
            />
          </div>
        </div>
      )}

      {/* Search and Toolbars */}
      <div className="flex flex-col xl:flex-row xl:items-center gap-4 bg-white/60 backdrop-blur-md p-4 rounded-3xl border border-white/20 shadow-sm">
        <form onSubmit={handleSearch} className="flex-1 flex gap-2">
          <div className="relative flex-1">
            <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400 w-4 h-4" />
            <input 
              type="text" 
              placeholder="Search by Name, Passport No, Labour ID, Visa No..."
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className="w-full pl-11 pr-4 py-3 rounded-2xl border border-gray-200/80 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all font-medium"
            />
          </div>
          <button 
            type="submit"
            className="px-6 py-3 bg-[#00A4EF] hover:bg-[#0089c8] text-white text-sm font-bold rounded-2xl shadow-sm hover:shadow transition-all shrink-0 active:scale-95"
          >
            Search
          </button>
        </form>
        
        {/* Right side buttons */}
        <div className="flex items-center gap-3 shrink-0">
          <button 
            onClick={handleResetFilters}
            className="flex items-center gap-2 px-4 py-3 rounded-2xl bg-white border border-gray-200 text-xs font-bold text-gray-700 hover:bg-gray-50 transition-colors active:scale-95"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Filters
          </button>
          
          <button 
            onClick={handleExportCSV}
            className="flex items-center gap-2 px-5 py-3 rounded-2xl bg-primary hover:bg-primary-dark text-white text-xs font-bold transition-all shadow-sm active:scale-95 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export Excel
          </button>
        </div>
      </div>

      {/* KPI filter capsules */}
      <div className="flex flex-wrap items-center gap-2">
        {[
          { key: 'All', count: tabCounts.all, color: 'border-gray-200 text-gray-700 hover:bg-gray-50', activeColor: 'bg-gray-900 border-gray-900 text-white' },
          { key: 'In Process', count: tabCounts.inProcess, color: 'border-amber-200 text-amber-700 hover:bg-amber-50/50', activeColor: 'bg-amber-500 border-amber-500 text-white' },
          { key: 'Arrived', count: tabCounts.arrived, color: 'border-primary-100 text-primary hover:bg-primary-50/50', activeColor: 'bg-primary border-primary text-white' },
          { key: 'Returned', count: tabCounts.returned, color: 'border-rose-200 text-rose-700 hover:bg-rose-50/50', activeColor: 'bg-rose-700 border-rose-700 text-white' },
          { key: 'Wakala Unpaid', count: tabCounts.wakalaUnpaid, color: 'border-orange-200 text-orange-700 hover:bg-orange-50/50', activeColor: 'bg-orange-500 border-orange-500 text-white' },
          { key: 'Company', count: tabCounts.company, color: 'border-blue-200 text-blue-700 hover:bg-blue-50/50', activeColor: 'bg-blue-600 border-blue-600 text-white' },
          { key: 'Private', count: tabCounts.private, color: 'border-primary-100 text-primary hover:bg-primary-50/50', activeColor: 'bg-primary border-primary text-white' },
          { key: 'Travel Next 7 Days', count: tabCounts.travelNext7, color: 'border-primary-100 text-primary hover:bg-primary-50/50', activeColor: 'bg-primary border-primary text-white' },
          { key: 'Unfit', count: tabCounts.unfit, countColor: 'bg-red-100 text-red-700', color: 'border-red-200 text-red-700 hover:bg-red-50/50', activeColor: 'bg-red-600 border-red-600 text-white' },
        ].map((tab) => {
          const isActive = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              onClick={() => setActiveTab(tab.key)}
              className={`flex items-center gap-2 px-4.5 py-2 rounded-full border text-xs font-bold transition-all duration-200 cursor-pointer active:scale-95 ${
                isActive ? tab.activeColor : tab.color
              }`}
            >
              <span>{tab.key}</span>
              <span className={`inline-flex items-center justify-center min-w-5 h-5 px-1 text-[10px] font-black rounded-full ${
                isActive ? 'bg-white/20 text-white' : (tab.countColor || 'bg-gray-100 text-gray-600')
              }`}>
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Main Table Container */}
      <div className="bg-surface rounded-[2rem] border border-border/30 shadow-[0_8px_30px_rgb(0,0,0,0.02)] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-gray-50/50 border-b border-border/30 text-[10px] uppercase tracking-wider font-bold text-text-tertiary/90 whitespace-nowrap">
                <th className="px-2 py-2.5 font-semibold text-center w-12">#</th>
                <th className="px-2 py-2.5 font-semibold text-left">NAME</th>
                {isFenero && <th className="px-2 py-2.5 font-semibold text-center">DATE</th>}
                <th className="px-2 py-2.5 font-semibold text-left">PASS NO</th>
                <th className="px-2 py-2.5 font-semibold text-left">LABOUR ID</th>
                {!isFenero && <th className="px-2 py-2.5 font-semibold text-center">DATE</th>}
                <th className="px-2 py-2.5 font-semibold text-center">MEDICAL</th>
                <th className="px-2 py-2.5 font-semibold text-center">coc</th>
                <th className="px-2 py-2.5 font-semibold text-center">lmis issue</th>
                <th className="px-2 py-2.5 font-semibold text-center">embassy status</th>
                <th className="px-2 py-2.5 font-semibold text-left">ID NAME</th>
                <th className="px-2 py-2.5 font-semibold text-left">office</th>
                <th className="px-2 py-2.5 font-semibold text-center">SPONSOR NAME</th>
                <th className="px-2 py-2.5 font-semibold text-center">DESTINATION</th>
                <th className="px-2 py-2.5 font-semibold text-center">DEPLOYMENT DATE</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/20 text-sm">
              {isLoading ? (
                <tr>
                  <td colSpan={13} className="px-6 py-24 text-center">
                    <div className="flex flex-col items-center gap-3">
                      <Loader2 size={36} className="text-[#464479] animate-spin" />
                      <p className="text-sm font-semibold text-text-tertiary animate-pulse">Loading contracts database...</p>
                    </div>
                  </td>
                </tr>
              ) : paginatedCandidates.length > 0 ? (
                paginatedCandidates.map((c, index) => {
                  const rollNo = (currentPage - 1) * ITEMS_PER_PAGE + index + 1;
                  const isUpdating = (fieldName: string) => 
                    updatingField?.candidateId === c.id && updatingField.fieldName === fieldName;
                  const canEdit = ['super_admin', 'agency', 'processor', 'coordinator'].includes(userRole);
                  const canEditLabourId = ['super_admin', 'agency', 'processor', 'coordinator', 'genaral', 'accountant'].includes(userRole);
                  const canEditOffice = ['super_admin', 'processor', 'coordinator', 'genaral', 'accountant'].includes(userRole);

                  const isNotOnline = c.cocStatus === 'NOT ONLINE';
                  const agencyName = getCandidateAgencyName(c);
                  const isNorthOffice = agencyName.toUpperCase().includes('NORTH');

                  return (
                    <tr 
                      key={c.id} 
                      className={cn(
                        "transition-colors group",
                        isNotOnline 
                          ? "bg-yellow-200/90 hover:bg-yellow-300/90 text-yellow-950 font-semibold" 
                          : "hover:bg-gray-50/30"
                      )}
                    >
                      
                      {/* Roll Number */}
                      <td className="px-2 py-2 text-center font-bold text-text-tertiary text-xs">
                        {rollNo}
                      </td>

                      {/* NAME */}
                      <td className="px-2 py-2">
                        <div className="flex items-center gap-2">
                          <div className="w-7 h-7 rounded-full bg-primary-50 border border-primary-100 flex items-center justify-center font-bold text-[10px] text-primary shrink-0">
                            {c.surname.charAt(0)}{c.givenNames ? c.givenNames.trim().charAt(0) : ''}
                          </div>
                          <p className="font-extrabold text-[#1E293B] text-[11px] uppercase leading-tight whitespace-nowrap">
                            {c.surname} {c.givenNames}
                          </p>
                        </div>
                      </td>

                      {/* DATE (Fenero) */}
                      {isFenero && (
                        <td className="px-2 py-2 text-center font-bold text-text-secondary text-xs whitespace-nowrap">
                          {formatToMDY(c.visaDate || c.registeredAt)}
                        </td>
                      )}

                      {/* PASS NO */}
                      <td className="px-2 py-2 font-semibold text-text-primary text-xs font-mono whitespace-nowrap">
                        {c.passportNumber}
                      </td>

                      {/* LABOUR ID */}
                      <td className="px-2 py-2 font-semibold text-text-primary text-xs font-mono whitespace-nowrap">
                        {editingLabourId === c.id ? (
                          <div className="flex items-center gap-1">
                            <input
                              type="text"
                              value={labourIdInputVal}
                              onChange={(e) => setLabourIdInputVal(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  handleSaveLabourId(c.id, labourIdInputVal);
                                } else if (e.key === 'Escape') {
                                  setEditingLabourId(null);
                                }
                              }}
                              autoFocus
                              placeholder="Enter ID..."
                              className="px-1.5 py-0.5 text-xs font-mono border border-primary/40 rounded bg-white text-text-primary w-24 font-bold focus:outline-none focus:border-primary"
                            />
                            <button
                              type="button"
                              onClick={() => handleSaveLabourId(c.id, labourIdInputVal)}
                              className="p-0.5 text-emerald-600 hover:bg-emerald-50 rounded cursor-pointer"
                              title="Save Labour ID"
                            >
                              <Check size={11} />
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingLabourId(null)}
                              className="p-0.5 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                              title="Cancel"
                            >
                              <X size={11} />
                            </button>
                          </div>
                        ) : canEditLabourId ? (
                          <button
                            type="button"
                            disabled={updatingField !== null}
                            onClick={(e) => {
                              e.stopPropagation();
                              setEditingLabourId(c.id);
                              setLabourIdInputVal(c.labourId || '');
                            }}
                            className="px-1.5 py-0.5 -mx-1.5 rounded hover:bg-primary/5 hover:text-primary transition-colors cursor-pointer font-mono font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                            title="Click to edit Labour ID"
                          >
                            {isUpdating('labourId') ? (
                              <Loader2 size={11} className="animate-spin text-primary" />
                            ) : (
                              <span>{c.labourId || '—'}</span>
                            )}
                          </button>
                        ) : (
                          <span>{c.labourId || '—'}</span>
                        )}
                      </td>

                      {/* DATE (Sky / Others) */}
                      {!isFenero && (
                        <td className="px-2 py-2 text-center font-bold text-text-secondary text-xs whitespace-nowrap">
                          {formatToMDY(c.visaDate || c.registeredAt)}
                        </td>
                      )}

                      {/* MEDICAL */}
                      <td className="px-2 py-2 text-center">
                        {canEdit ? (
                          <div className="relative inline-block">
                            <button
                              disabled={updatingField !== null}
                              onClick={(e) => toggleDropdown('medical', c.id, e)}
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-black border transition-all cursor-pointer select-none disabled:opacity-50 whitespace-nowrap ${
                                c.medicalStatus === 'Fit' ? 'bg-[#ecfdf5] text-[#059669] border-[#a7f3d0]' :
                                c.medicalStatus === 'Unfit' ? 'bg-[#fef2f2] text-[#dc2626] border-[#fca5a5]' :
                                c.medicalStatus === 'New' ? 'bg-blue-50 text-blue-700 border-blue-200' :
                                'bg-slate-50 text-slate-700 border-slate-200'
                              }`}
                            >
                              {isUpdating('medicalStatus') ? (
                                <Loader2 size={10} className="animate-spin" />
                              ) : (
                                <>
                                  <span>{c.medicalStatus || 'Pending'}</span>
                                  <ChevronDown size={10} className="opacity-60" />
                                </>
                              )}
                            </button>
                          </div>
                        ) : (
                          <span
                            className={`inline-flex items-center justify-center px-2.5 py-1 rounded-full text-[10px] font-black border select-none whitespace-nowrap ${
                              c.medicalStatus === 'Fit' ? 'bg-[#ecfdf5] text-[#059669] border-[#a7f3d0]' :
                              c.medicalStatus === 'Unfit' ? 'bg-[#fef2f2] text-[#dc2626] border-[#fca5a5]' :
                              c.medicalStatus === 'New' ? 'bg-blue-50 text-blue-700 border-blue-200' :
                              'bg-slate-50 text-slate-700 border-slate-200'
                            }`}
                          >
                            {c.medicalStatus || 'Pending'}
                          </span>
                        )}
                      </td>

                      {/* coc */}
                      <td className="px-2 py-2 text-center">
                        {canEdit ? (
                          <div className="relative inline-block">
                            <button
                              disabled={updatingField !== null}
                              onClick={(e) => toggleDropdown('coc', c.id, e)}
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-black border transition-all cursor-pointer select-none disabled:opacity-50 whitespace-nowrap ${
                                c.cocStatus === 'Yes' || c.cocStatus === 'DONE' ? 'bg-[#ecfdf5] text-[#059669] border-[#a7f3d0]' :
                                c.cocStatus === 'NOT ONLINE' ? 'bg-[#fff7ed] text-[#ea580c] border-[#ffedd5]' :
                                c.cocStatus === 'Not approved' ? 'bg-[#fef2f2] text-[#dc2626] border-[#fca5a5]' :
                                c.cocStatus === 'Other office' ? 'bg-sky-50 text-sky-700 border-sky-200' :
                                'bg-slate-50 text-slate-700 border-slate-200'
                              }`}
                            >
                              {isUpdating('cocStatus') ? (
                                <Loader2 size={10} className="animate-spin" />
                              ) : (
                                <>
                                  <span>{c.cocStatus === 'Yes' ? 'DONE' : (c.cocStatus === 'No' ? 'NONE' : c.cocStatus || 'NONE')}</span>
                                  <ChevronDown size={10} className="opacity-60" />
                                </>
                              )}
                            </button>
                          </div>
                        ) : (
                          <span
                            className={`inline-flex items-center justify-center px-2.5 py-1 rounded-full text-[10px] font-black border select-none whitespace-nowrap ${
                              c.cocStatus === 'Yes' || c.cocStatus === 'DONE' ? 'bg-[#ecfdf5] text-[#059669] border-[#a7f3d0]' :
                              c.cocStatus === 'NOT ONLINE' ? 'bg-[#fff7ed] text-[#ea580c] border-[#ffedd5]' :
                              c.cocStatus === 'Not approved' ? 'bg-[#fef2f2] text-[#dc2626] border-[#fca5a5]' :
                              c.cocStatus === 'Other office' ? 'bg-sky-50 text-sky-700 border-sky-200' :
                              'bg-slate-50 text-slate-700 border-slate-200'
                            }`}
                          >
                            {c.cocStatus === 'Yes' ? 'DONE' : (c.cocStatus === 'No' ? 'NONE' : c.cocStatus || 'NONE')}
                          </span>
                        )}
                      </td>

                      {/* LMIS issue */}
                      <td className="px-2 py-2 text-center">
                        {canEdit ? (
                          <div className="relative inline-block">
                            <button
                              disabled={updatingField !== null}
                              onClick={(e) => toggleDropdown('lmis', c.id, e)}
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-black border transition-all cursor-pointer select-none disabled:opacity-50 whitespace-nowrap ${
                                c.lmisStatus === 'issued' ? 'bg-[#ecfdf5] text-[#059669] border-[#a7f3d0]' :
                                c.lmisStatus === 'verified' ? 'bg-blue-50 text-blue-700 border-blue-200' :
                                c.lmisStatus === 'checked' ? 'bg-purple-50 text-purple-700 border-purple-200' :
                                c.lmisStatus === 'Draft' ? 'bg-slate-100 text-slate-700 border-slate-300' :
                                c.lmisStatus === 'Not tested' ? 'bg-red-50 text-red-700 border-red-200' :
                                'bg-amber-50 text-amber-700 border-amber-200'
                              }`}
                            >
                              {isUpdating('lmisStatus') ? (
                                <Loader2 size={10} className="animate-spin" />
                              ) : (
                                <>
                                  <span>{c.lmisStatus || 'Pending'}</span>
                                  <ChevronDown size={10} className="opacity-60" />
                                </>
                              )}
                            </button>
                          </div>
                        ) : (
                          <span
                            className={`inline-flex items-center justify-center px-2.5 py-1 rounded-full text-[10px] font-black border select-none whitespace-nowrap ${
                              c.lmisStatus === 'issued' ? 'bg-[#ecfdf5] text-[#059669] border-[#a7f3d0]' :
                              c.lmisStatus === 'verified' ? 'bg-blue-50 text-blue-700 border-blue-200' :
                              c.lmisStatus === 'checked' ? 'bg-purple-50 text-purple-700 border-purple-200' :
                              c.lmisStatus === 'Draft' ? 'bg-slate-100 text-slate-700 border-slate-300' :
                              c.lmisStatus === 'Not tested' ? 'bg-red-50 text-red-700 border-red-200' :
                              'bg-amber-50 text-amber-700 border-amber-200'
                            }`}
                          >
                            {c.lmisStatus || 'Pending'}
                          </span>
                        )}
                      </td>

                      {/* Embassy Status */}
                      <td className="px-2 py-2 text-center">
                        {canEdit ? (
                          <div className="relative inline-block">
                            <button
                              disabled={updatingField !== null}
                              onClick={(e) => toggleDropdown('embassy', c.id, e)}
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-black border transition-all cursor-pointer select-none disabled:opacity-50 whitespace-nowrap ${
                                c.embassyStatus === 'stumped' ? 'bg-[#ecfdf5] text-[#059669] border-[#a7f3d0]' :
                                c.embassyStatus === 'submitted to embassy' ? 'bg-indigo-50 text-indigo-700 border-indigo-200' :
                                c.embassyStatus === 'ready to embassy' ? 'bg-blue-50 text-blue-700 border-blue-200' :
                                'bg-amber-50 text-amber-700 border-amber-200'
                              }`}
                            >
                              {isUpdating('embassyStatus') ? (
                                <Loader2 size={10} className="animate-spin" />
                              ) : (
                                <>
                                  <span>{c.embassyStatus || 'ready to embassy'}</span>
                                  <ChevronDown size={10} className="opacity-60" />
                                </>
                              )}
                            </button>
                          </div>
                        ) : (
                          <span
                            className={`inline-flex items-center justify-center px-2.5 py-1 rounded-full text-[10px] font-black border select-none whitespace-nowrap ${
                              c.embassyStatus === 'stumped' ? 'bg-[#ecfdf5] text-[#059669] border-[#a7f3d0]' :
                              c.embassyStatus === 'submitted to embassy' ? 'bg-indigo-50 text-indigo-700 border-indigo-200' :
                              c.embassyStatus === 'ready to embassy' ? 'bg-blue-50 text-blue-700 border-blue-200' :
                              'bg-amber-50 text-amber-700 border-amber-200'
                            }`}
                          >
                            {c.embassyStatus || 'ready to embassy'}
                          </span>
                        )}
                      </td>

                      {/* ID NAME */}
                      <td className="px-2 py-2 font-bold text-text-secondary text-xs whitespace-nowrap">
                        {c.broker?.name || 'calling'}
                      </td>

                      {/* office */}
                      <td className="px-2 py-2">
                        {canEditOffice ? (
                          <button
                            disabled={updatingField !== null}
                            onClick={(e) => toggleDropdown('office', c.id, e)}
                            className={cn(
                              "inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-extrabold rounded-xl border uppercase whitespace-nowrap cursor-pointer transition-all disabled:opacity-50",
                              agencyName === '—'
                                ? "bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100"
                                : isNorthOffice
                                ? "bg-emerald-100 text-emerald-800 border-emerald-300 shadow-xs hover:bg-emerald-200"
                                : "bg-cyan-50 text-cyan-700 border-cyan-100 hover:bg-cyan-100"
                            )}
                            title="Select or change office"
                          >
                            {isUpdating('agency') ? (
                              <Loader2 size={10} className="animate-spin" />
                            ) : (
                              <>
                                <span>{agencyName === '—' ? 'Select Office' : agencyName}</span>
                                <ChevronDown size={10} className="opacity-60" />
                              </>
                            )}
                          </button>
                        ) : (
                          <span className={cn(
                            "inline-flex items-center px-2 py-0.5 text-[10px] font-extrabold rounded-xl border uppercase whitespace-nowrap",
                            isNorthOffice
                              ? "bg-emerald-100 text-emerald-800 border-emerald-300 shadow-xs"
                              : "bg-cyan-50 text-cyan-700 border-cyan-100"
                          )}>
                            {agencyName}
                          </span>
                        )}
                      </td>

                      {/* SPONSOR NAME */}
                      <td className="px-2 py-2 text-center">
                        {editingSponsorId === c.id ? (
                          <div className="flex items-center justify-center gap-1">
                            <input
                              type="text"
                              value={sponsorInputVal}
                              onChange={(e) => setSponsorInputVal(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  handleSaveSponsor(c.id, sponsorInputVal);
                                } else if (e.key === 'Escape') {
                                  setEditingSponsorId(null);
                                }
                              }}
                              autoFocus
                              className="px-1.5 py-0.5 text-[11px] border border-primary/30 rounded bg-white text-text-primary w-24 font-bold uppercase focus:outline-none focus:border-primary"
                            />
                            <button
                              onClick={() => handleSaveSponsor(c.id, sponsorInputVal)}
                              className="p-0.5 text-emerald-600 hover:bg-emerald-50 rounded cursor-pointer"
                            >
                              <Check size={10} className="font-bold" />
                            </button>
                            <button
                              onClick={() => setEditingSponsorId(null)}
                              className="p-0.5 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                            >
                              <X size={10} className="font-bold" />
                            </button>
                          </div>
                        ) : c.sponsorName ? (
                          <div 
                            onClick={() => {
                              if (canEdit) {
                                setEditingSponsorId(c.id);
                                setSponsorInputVal(c.sponsorName || '');
                              }
                            }}
                            className={`${canEdit ? 'cursor-pointer hover:bg-gray-100/70' : ''} px-2 py-1 rounded transition-colors inline-block`}
                          >
                            <span className="font-bold text-text-secondary text-[11px] uppercase whitespace-nowrap">
                              {c.sponsorName}
                            </span>
                          </div>
                        ) : canEdit ? (
                          <button
                            onClick={() => {
                              setEditingSponsorId(c.id);
                              setSponsorInputVal('');
                            }}
                            className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded bg-primary-50 text-primary border border-primary-200 text-[10px] font-black cursor-pointer hover:bg-primary-100/70 transition-all select-none whitespace-nowrap"
                          >
                            <span>+ Add</span>
                          </button>
                        ) : (
                          <span className="text-text-tertiary text-xs">—</span>
                        )}
                      </td>

                      {/* DESTINATION */}
                      <td className="px-2 py-2 text-center">
                        {editingDestinationId === c.id ? (
                          <div className="flex items-center justify-center gap-1">
                            <input
                              type="text"
                              value={destinationInputVal}
                              onChange={(e) => setDestinationInputVal(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  handleSaveDestination(c.id, destinationInputVal);
                                } else if (e.key === 'Escape') {
                                  setEditingDestinationId(null);
                                }
                              }}
                              autoFocus
                              className="px-1.5 py-0.5 text-[11px] border border-primary/30 rounded bg-white text-text-primary w-24 font-bold uppercase focus:outline-none focus:border-primary"
                            />
                            <button
                              onClick={() => handleSaveDestination(c.id, destinationInputVal)}
                              className="p-0.5 text-emerald-600 hover:bg-emerald-50 rounded cursor-pointer"
                            >
                              <Check size={10} className="font-bold" />
                            </button>
                            <button
                              onClick={() => setEditingDestinationId(null)}
                              className="p-0.5 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                            >
                              <X size={10} className="font-bold" />
                            </button>
                          </div>
                        ) : c.destination ? (
                          <div 
                            onClick={() => {
                              if (canEdit) {
                                setEditingDestinationId(c.id);
                                setDestinationInputVal(c.destination || '');
                              }
                            }}
                            className={`${canEdit ? 'cursor-pointer hover:bg-gray-100/70' : ''} px-2 py-1 rounded transition-colors inline-block`}
                          >
                            <span className="font-bold text-text-secondary text-[11px] uppercase whitespace-nowrap">
                              {c.destination}
                            </span>
                          </div>
                        ) : canEdit ? (
                          <button
                            onClick={() => {
                              setEditingDestinationId(c.id);
                              setDestinationInputVal('');
                            }}
                            className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded bg-primary-50 text-primary border border-primary-200 text-[10px] font-black cursor-pointer hover:bg-primary-100/70 transition-all select-none whitespace-nowrap"
                          >
                            <span>+ Add</span>
                          </button>
                        ) : (
                          <span className="text-text-tertiary text-xs">—</span>
                        )}
                      </td>

                      {/* flight date (deployment date) */}
                      <td className="px-2 py-2 text-center">
                        <span className="font-bold text-text-secondary text-xs whitespace-nowrap">
                          {formatToMDY(c.travelDate)}
                        </span>
                      </td>

                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={11} className="px-6 py-20 text-center text-text-tertiary text-sm font-semibold">
                    No candidates found matching the selected filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        
        {totalPages > 1 && (
          <div className="flex items-center justify-center gap-2 py-4 border-t border-border/10 bg-gray-50/30">
            {/* Prev arrow */}
            <button
              onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
              disabled={currentPage === 1}
              className="w-9 h-9 flex items-center justify-center rounded-xl border border-border text-text-secondary hover:bg-[#00A4EF] hover:text-white hover:border-[#00A4EF] disabled:opacity-30 disabled:cursor-not-allowed transition-all font-bold"
            >
              ‹
            </button>

            {/* Page numbers */}
            {getVisiblePages(currentPage, totalPages).map((page, i) => (
              <button
                key={i}
                onClick={() => typeof page === 'number' && setCurrentPage(page)}
                disabled={page === '...'}
                className={`w-9 h-9 flex items-center justify-center rounded-xl text-sm font-bold transition-all border ${
                  page === '...'
                    ? 'bg-transparent text-text-tertiary border-transparent cursor-default'
                    : page === currentPage
                    ? 'bg-[#00A4EF] text-white border-[#00A4EF] shadow-md'
                    : 'border-border text-text-secondary hover:bg-[#00A4EF]/10 hover:border-[#00A4EF]/30'
                }`}
              >
                {page}
              </button>
            ))}

            {/* Next arrow */}
            <button
              onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
              disabled={currentPage === totalPages}
              className="w-9 h-9 flex items-center justify-center rounded-xl border border-border text-text-secondary hover:bg-[#00A4EF] hover:text-white hover:border-[#00A4EF] disabled:opacity-30 disabled:cursor-not-allowed transition-all font-bold"
            >
              ›
            </button>
          </div>
        )}
      </div>

      {/* Candidate Profile Details Overlay Modal */}
      {selectedCandidateId && (
        <div 
          className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4 animate-fade-in"
          onClick={() => setSelectedCandidateId(null)}
        >
          <div 
            className="bg-white rounded-[2rem] shadow-2xl max-w-4xl w-full max-h-[90vh] overflow-hidden flex flex-col animate-scale-in"
            onClick={e => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between p-6 border-b border-border bg-gray-50/50">
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-primary-50 border border-primary-100 text-primary rounded-xl">
                  <User size={20} />
                </div>
                <div>
                  <h3 className="font-extrabold text-text-primary text-lg">Candidate Profile Details</h3>
                  <p className="text-xs text-text-tertiary">Scoped view of documents and personal attributes</p>
                </div>
              </div>
              <button 
                onClick={() => setSelectedCandidateId(null)}
                className="text-text-tertiary hover:text-text-primary p-2 rounded-lg hover:bg-gray-100 font-bold transition-all text-sm"
              >
                ✕
              </button>
            </div>

            {/* Modal Scrollable Content */}
            <div className="flex-1 overflow-y-auto p-6 space-y-6">
              {loadingDetails ? (
                <div className="flex flex-col items-center justify-center py-20 gap-3">
                  <Loader2 size={32} className="text-primary animate-spin" />
                  <p className="text-sm font-bold text-text-tertiary">Retrieving candidate profile details...</p>
                </div>
              ) : candidateDetails ? (
                (() => {
                  const cd = candidateDetails;
                  const pd = cd.passportData;
                  const pi = cd.personalInfo;

                  return (
                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                      
                      {/* Left Block: Image & Basic Identifiers */}
                      <div className="lg:col-span-1 space-y-6 text-center lg:text-left">
                        <div className="bg-gray-50/50 border border-border/40 rounded-3xl p-5 flex flex-col items-center">
                          <div className="w-32 h-32 rounded-full overflow-hidden border-4 border-white shadow-md bg-white flex items-center justify-center shrink-0">
                            {cd.facePhotoUrl ? (
                              <img 
                                src={getFileUrl(cd.facePhotoUrl)} 
                                alt="Face" 
                                className="w-full h-full object-cover"
                                crossOrigin="anonymous"
                              />
                            ) : (
                              <span className="text-[#464479] font-black text-3xl">{pd.givenNames.charAt(0)}{pd.surname.charAt(0)}</span>
                            )}
                          </div>
                          <h4 className="text-lg font-black text-text-primary uppercase mt-4">{pd.givenNames} {pd.surname}</h4>
                          <p className="text-xs font-mono font-bold text-text-tertiary mt-1">{pd.passportNumber}</p>
                          <span className="mt-3 px-3 py-1 bg-primary-50 text-primary text-[10px] font-black uppercase rounded-full border border-primary-100">
                            {pi.job || 'Unassigned Job'}
                          </span>
                        </div>

                        {/* Broker Details */}
                        <div className="bg-gray-50/50 border border-border/40 rounded-3xl p-5">
                          <h5 className="text-xs font-black uppercase tracking-wider text-text-tertiary mb-3">Broker Details</h5>
                          <div className="flex items-center gap-2 text-sm text-text-primary font-bold">
                            <Building className="w-4 h-4 text-primary" />
                            <span>{cd.broker?.name || 'No broker assigned'}</span>
                          </div>
                        </div>

                        {/* CV Template Details */}
                        <div className="bg-gray-50/50 border border-border/40 rounded-3xl p-5">
                          <h5 className="text-xs font-black uppercase tracking-wider text-text-tertiary mb-3">CV Template ID</h5>
                          <div className="flex items-center gap-2 text-sm text-text-primary font-bold">
                            <FileText className="w-4 h-4 text-emerald-500" />
                            <span className="uppercase">{cd.latestCVTemplate || 'No CV Generated'}</span>
                          </div>
                        </div>
                      </div>

                      {/* Right Block: Structured Tabs Details */}
                      <div className="lg:col-span-2 space-y-4">
                        
                        {/* Tab buttons */}
                        <div className="flex border-b border-border">
                          {[
                            { key: 'profile', label: 'Candidate Details' },
                            { key: 'passport', label: 'Passport Info' },
                            { key: 'documents', label: 'Verification Docs' },
                          ].map(t => (
                            <button
                              key={t.key}
                              onClick={() => setActiveDetailTab(t.key as any)}
                              className={`px-4 py-2.5 text-xs font-bold transition-all border-b-2 -mb-px ${
                                activeDetailTab === t.key 
                                  ? 'border-[#464479] text-[#464479]' 
                                  : 'border-transparent text-text-tertiary hover:text-text-primary'
                              }`}
                            >
                              {t.label}
                            </button>
                          ))}
                        </div>

                        {/* Tab Contents */}
                        <div className="py-2">
                          
                          {activeDetailTab === 'profile' && (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                              <DetailItem icon={Heart} label="Marital Status" value={pi.maritalStatus} />
                              <DetailItem icon={User} label="Children" value={pi.numberOfChildren} />
                              <DetailItem icon={Heart} label="Religion" value={pi.religion} />
                              <DetailItem icon={Mail} label="Email Address" value={pi.email} />
                              <DetailItem icon={Phone} label="Phone Line" value={pi.phone} />
                              <DetailItem icon={GraduationCap} label="Education Level" value={pi.educationLevel} />
                              <DetailItem icon={MapPin} label="Full Address" value={[pi.address, pi.city, pi.state, pi.country].filter(Boolean).join(', ')} />
                              <DetailItem icon={FileText} label="Labour ID" value={cd.labourId || ''} />
                              
                              {/* Emergency contact info */}
                              <div className="col-span-2 mt-2 border-t border-border/50 pt-4">
                                <h6 className="text-xs font-black uppercase tracking-wider text-text-tertiary mb-3">Emergency Contact</h6>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                  <DetailItem icon={User} label="Name" value={pi.emergencyContactName} />
                                  <DetailItem icon={Heart} label="Relationship" value={pi.emergencyContactRelation} />
                                  <DetailItem icon={Phone} label="Phone Number" value={pi.emergencyContactPhone} />
                                  <DetailItem icon={MapPin} label="Address" value={pi.emergencyContactAddress} />
                                </div>
                              </div>
                            </div>
                          )}

                          {activeDetailTab === 'passport' && (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                              <DetailItem icon={FileText} label="Passport Number" value={pd.passportNumber} />
                              <DetailItem icon={Globe} label="Nationality" value={pd.nationality} />
                              <DetailItem icon={MapPin} label="Issuing Country" value={pd.issuingCountry} />
                              <DetailItem icon={MapPin} label="Place of Birth" value={pd.placeOfBirth} />
                              <DetailItem icon={Calendar} label="Date of Birth" value={pd.dateOfBirth} />
                              <DetailItem icon={User} label="Gender" value={pd.gender} />
                              <DetailItem icon={Calendar} label="Date of Issue" value={pd.dateOfIssue} />
                              <DetailItem icon={Calendar} label="Date of Expiry" value={pd.dateOfExpiry} />
                            </div>
                          )}

                          {activeDetailTab === 'documents' && (
                            <div className="space-y-3">
                              {[
                                { label: 'COC Document Scan', url: cd.cocDocumentUrl, color: 'indigo' },
                                { label: 'Medical Clearance Report', url: cd.medicalDocumentUrl, color: 'emerald' },
                                { label: 'Passport Document Scan', url: cd.passportImageUrl, color: 'blue' },
                                { label: 'Candidate National ID Scan', url: cd.candidateIdImageUrl, color: 'indigo' },
                                { label: 'Relative National ID Scan', url: cd.relativeIdImageUrl, color: 'amber' },
                              ].map((doc, i) => (
                                <div key={i} className="flex items-center justify-between p-4 bg-gray-50/50 rounded-2xl border border-transparent hover:border-gray-200/40 transition-colors">
                                  <span className="text-xs font-bold text-text-primary">{doc.label}</span>
                                  {doc.url ? (
                                    <div className="flex items-center gap-1.5">
                                      <button 
                                        onClick={() => setViewDocUrl(getFileUrl(doc.url!))}
                                        className="px-3 py-1.5 text-[10px] font-black uppercase bg-white text-gray-700 hover:bg-gray-100 border border-gray-200 rounded-lg flex items-center gap-1 transition-all"
                                      >
                                        <Eye size={12} />
                                        View
                                      </button>
                                      <a 
                                        href={getDownloadUrl(doc.url!)}
                                        download
                                        className="px-3 py-1.5 text-[10px] font-black uppercase bg-primary hover:bg-primary-dark text-white rounded-lg flex items-center gap-1 transition-all shadow-sm"
                                      >
                                        <Download size={12} />
                                        Save
                                      </a>
                                    </div>
                                  ) : (
                                    <span className="text-[10px] font-bold text-text-tertiary italic">Not Uploaded</span>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}

                        </div>
                      </div>

                    </div>
                  );
                })()
              ) : (
                <div className="text-center py-12 text-text-tertiary">Could not retrieve details.</div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="p-6 border-t border-border bg-gray-50/50 flex justify-end">
              <button 
                onClick={() => setSelectedCandidateId(null)}
                className="px-6 py-2.5 rounded-2xl bg-white border border-gray-200 hover:bg-gray-50 text-xs font-bold text-gray-700 transition-colors"
              >
                Close Profile
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Document Viewer Modal Overlay */}
      {viewDocUrl && (
        <div 
          className="fixed inset-0 bg-black/70 backdrop-blur-md z-[60] flex items-center justify-center p-4 animate-fade-in"
          onClick={() => setViewDocUrl(null)}
        >
          <div 
            className="bg-white rounded-3xl shadow-2xl max-w-3xl w-full max-h-[85vh] overflow-hidden flex flex-col animate-scale-in"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between p-4.5 border-b border-border bg-gray-50">
              <span className="text-xs font-extrabold text-text-primary flex items-center gap-2">
                <FileCheck className="text-emerald-500 w-4 h-4" />
                Document File Preview
              </span>
              <button 
                onClick={() => setViewDocUrl(null)}
                className="text-text-tertiary hover:text-text-primary p-1 rounded-lg hover:bg-gray-200 transition-all text-sm font-bold"
              >
                ✕
              </button>
            </div>
            
            <div className="flex-1 p-6 flex items-center justify-center overflow-auto bg-slate-900/5 max-h-[70vh]">
              {viewDocUrl.startsWith('data:image') || viewDocUrl.includes('/uploads/') || (viewDocUrl.startsWith('http') && !viewDocUrl.toLowerCase().endsWith('.pdf')) ? (
                viewDocUrl.toLowerCase().includes('.mp4') || viewDocUrl.toLowerCase().includes('.webm') ? (
                  <video src={viewDocUrl} controls className="max-w-full max-h-[60vh] rounded-lg shadow-sm" crossOrigin="anonymous" />
                ) : (
                  <img src={viewDocUrl} alt="Document" className="max-w-full max-h-[60vh] object-contain rounded-lg shadow-sm" crossOrigin="anonymous" />
                )
              ) : viewDocUrl.startsWith('data:application/pdf') || viewDocUrl.toLowerCase().endsWith('.pdf') ? (
                <iframe src={viewDocUrl} className="w-full h-[60vh] rounded-lg border border-border bg-white" />
              ) : (
                <div className="text-center py-10 space-y-3">
                  <p className="text-text-secondary font-bold text-sm">Preview not supported natively inside browser browser.</p>
                  <a 
                    href={viewDocUrl} 
                    target="_blank" 
                    rel="noreferrer" 
                    className="inline-flex items-center gap-1.5 text-primary hover:underline font-bold text-xs"
                  >
                    Open link in new tab
                  </a>
                </div>
              )}
            </div>
            
            <div className="p-4 border-t border-border bg-gray-50 flex justify-end">
              <button 
                onClick={() => setViewDocUrl(null)}
                className="px-5 py-2 text-xs font-bold text-text-secondary hover:text-text-primary transition-colors bg-white border border-gray-200 rounded-xl"
              >
                Close Preview
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CV Preview Modal */}
      {previewCv && (() => {
        const PrevTemplate = getTemplateComponent(previewCv.templateId);
        return (
          <div 
            className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[60] flex items-center justify-center p-4 animate-fade-in"
            onClick={() => setPreviewCv(null)}
          >
            <div 
              className="bg-white rounded-[2rem] shadow-2xl max-w-4xl w-full max-h-[90vh] overflow-hidden flex flex-col animate-scale-in"
              onClick={e => e.stopPropagation()}
            >
              {/* Modal Header */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between p-4.5 border-b border-border bg-gray-50/50 gap-4">
                <div className="flex items-center gap-3">
                  <div className="p-2.5 bg-emerald-50 border border-emerald-100 text-emerald-600 rounded-xl">
                    <FileText size={18} />
                  </div>
                  <div>
                    <h3 className="font-extrabold text-text-primary text-sm">CV Preview</h3>
                    <p className="text-xs text-text-tertiary">{previewCv.candidate.passportData?.givenNames} {previewCv.candidate.passportData?.surname}</p>
                  </div>
                </div>
                
                {/* Download and Close Actions */}
                <div className="flex items-center gap-2">
                  <button
                    disabled={isDownloading}
                    onClick={() => requestSingleDownload('pdf')}
                    className="flex items-center gap-1.5 px-3 py-1.5 bg-red-50 hover:bg-red-100 text-red-600 border border-red-100 rounded-xl text-xs font-black transition-all cursor-pointer disabled:opacity-50"
                  >
                    {isDownloading ? <Loader2 size={12} className="animate-spin" /> : <FileCheck size={12} />}
                    PDF
                  </button>
                  <button
                    disabled={isDownloading}
                    onClick={() => requestSingleDownload('jpg')}
                    className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-600 border border-emerald-100 rounded-xl text-xs font-black transition-all cursor-pointer disabled:opacity-50"
                  >
                    {isDownloading ? <Loader2 size={12} className="animate-spin" /> : <ImageIcon size={12} />}
                    JPG
                  </button>
                  <button
                    disabled={isDownloading}
                    onClick={() => requestSingleDownload('doc')}
                    className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-600 border border-blue-100 rounded-xl text-xs font-black transition-all cursor-pointer disabled:opacity-50"
                  >
                    {isDownloading ? <Loader2 size={12} className="animate-spin" /> : <FileText size={12} />}
                    DOCX
                  </button>
                  <button 
                    onClick={() => setPreviewCv(null)}
                    className="text-text-tertiary hover:text-text-primary p-2 rounded-lg hover:bg-gray-100 font-bold transition-all text-sm cursor-pointer ml-1"
                  >
                    ✕
                  </button>
                </div>
              </div>

              {/* Preview Content */}
              <div className="flex-1 overflow-y-auto p-6 bg-slate-100/30 flex justify-center items-start">
                <div className="w-[800px] shrink-0 bg-white shadow-lg relative border border-border" ref={cvRenderRef}>
                  {previewCv.candidate && (
                    <PrevTemplate
                      candidate={makeSafeCandidate(previewCv.candidate)}
                      facePhoto={getFileUrl(previewCv.candidate?.facePhotoUrl || previewCv.candidate?.passportImageUrl)}
                      fullBodyPhoto={getFileUrl(previewCv.candidate?.fullBodyPhotoUrl)}
                    />
                  )}
                </div>
              </div>

              {/* Modal Footer */}
              <div className="p-4 border-t border-border bg-gray-50/50 flex justify-end">
                <button 
                  onClick={() => setPreviewCv(null)}
                  className="px-5 py-2 rounded-xl bg-white border border-gray-200 hover:bg-gray-50 text-xs font-bold text-gray-750 transition-colors cursor-pointer"
                >
                  Close Preview
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {renderDropdownPortal()}

      <DownloadOptionModal
        isOpen={!!pendingDownload}
        format={pendingDownload?.format || 'pdf'}
        candidateCount={1}
        candidateName={pendingDownload?.candidateName}
        onClose={() => setPendingDownload(null)}
        onSelect={(includeVideo) => {
          if (!pendingDownload) return;
          const format = pendingDownload.format;
          setPendingDownload(null);
          handleDownloadCV(format, includeVideo);
        }}
      />

    </div>
  );
}

// Simple Helper detail list item components
function DetailItem({ icon: Icon, label, value }: { icon: any; label: string; value: string | number | undefined }) {
  return (
    <div className="flex flex-col py-2.5 px-3.5 bg-white border border-gray-100 rounded-2xl">
      <div className="flex items-center gap-1.5 mb-0.5 text-text-tertiary">
        <Icon size={12} className="opacity-75" />
        <span className="text-[9px] uppercase tracking-wider font-extrabold">{label}</span>
      </div>
      <span className="text-sm font-bold text-text-primary truncate">{value || '—'}</span>
    </div>
  );
}
