'use client';

import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { ClipboardList, Loader2, MoreVertical, CheckCircle, Trash2, Edit3, Eye, Search, Flag, CalendarDays, X, Plus } from 'lucide-react';
import Badge from '@/components/ui/Badge';
import { api } from '@/lib/api';
import Input from '@/components/ui/Input';
import { Candidate } from '@/types';
import { TableSkeleton } from '@/components/ui/TableSkeleton';
import { cn } from '@/lib/utils';

import { useCandidates } from '@/hooks/useCandidates';
import { useBrokers } from '@/hooks/useBrokers';
import { useQueryClient } from '@tanstack/react-query';
import { getTemplateOptionsForAgency, getUserMajorAgency, resolveCandidateOfficeId } from '@/lib/cv-templates';
import { useSession } from '@/lib/auth-client';

function DirectRegistrationModal({ onClose, onSuccess, brokers }: { onClose: () => void, onSuccess: () => void, brokers: any[] }) {
  const { data: session } = useSession();
  const userAgency = getUserMajorAgency(session?.user);
  const templateOptions = getTemplateOptionsForAgency(userAgency);
  // Basic & Visa Info
  const [fullName, setFullName] = React.useState('');
  const [passportNumber, setPassportNumber] = React.useState('');
  const [agency, setAgency] = React.useState(templateOptions[0]?.id || 'rawasi');
  const [visaOrContractNumber, setVisaOrContractNumber] = React.useState('');
  const [visaDate, setVisaDate] = React.useState('');
  const [job, setJob] = React.useState('HOUSE MAID');
  const [brokerId, setBrokerId] = React.useState('');

  // Personal Info (needed for contracts)
  const [gender, setGender] = React.useState('Female');
  const [religion, setReligion] = React.useState('Muslim');
  const [maritalStatus, setMaritalStatus] = React.useState('Single');
  const [numberOfChildren, setNumberOfChildren] = React.useState(0);
  const [phone, setPhone] = React.useState('');
  const [city, setCity] = React.useState('');
  const [educationLevel, setEducationLevel] = React.useState('SECONDARY SCHOOL');

  // Languages & Skills
  const [selectedLanguages, setSelectedLanguages] = React.useState<string[]>([]);
  const [selectedSkills, setSelectedSkills] = React.useState<string[]>([]);

  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const handleCheckboxChange = (val: string, list: string[], setter: (val: string[]) => void) => {
    if (list.includes(val)) {
      setter(list.filter(item => item !== val));
    } else {
      setter([...list, val]);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fullName || !passportNumber) {
      setError("Full Name and Passport Number are required.");
      return;
    }
    setIsSubmitting(true);
    setError(null);

    const nameParts = fullName.trim().split(/\s+/);
    let givenNames = '';
    let surname = '';
    if (nameParts.length >= 3) {
      givenNames = nameParts.slice(0, 2).join(' ');
      surname = nameParts.slice(2).join(' ');
    } else if (nameParts.length === 2) {
      givenNames = nameParts[0];
      surname = nameParts[1];
    } else {
      givenNames = nameParts[0] || '';
    }

    try {
      const { api } = await import('@/lib/api');
      
      // Create candidate — shelfId, salary, price are auto-handled by server
      const response = await api('/api/candidates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          passportData: {
            passportNumber,
            surname,
            givenNames,
            dateOfBirth: new Date('1995-01-01').toISOString(),
            gender,
            nationality: 'ETHIOPIAN',
            issuingCountry: 'ETHIOPIA',
            dateOfIssue: new Date().toISOString(),
            dateOfExpiry: new Date(new Date().setFullYear(new Date().getFullYear() + 5)).toISOString(),
            placeOfBirth: city || 'N/A'
          },
          personalInfo: {
            job,
            salary: '1000SR',
            medicalStatus: 'Pending',
            biometricStatus: 'Pending',
            religion,
            maritalStatus,
            numberOfChildren,
            height: '160',
            weight: '55',
            phone,
            email: `${passportNumber.toLowerCase()}@sky-agency.com`,
            address: city,
            city,
            educationLevel,
            languages: selectedLanguages,
            skills: selectedSkills,
            brokerId: brokerId || null
          },
          agency,
          visaOrContractNumber: visaOrContractNumber || null,
          visaDate: visaDate ? new Date(visaDate).toISOString() : null,
          isRequested: true,
          visaSelected: true,
          status: 'visa selected',
          agencyStatus: 'Under Process'
        }),
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || 'Failed to save candidate');
      }

      const createdCandidate = await response.json();

      // Automatically generate CV record for the selected agency template
      if (agency) {
        await api('/api/generated-cvs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            candidateId: createdCandidate.id,
            templateId: agency.toLowerCase(),
            facePhotoUrl: null,
            fullBodyPhotoUrl: null
          })
        });
      }

      onSuccess();
    } catch (err: any) {
      setError(err.message || 'Something went wrong');
    } finally {
      setIsSubmitting(false);
    }
  };

  const jobOptions = ['HOUSE MAID', 'DRIVER', 'BABYSITTER', 'COOK', 'NURSE', 'CLEANER', 'CAREGIVER'];
  const religionOptions = ['Muslim', 'Christian', 'Other'];
  const maritalOptions = ['Single', 'Married', 'Divorced', 'Widowed'];
  const skillOptions = [
    'BABY SITTING', 'CHILDREN CARE', 'TUTORING', 'COMPUTER', 
    'CLEANING', 'WASHING', 'IRONING', 'COOKING', 
    'ARABIC COOKING', 'SEWING', 'DRIVING', 'DISABLED CARE'
  ];
  const educationOptions = ['PRIMARY', 'SECONDARY SCHOOL', 'HIGH SCHOOL', 'DIPLOMA', 'DEGREE'];
  const langOptions = ['ENGLISH', 'ARABIC', 'AMHARIC', 'OROMO'];

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4 animate-in fade-in">
      <div className="bg-surface w-full max-w-2xl rounded-2xl shadow-xl flex flex-col max-h-[90vh]">
        <div className="flex justify-between items-center p-5 border-b border-border">
          <div>
            <h2 className="text-xl font-bold text-text-primary">Add Visa Selected Candidate</h2>
            <p className="text-xs text-text-tertiary mt-0.5">For candidates already selected — skip registration, go straight to contracts & invoices</p>
          </div>
          <button onClick={onClose} className="p-2 text-text-tertiary hover:text-text-primary rounded-xl hover:bg-gray-100"><X size={20} /></button>
        </div>

        <form onSubmit={handleSubmit} className="overflow-y-auto p-6 space-y-6 flex-1">
          {error && <div className="p-3 bg-red-50 text-red-600 rounded-xl border border-red-100 text-sm">{error}</div>}

          {/* ── SECTION 1: IDENTITY & VISA ── */}
          <div>
            <h3 className="text-xs font-bold text-text-tertiary uppercase tracking-widest mb-3">Identity & Visa Details</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-text-secondary uppercase tracking-wider mb-1.5">Full Name *</label>
                <input required type="text" value={fullName} onChange={e => setFullName(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-border bg-white text-sm focus:outline-none focus:border-primary" placeholder="e.g. ABEBE TADESSE YOHANNES" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-text-secondary uppercase tracking-wider mb-1.5">Passport Number *</label>
                <input required type="text" value={passportNumber} onChange={e => setPassportNumber(e.target.value.toUpperCase())} className="w-full px-3 py-2 rounded-xl border border-border bg-white text-sm focus:outline-none focus:border-primary" placeholder="e.g. EP1234567" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-text-secondary uppercase tracking-wider mb-1.5">CV Agency (Template) *</label>
                <select required value={agency} onChange={e => setAgency(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-border bg-white text-sm focus:outline-none focus:border-primary">
                  {templateOptions.map(opt => (
                    <option key={opt.id} value={opt.id}>{opt.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-text-secondary uppercase tracking-wider mb-1.5">Job / Profession *</label>
                <select required value={job} onChange={e => setJob(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-border bg-white text-sm focus:outline-none focus:border-primary">
                  {jobOptions.map(j => <option key={j} value={j}>{j}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-text-secondary uppercase tracking-wider mb-1.5">Visa / Contract Number</label>
                <input type="text" value={visaOrContractNumber} onChange={e => setVisaOrContractNumber(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-border bg-white text-sm focus:outline-none focus:border-primary" placeholder="e.g. 4001234567" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-text-secondary uppercase tracking-wider mb-1.5">Visa Date</label>
                <input type="date" value={visaDate} onChange={e => setVisaDate(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-border bg-white text-sm focus:outline-none focus:border-primary" />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-text-secondary uppercase tracking-wider mb-1.5">Broker / Source</label>
                <select value={brokerId} onChange={e => setBrokerId(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-border bg-white text-sm focus:outline-none focus:border-primary">
                  <option value="">Direct Registration (No Broker)</option>
                  {brokers.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              </div>
            </div>
          </div>

          {/* ── SECTION 2: PERSONAL (for contract tracking) ── */}
          <div>
            <h3 className="text-xs font-bold text-text-tertiary uppercase tracking-widest mb-3">Personal Details (for contracts)</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-text-secondary uppercase tracking-wider mb-1.5">Gender *</label>
                <select value={gender} onChange={e => setGender(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-border bg-white text-sm focus:outline-none focus:border-primary">
                  <option value="Female">Female</option>
                  <option value="Male">Male</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-text-secondary uppercase tracking-wider mb-1.5">Religion *</label>
                <select value={religion} onChange={e => setReligion(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-border bg-white text-sm focus:outline-none focus:border-primary">
                  {religionOptions.map(r => <option key={r} value={r}>{r}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-text-secondary uppercase tracking-wider mb-1.5">Marital Status *</label>
                <select value={maritalStatus} onChange={e => setMaritalStatus(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-border bg-white text-sm focus:outline-none focus:border-primary">
                  {maritalOptions.map(m => <option key={m} value={m}>{m}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-text-secondary uppercase tracking-wider mb-1.5">Number of Children</label>
                <input type="number" value={numberOfChildren} onChange={e => setNumberOfChildren(parseInt(e.target.value) || 0)} className="w-full px-3 py-2 rounded-xl border border-border bg-white text-sm focus:outline-none focus:border-primary" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-text-secondary uppercase tracking-wider mb-1.5">Phone Number *</label>
                <input required type="text" value={phone} onChange={e => setPhone(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-border bg-white text-sm focus:outline-none focus:border-primary" placeholder="e.g. +251 9..." />
              </div>
              <div>
                <label className="block text-xs font-semibold text-text-secondary uppercase tracking-wider mb-1.5">City *</label>
                <input required type="text" value={city} onChange={e => setCity(e.target.value.toUpperCase())} className="w-full px-3 py-2 rounded-xl border border-border bg-white text-sm focus:outline-none focus:border-primary" placeholder="e.g. ADDIS ABABA" />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-text-secondary uppercase tracking-wider mb-1.5">Education Level *</label>
                <select value={educationLevel} onChange={e => setEducationLevel(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-border bg-white text-sm focus:outline-none focus:border-primary">
                  {educationOptions.map(e => <option key={e} value={e}>{e}</option>)}
                </select>
              </div>
            </div>
          </div>

          {/* ── SECTION 3: LANGUAGES & SKILLS ── */}
          <div>
            <h3 className="text-xs font-bold text-text-tertiary uppercase tracking-widest mb-3">Languages & Skills</h3>
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-text-secondary uppercase tracking-wider mb-2">Languages</label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-gray-50 p-3 rounded-xl border border-border">
                  {langOptions.map(lang => (
                    <label key={lang} className="flex items-center gap-2 text-sm text-text-secondary hover:text-text-primary cursor-pointer">
                      <input type="checkbox" checked={selectedLanguages.includes(lang)} onChange={() => handleCheckboxChange(lang, selectedLanguages, setSelectedLanguages)} className="accent-primary rounded" />
                      <span>{lang}</span>
                    </label>
                  ))}
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-text-secondary uppercase tracking-wider mb-2">Skills</label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 bg-gray-50 p-3 rounded-xl border border-border">
                  {skillOptions.map(skill => (
                    <label key={skill} className="flex items-center gap-2 text-sm text-text-secondary hover:text-text-primary cursor-pointer">
                      <input type="checkbox" checked={selectedSkills.includes(skill)} onChange={() => handleCheckboxChange(skill, selectedSkills, setSelectedSkills)} className="accent-primary rounded" />
                      <span>{skill}</span>
                    </label>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </form>

        {/* Footer */}
        <div className="p-5 border-t border-border bg-gray-50 flex justify-end gap-3 rounded-b-2xl">
          <button type="button" onClick={onClose} className="px-4 py-2 bg-white border border-gray-300 text-text-secondary rounded-xl text-sm font-medium hover:bg-gray-50 transition-colors cursor-pointer">Cancel</button>
          <button
            type="submit"
            onClick={handleSubmit}
            disabled={isSubmitting}
            className="px-5 py-2 bg-primary text-white rounded-xl text-sm font-medium hover:bg-primary/90 transition-colors disabled:opacity-50 flex items-center gap-2 cursor-pointer"
          >
            {isSubmitting ? <Loader2 size={16} className="animate-spin" /> : <ClipboardList size={16} />}
            Add Candidate
          </button>
        </div>
      </div>
    </div>
  );
}

export default function RequestedPage() {
  const router = useRouter();
  const { data: session } = useSession();
  const TEMPLATES = getTemplateOptionsForAgency(getUserMajorAgency(session?.user));
  const { candidates: allCandidates, isLoading, mutate } = useCandidates(true);
  const { brokers } = useBrokers();
  const queryClient = useQueryClient();
  const [searchQuery, setSearchQuery] = useState('');
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const [menuCoords, setMenuCoords] = useState<{ top: number; left: number } | null>(null);
  const [viewDoc, setViewDoc] = useState<string | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [deployDateModal, setDeployDateModal] = useState<{ candidateId: string; name: string; currentDate: string } | null>(null);
  const [deployDateValue, setDeployDateValue] = useState('');
  const [cancelVisaModalId, setCancelVisaModalId] = useState<string | null>(null);
  const [cancelVisaReason, setCancelVisaReason] = useState('');

  const [selectedCandidateForAgency, setSelectedCandidateForAgency] = useState<string | null>(null);
  const [isSettingAgency, setIsSettingAgency] = useState(false);
  const [showDirectRegistrationModal, setShowDirectRegistrationModal] = useState(false);

  const handleSetAgency = async (candidateId: string, templateId: string) => {
    setIsSettingAgency(true);
    try {
      const cand = allCandidates.find(c => c.id === candidateId);
      const brokerName = (cand?.broker?.name || cand?.personalInfo?.brokerId || '').toLowerCase().trim();
      const isCalling = brokerName === 'calling' || brokerName === 'calling-broker' || cand?.personalInfo?.job === 'Calling';

      const res = isCalling
        ? await api(`/api/candidates/${candidateId}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ agency: templateId })
          })
        : await api('/api/generated-cvs', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              candidateId,
              templateId,
              facePhotoUrl: cand?.facePhotoUrl || null,
              fullBodyPhotoUrl: cand?.fullBodyPhotoUrl || null
            })
          });
      if (!res.ok) {
        const errorData = await res.json();
        throw new Error(errorData.error || 'Failed to set agency');
      }
      
      mutate(); // Trigger cache clear and refetch candidates list
      setSelectedCandidateForAgency(null);
    } catch (err: any) {
      alert(err.message || 'Error setting agency');
    } finally {
      setIsSettingAgency(false);
    }
  };

  const handleGenerateReport = async () => {
    if (candidates.length === 0) {
      alert("No visa selected candidates to generate report.");
      return;
    }
    setIsGenerating(true);
    try {
      const html2pdf = (await import('html2pdf.js')).default;
      
      // Create element container
      const element = document.createElement('div');
      element.style.padding = '20px';
      element.style.fontFamily = 'Inter, system-ui, sans-serif';
      element.style.color = '#1e293b';
      element.style.backgroundColor = '#ffffff';

      // Header Banner - COOL STAFF
      const header = document.createElement('div');
      header.style.backgroundColor = '#2563eb';
      header.style.color = '#ffffff';
      header.style.textAlign = 'center';
      header.style.padding = '14px 20px';
      header.style.fontSize = '24px';
      header.style.fontWeight = '800';
      header.style.letterSpacing = '0.05em';
      header.style.borderRadius = '8px 8px 0 0';
      header.style.border = '2px solid #2563eb';
      header.innerText = 'COOL STAFF';
      element.appendChild(header);

      // Table container
      const table = document.createElement('table');
      table.style.width = '100%';
      table.style.borderCollapse = 'collapse';
      table.style.marginTop = '0px';
      table.style.border = '2px solid #cbd5e1';

      // Table Header Row
      const thead = document.createElement('thead');
      const headerRow = document.createElement('tr');
      headerRow.style.backgroundColor = '#1b4332'; // Forest green
      headerRow.style.color = '#ffffff';
      headerRow.style.fontSize = '12px';
      headerRow.style.fontWeight = 'bold';
      headerRow.style.textAlign = 'left';

      const columns = ['NO', 'NAME', 'DATE', 'MEDICAL', 'COC', 'TICKET', 'AGENT'];
      columns.forEach((col) => {
        const th = document.createElement('th');
        th.style.padding = '12px 10px';
        th.style.border = '1px solid #cbd5e1';
        th.style.fontSize = '11px';
        th.style.fontWeight = '800';
        th.style.textTransform = 'uppercase';
        th.style.letterSpacing = '0.05em';
        if (col === 'NO' || col === 'DATE' || col === 'MEDICAL') {
          th.style.textAlign = 'center';
        } else {
          th.style.textAlign = 'left';
        }
        th.innerText = col;
        headerRow.appendChild(th);
      });
      thead.appendChild(headerRow);
      table.appendChild(thead);

      // Table Body
      const tbody = document.createElement('tbody');
      candidates.forEach((c, index) => {
        const row = document.createElement('tr');
        row.style.fontSize = '11px';
        row.style.borderBottom = '1px solid #cbd5e1';
        row.style.backgroundColor = index % 2 === 0 ? '#ffffff' : '#f8fafc';

        // 1. NO
        const tdNo = document.createElement('td');
        tdNo.style.padding = '10px';
        tdNo.style.border = '1px solid #cbd5e1';
        tdNo.style.textAlign = 'center';
        tdNo.style.fontWeight = '600';
        tdNo.style.color = '#475569';
        tdNo.innerText = String(index + 1);
        row.appendChild(tdNo);

        // 2. NAME (in uppercase)
        const tdName = document.createElement('td');
        tdName.style.padding = '10px';
        tdName.style.border = '1px solid #cbd5e1';
        tdName.style.fontWeight = '700';
        tdName.style.color = '#1e3a8a';
        
        const medStatus = (c.personalInfo.medicalStatus || 'Pending').toUpperCase();
        if (medStatus === 'FIT') {
          tdName.style.backgroundColor = '#ecfdf5';
        } else if (medStatus === 'UNFIT') {
          tdName.style.backgroundColor = '#fef2f2';
        } else {
          tdName.style.backgroundColor = '#fffbeb';
        }
        tdName.innerText = `${c.passportData?.givenNames} ${c.passportData?.surname}`.toUpperCase();
        row.appendChild(tdName);

        // 3. DATE
        const tdDate = document.createElement('td');
        tdDate.style.padding = '10px';
        tdDate.style.border = '1px solid #cbd5e1';
        tdDate.style.textAlign = 'center';
        tdDate.style.color = '#334155';
        tdDate.innerText = c.visaDate 
          ? new Date(c.visaDate).toLocaleDateString()
          : c.registeredAt 
            ? new Date(c.registeredAt).toLocaleDateString()
            : '—';
        row.appendChild(tdDate);

        // 4. MEDICAL
        const tdMedical = document.createElement('td');
        tdMedical.style.padding = '10px';
        tdMedical.style.border = '1px solid #cbd5e1';
        tdMedical.style.textAlign = 'center';
        tdMedical.style.fontWeight = '800';
        if (medStatus === 'FIT') {
          tdMedical.style.color = '#059669';
          tdMedical.innerText = 'FIT';
        } else if (medStatus === 'UNFIT') {
          tdMedical.style.color = '#dc2626';
          tdMedical.innerText = 'NO';
        } else {
          tdMedical.style.color = '#d97706';
          tdMedical.innerText = 'PROGRESS';
        }
        row.appendChild(tdMedical);

        // 5. COC
        const tdCoc = document.createElement('td');
        tdCoc.style.padding = '10px';
        tdCoc.style.border = '1px solid #cbd5e1';
        tdCoc.style.color = '#475569';
        tdCoc.innerText = c.cocDocumentUrl ? 'YES' : '—';
        row.appendChild(tdCoc);

        // 6. TICKET
        const tdTicket = document.createElement('td');
        tdTicket.style.padding = '10px';
        tdTicket.style.border = '1px solid #cbd5e1';
        tdTicket.style.color = '#475569';
        tdTicket.innerText = c.visaOrContractNumber || '—';
        row.appendChild(tdTicket);

        // 7. AGENT
        const tdAgent = document.createElement('td');
        tdAgent.style.padding = '10px';
        tdAgent.style.border = '1px solid #cbd5e1';
        tdAgent.style.fontWeight = '600';
        tdAgent.style.color = '#334155';
        tdAgent.innerText = c.broker?.name || '—';
        row.appendChild(tdAgent);

        tbody.appendChild(row);
      });
      table.appendChild(tbody);
      element.appendChild(table);

      // Footer notice
      const footer = document.createElement('div');
      footer.style.textAlign = 'right';
      footer.style.fontSize = '9px';
      footer.style.color = '#94a3b8';
      footer.style.marginTop = '15px';
      footer.innerText = `Generated on ${new Date().toLocaleDateString()} ${new Date().toLocaleTimeString()} • Page 1 of 1`;
      element.appendChild(footer);

      const opt = {
        margin: 10,
        filename: `sky-visa-selected-report-${new Date().toISOString().split('T')[0]}.pdf`,
        image: { type: 'jpeg', quality: 0.98 },
        html2canvas: { scale: 2, useCORS: true, letterRendering: true },
        jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' }
      } as any;

      await html2pdf().from(element).set(opt).save();
    } catch (err) {
      console.error(err);
      alert("Failed to download PDF report. Please try again.");
    } finally {
      setIsGenerating(false);
    }
  };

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

  const candidates = (Array.isArray(allCandidates) ? allCandidates : [])
    .filter(c => c.isRequested)
    .sort((a, b) => {
      const dateA = a.visaDate ? new Date(a.visaDate).getTime() : (a.registeredAt ? new Date(a.registeredAt).getTime() : 0);
      const dateB = b.visaDate ? new Date(b.visaDate).getTime() : (b.registeredAt ? new Date(b.registeredAt).getTime() : 0);
      return dateB - dateA;
    });

  const handleCancelVisaClick = (c: any) => {
    setOpenMenuId(null);
    if (c.isInvoiceDelivered) {
      alert("This candidate's invoice is already delivered. You cannot cancel the visa.");
      return;
    }
    if (c.hasInvoice) {
      alert("An invoice has already been generated for this candidate. You cannot cancel the visa.");
      return;
    }
    setCancelVisaModalId(c.id);
    setCancelVisaReason('');
  };

  const cancelVisa = async (id: string) => {
    try {
      const res = await api(`/api/candidates/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          isRequested: false, 
          visaSelected: false, 
          visaOrContractNumber: null,
          status: 'pending'
        }),
      });
      if (!res.ok) throw new Error();
      mutate(prev => prev.map(cand => cand.id === id ? { 
        ...cand, 
        isRequested: false, 
        visaSelected: false, 
        visaOrContractNumber: null,
        status: 'pending'
      } : cand));
      setCancelVisaModalId(null);
      setCancelVisaReason('');
      queryClient.invalidateQueries({ queryKey: ['brokers'] });
    } catch { alert('Failed to update status'); }
  };

  const deleteCandidate = async (id: string) => {
    setOpenMenuId(null);
    if (!confirm('Are you sure you want to delete this candidate?')) return;
    try {
      const res = await api(`/api/candidates/${id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error();
      mutate(prev => prev.filter(c => c.id !== id));
      queryClient.invalidateQueries({ queryKey: ['brokers'] });
    } catch { alert('Failed to delete candidate'); }
  };

  const openDeployDateModal = (c: Candidate) => {
    setOpenMenuId(null);
    const currentDate = c.deployedDate ? new Date(c.deployedDate).toISOString().split('T')[0] : '';
    setDeployDateValue(currentDate);
    setDeployDateModal({
      candidateId: c.id,
      name: `${c.passportData?.givenNames} ${c.passportData?.surname}`,
      currentDate,
    });
  };

  const saveDeployedDate = async () => {
    if (!deployDateModal) return;
    try {
      const res = await api(`/api/candidates/${deployDateModal.candidateId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deployedDate: deployDateValue || null }),
      });
      if (!res.ok) throw new Error();
      mutate(prev => prev.map(cand => cand.id === deployDateModal.candidateId ? { ...cand, deployedDate: deployDateValue || null } : cand));
      queryClient.invalidateQueries({ queryKey: ['deployments'] });
      setDeployDateModal(null);
    } catch {
      alert('Failed to save deployment date');
    }
  };

  const [currentPage, setCurrentPage] = useState(1);
  const ITEMS_PER_PAGE = 10;

  const [processTab, setProcessTab] = useState<'pending' | 'arrived'>('pending');

  const pendingCount = (Array.isArray(candidates) ? candidates : []).filter(c => c.processStatus !== 'Arrived').length;
  const arrivedCount = (Array.isArray(candidates) ? candidates : []).filter(c => c.processStatus === 'Arrived').length;

  const filtered = (Array.isArray(candidates) ? candidates : []).filter(c => {
    const isArrived = c.processStatus === 'Arrived';
    if (processTab === 'arrived' && !isArrived) return false;
    if (processTab === 'pending' && isArrived) return false;

    const name = `${c.passportData?.givenNames ?? ''} ${c.passportData?.surname ?? ''}`.toLowerCase();
    return name.includes(searchQuery.toLowerCase()) || (c.passportData?.passportNumber ?? '').toLowerCase().includes(searchQuery.toLowerCase());
  });

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, processTab]);

  const totalPages = Math.ceil(filtered.length / ITEMS_PER_PAGE);
  const paginated = filtered.slice((currentPage - 1) * ITEMS_PER_PAGE, currentPage * ITEMS_PER_PAGE);

  return (
    <div className="space-y-6 animate-fade-in pb-10">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-text-primary flex items-center gap-3">
            <div className="p-2 rounded-xl bg-green-50"><ClipboardList size={22} className="text-green-600" /></div>
            Requested Candidates
          </h1>
          <p className="text-text-secondary mt-1 ml-12">Candidates marked as requested — remove to unrequest</p>
        </div>

        <div className="flex items-center gap-3">
          {/* Add Candidate Button */}
          <button
            onClick={() => setShowDirectRegistrationModal(true)}
            className="flex items-center justify-center gap-2 bg-white border border-border text-text-primary hover:border-primary/50 font-bold px-5 py-3 rounded-2xl shadow-sm transition-all duration-300 hover:scale-[1.02] active:scale-[0.98] shrink-0 cursor-pointer"
          >
            <Plus size={18} />
            <span>Add Candidate</span>
          </button>

          {/* Generate Report Button */}
          <button
            disabled={isGenerating}
            onClick={handleGenerateReport}
            className="flex items-center justify-center gap-2 bg-primary hover:bg-primary-dark disabled:bg-primary/60 text-white font-bold px-5 py-3 rounded-2xl shadow-lg shadow-primary/20 transition-all duration-300 hover:scale-[1.02] active:scale-[0.98] disabled:scale-100 disabled:cursor-not-allowed shrink-0 cursor-pointer"
          >
            {isGenerating ? (
              <>
                <Loader2 size={18} className="animate-spin" />
                <span>Generating PDF...</span>
              </>
            ) : (
              <>
                <ClipboardList size={18} />
                <span>Generate Report</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Process Filter Tabs */}
      <div className="flex items-center gap-3">
        <button
          onClick={() => setProcessTab('pending')}
          className={cn(
            "flex items-center gap-2.5 px-5 py-2.5 rounded-2xl text-xs font-bold transition-all cursor-pointer",
            processTab === 'pending'
              ? "bg-primary text-white shadow-lg shadow-primary/20 scale-[1.02]"
              : "bg-surface text-text-secondary hover:bg-gray-100 border border-border/50"
          )}
        >
          <span>Visa Selected</span>
          <span className={cn(
            "px-2.5 py-0.5 rounded-full text-[11px] font-black",
            processTab === 'pending' ? "bg-white/20 text-white" : "bg-gray-200 text-gray-700"
          )}>
            {pendingCount}
          </span>
        </button>

        <button
          onClick={() => setProcessTab('arrived')}
          className={cn(
            "flex items-center gap-2.5 px-5 py-2.5 rounded-2xl text-xs font-bold transition-all cursor-pointer",
            processTab === 'arrived'
              ? "bg-emerald-600 text-white shadow-lg shadow-emerald-600/20 scale-[1.02]"
              : "bg-surface text-text-secondary hover:bg-gray-100 border border-border/50"
          )}
        >
          <span>Arrived</span>
          <span className={cn(
            "px-2.5 py-0.5 rounded-full text-[11px] font-black",
            processTab === 'arrived' ? "bg-white/20 text-white" : "bg-gray-200 text-gray-700"
          )}>
            {arrivedCount}
          </span>
        </button>
      </div>

      {/* Stats Counter Box */}
      {!isLoading && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="bg-surface rounded-2xl border border-border/30 p-5 flex items-center gap-4 shadow-[0_8px_30px_rgb(0,0,0,0.02)]">
            <div className="p-3 bg-green-50 rounded-xl border border-green-100">
              <ClipboardList className="text-green-600" size={24} />
            </div>
            <div>
              <p className="text-xs font-bold text-text-tertiary uppercase tracking-wider">Total Candidates</p>
              <p className="text-2xl font-black text-text-primary mt-0.5">{filtered.length}</p>
            </div>
          </div>
        </div>
      )}

      <div className="w-full md:w-96">
        <Input placeholder="Search by name or passport..." value={searchQuery} onChange={e => setSearchQuery(e.target.value)} />
      </div>

      <div className="bg-surface rounded-[2rem] border border-border/30 shadow-[0_8px_30px_rgb(0,0,0,0.02)] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-gray-50/50 border-b border-border/30 text-[10px] uppercase tracking-wider font-bold text-text-tertiary/90">
                <th className="px-6 py-4 font-semibold">No.</th>
                <th className="px-6 py-4 font-semibold">Shelf ID</th>
                <th className="px-6 py-4 font-semibold">Candidate</th>
                <th className="px-6 py-4 font-semibold">Passport No.</th>
                <th className="px-6 py-4 font-semibold">CV Agency</th>
                <th className="px-6 py-4 font-semibold hidden xl:table-cell">Selected Date</th>
                <th className="px-6 py-4 font-semibold">Status</th>
                <th className="px-6 py-4 font-semibold">Process</th>
                <th className="px-6 py-4 font-semibold">Medical</th>
                <th className="px-6 py-4 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/20">
              {isLoading ? (
                <tr>
                  <td colSpan={9} className="px-6 py-12 text-center">
                    <div className="flex flex-col items-center gap-3">
                      <Loader2 size={32} className="text-primary animate-spin" />
                      <p className="text-sm font-medium text-text-tertiary">Loading candidates...</p>
                    </div>
                  </td>
                </tr>
              ) : filtered.length > 0 ? (
                paginated.map((c, index) => {
                  const rollNumber = (currentPage - 1) * ITEMS_PER_PAGE + index + 1;
                  
                  // Calculate days elapsed since visa selection
                  const targetDate = c.visaDate ? new Date(c.visaDate) : (c.registeredAt ? new Date(c.registeredAt) : null);
                  let daysAgoText = 'Pending';
                  if (targetDate) {
                    const now = new Date();
                    now.setHours(0, 0, 0, 0);
                    const selected = new Date(targetDate);
                    selected.setHours(0, 0, 0, 0);
                    const diffTime = now.getTime() - selected.getTime();
                    const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));
                    if (diffDays <= 0) {
                      daysAgoText = 'Today';
                    } else if (diffDays === 1) {
                      daysAgoText = '1 day';
                    } else {
                      daysAgoText = `${diffDays} days`;
                    }
                  }

                  return (
                    <tr key={c.id} className="hover:bg-gray-50/30 transition-colors">
                      {/* No. (Roll number) */}
                      <td className="px-6 py-4 whitespace-nowrap text-sm font-bold text-text-secondary">
                        {rollNumber}
                      </td>

                      {/* Shelf ID */}
                      <td className="px-6 py-4 whitespace-nowrap">
                        <div className="px-2.5 py-1 bg-gray-100 text-gray-700 rounded-lg text-xs font-mono font-bold inline-block border border-gray-200 shadow-sm">{c.shelfId || 'UNASSIGNED'}</div>
                      </td>

                      {/* Candidate Name */}
                      <td className="px-6 py-4 whitespace-nowrap">
                        <div className="flex items-center gap-3">
                          <div className="w-10 h-10 rounded-full bg-green-50 flex items-center justify-center shrink-0 border border-green-100">
                            <span className="text-green-600 font-bold text-sm">{c.passportData?.givenNames?.charAt(0) ?? '?'}{c.passportData?.surname?.charAt(0) ?? '?'}</span>
                          </div>
                          <div>
                            <p className="font-semibold text-text-primary text-sm flex items-center gap-1.5">
                              {c.passportData?.givenNames} {c.passportData?.surname}
                              {c.isFlagged && <Flag size={13} className="text-red-500 fill-red-500" />}
                            </p>
                            <p className="text-xs text-text-tertiary">{c.personalInfo.email}</p>
                          </div>
                        </div>
                      </td>

                      {/* Passport Number */}
                      <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-text-primary">
                        {c.passportData?.passportNumber}
                      </td>

                      {/* CV Agency */}
                      <td className="px-6 py-4 whitespace-nowrap">
                        {(() => {
                          const officeId = resolveCandidateOfficeId(c);
                          const templateObj = officeId ? TEMPLATES.find(t => t.id === officeId) : null;
                          const brokerName = (c.broker?.name || c.personalInfo?.brokerId || '').toLowerCase().trim();
                          const isCalling = brokerName === 'calling' || brokerName === 'calling-broker' || c.personalInfo?.job === 'Calling';

                          if (selectedCandidateForAgency === c.id) {
                            return (
                              <select
                                value={officeId || ''}
                                disabled={isSettingAgency}
                                onChange={async (e) => {
                                  const val = e.target.value;
                                  if (val) {
                                    await handleSetAgency(c.id, val);
                                  }
                                }}
                                onBlur={() => setSelectedCandidateForAgency(null)}
                                className="px-2.5 py-1 text-[10px] uppercase font-bold bg-white text-text-primary border border-border rounded-lg shadow-sm focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary/50 cursor-pointer"
                              >
                                <option value="" disabled>Select Agency...</option>
                                {TEMPLATES.map(t => (
                                  <option key={t.id} value={t.id}>{t.name}</option>
                                ))}
                              </select>
                            );
                          }
                          if (officeId) {
                            const label = templateObj ? templateObj.name : officeId.toUpperCase();
                            if (isCalling && !c.latestCVTemplate) {
                              return (
                                <button
                                  onClick={() => setSelectedCandidateForAgency(c.id)}
                                  className="px-2.5 py-1 text-[10px] uppercase font-bold bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 rounded-lg shadow-sm transition-all cursor-pointer"
                                  title="Click to change office"
                                >
                                  {label}
                                </button>
                              );
                            }
                            return (
                              <span className="px-2.5 py-1 text-[10px] uppercase font-bold bg-blue-50 text-blue-700 border border-blue-200 rounded-lg shadow-sm">
                                {label}
                              </span>
                            );
                          }
                          return (
                            <button
                              onClick={() => setSelectedCandidateForAgency(c.id)}
                              className="px-2.5 py-1 text-[10px] uppercase font-bold bg-gray-100 hover:bg-gray-200 text-gray-700 border border-gray-300 rounded-lg shadow-sm transition-all cursor-pointer"
                            >
                              Set Agency
                            </button>
                          );
                        })()}
                      </td>

                      {/* Selected Date (Days Ago) */}
                      <td className="px-6 py-4 whitespace-nowrap hidden xl:table-cell">
                        <p className="text-sm text-text-primary font-semibold">
                          {daysAgoText}
                        </p>
                      </td>

                      {/* Status */}
                      <td className="px-6 py-4 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-full bg-emerald-50 text-emerald-700 border border-emerald-100">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                          Visa Selected
                        </span>
                        {c.visaOrContractNumber && (
                          <p className="text-[10px] text-text-tertiary mt-1 max-w-[100px] truncate" title={c.visaOrContractNumber}>No: {c.visaOrContractNumber}</p>
                        )}
                      </td>

                      {/* Interactive Process Status Select */}
                      <td className="px-6 py-4 whitespace-nowrap">
                        <select
                          value={c.processStatus || 'Pending'}
                          onChange={async (e) => {
                            const newProcessStatus = e.target.value;
                            try {
                              const res = await api(`/api/candidates/${c.id}`, {
                                method: 'PATCH',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ processStatus: newProcessStatus }),
                              });
                              if (!res.ok) throw new Error();
                              mutate(prev => prev.map(cand => cand.id === c.id ? { 
                                ...cand, 
                                processStatus: newProcessStatus
                              } : cand));
                              queryClient.invalidateQueries();
                            } catch {
                              alert('Failed to update process status');
                            }
                          }}
                          className={cn(
                            "px-3 py-1 rounded-xl text-xs font-bold border transition-all cursor-pointer focus:outline-none focus:ring-2 whitespace-nowrap",
                            c.processStatus === 'Arrived'
                              ? "bg-emerald-50 text-emerald-700 border-emerald-200 focus:ring-emerald-500/20"
                              : "bg-slate-50 text-slate-700 border-slate-200 focus:ring-slate-500/20"
                          )}
                        >
                          <option value="Pending">Pending</option>
                          <option value="Arrived">Arrived</option>
                        </select>
                      </td>

                      {/* Interactive Medical Status Select */}
                      <td className="px-6 py-4 whitespace-nowrap">
                        <select
                          value={c.personalInfo.medicalStatus || 'Pending'}
                          onChange={async (e) => {
                            const newStatus = e.target.value as "Pending" | "Fit" | "Unfit" | "New";
                            try {
                              const res = await api(`/api/candidates/${c.id}`, {
                                method: 'PATCH',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ medicalStatus: newStatus }),
                              });
                              if (!res.ok) throw new Error();
                              mutate(prev => prev.map(cand => cand.id === c.id ? { 
                                ...cand, 
                                personalInfo: { ...cand.personalInfo, medicalStatus: newStatus } 
                              } : cand));
                            } catch {
                              alert('Failed to update medical status');
                            }
                          }}
                          className={cn(
                            "px-2.5 py-1.5 rounded-full text-xs font-semibold border transition-all cursor-pointer focus:outline-none focus:ring-2 focus:ring-offset-2",
                            c.personalInfo.medicalStatus === 'Fit' && "bg-emerald-50 text-emerald-700 border-emerald-200 focus:ring-emerald-500",
                            c.personalInfo.medicalStatus === 'Unfit' && "bg-red-50 text-red-700 border-red-200 focus:ring-red-500",
                            c.personalInfo.medicalStatus === 'New' && "bg-blue-50 text-blue-700 border-blue-200 focus:ring-blue-500",
                            (!c.personalInfo.medicalStatus || c.personalInfo.medicalStatus === 'Pending') && "bg-slate-50 text-slate-700 border-slate-200 focus:ring-slate-400"
                          )}
                        >
                          <option value="Pending">Pending</option>
                          <option value="New">New</option>
                          <option value="Fit">Fit</option>
                          <option value="Unfit">Unfit</option>
                        </select>
                      </td>

                      {/* Actions */}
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
                              className="fixed w-52 bg-white border border-border rounded-xl shadow-xl z-[9999] py-1 animate-fade-in text-left"
                              style={{
                                top: menuCoords.top,
                                  left: menuCoords.left,
                              }}
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button onClick={() => { setOpenMenuId(null); setMenuCoords(null); handleCancelVisaClick(c); }} className="w-full flex items-center gap-3 px-4 py-2.5 text-sm hover:bg-gray-50 transition-colors text-left font-semibold">
                                <CheckCircle size={16} className="text-amber-500" />
                                <span>Cancel Visa Selected</span>
                              </button>
                              <div className="border-t border-border/60 my-1" />
                              <button onClick={() => { setOpenMenuId(null); setMenuCoords(null); openDeployDateModal(c); }} className="w-full flex items-center gap-3 px-4 py-2.5 text-sm hover:bg-blue-50 transition-colors text-left text-blue-600 font-semibold">
                                <CalendarDays size={16} /><span>{c.deployedDate ? 'Edit' : 'Set'} Deployment Date</span>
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
                <tr><td colSpan={9} className="px-6 py-12 text-center text-text-tertiary text-sm">No Visa Selected candidates. Mark candidates as &quot;Visa Selected&quot; from the Candidates page.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Pagination */}
      {!isLoading && totalPages > 1 && (
        <div className="flex items-center justify-center gap-2 py-4">
          {/* Prev arrow */}
          <button
            onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
            disabled={currentPage === 1}
            className="w-9 h-9 flex items-center justify-center rounded-xl border border-border text-text-secondary hover:bg-primary hover:text-white hover:border-primary disabled:opacity-30 disabled:cursor-not-allowed transition-all font-bold"
          >
            ‹
          </button>

          {/* Page numbers */}
          {Array.from({ length: totalPages }, (_, i) => i + 1).map(page => {
            if (page === 1 || page === totalPages || Math.abs(page - currentPage) <= 1) {
              return (
                <button
                  key={page}
                  onClick={() => setCurrentPage(page)}
                  className={`w-9 h-9 flex items-center justify-center rounded-xl text-sm font-bold transition-all border ${
                    page === currentPage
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

          {/* Next arrow */}
          <button
            onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
            disabled={currentPage === totalPages}
            className="w-9 h-9 flex items-center justify-center rounded-xl border border-border text-text-secondary hover:bg-primary hover:text-white hover:border-primary disabled:opacity-30 disabled:cursor-not-allowed transition-all font-bold"
          >
            ›
          </button>
        </div>
      )}

      {/* Document Viewer */}
      {viewDoc && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4" onClick={() => setViewDoc(null)}>
          <div className="bg-white rounded-2xl shadow-2xl max-w-3xl max-h-[90vh] w-full overflow-hidden" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between p-4 border-b border-border">
              <h3 className="font-semibold text-text-primary">Document Preview</h3>
              <button onClick={() => setViewDoc(null)} className="text-text-tertiary hover:text-text-primary text-xl font-bold px-2">✕</button>
            </div>
            <div className="p-4 flex items-center justify-center overflow-auto max-h-[80vh]">
              {viewDoc.startsWith('data:image') || (viewDoc.startsWith('http') && !viewDoc.toLowerCase().endsWith('.pdf')) ? (
                <img src={viewDoc} alt="Document" className="max-w-full max-h-[70vh] object-contain rounded-lg" />
              ) : viewDoc.startsWith('data:application/pdf') ? (
                <iframe src={viewDoc} className="w-full h-[70vh] rounded-lg" />
              ) : viewDoc.startsWith('http') && viewDoc.toLowerCase().endsWith('.pdf') ? (
                <div className="flex flex-col items-center w-full">
                  <img src={viewDoc.replace(/\.pdf$/i, '.jpg')} alt="Document Preview" className="max-w-full max-h-[65vh] object-contain rounded-lg shadow-sm border border-border mb-3" />
                  <a href={viewDoc} target="_blank" rel="noreferrer" className="text-primary hover:underline text-sm font-medium flex items-center gap-2 bg-primary-50 px-4 py-2 rounded-lg">
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" /></svg>
                    Open Original PDF
                  </a>
                </div>
              ) : (
                <div className="text-center">
                  <p className="text-text-tertiary mb-2">Cannot preview this document type.</p>
                  <a href={viewDoc} target="_blank" rel="noreferrer" className="text-primary hover:underline">Open in new tab</a>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Deployment Date Modal */}
      {deployDateModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4" onClick={() => setDeployDateModal(null)}>
          <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full overflow-hidden animate-fade-in" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between p-5 border-b border-border">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-xl bg-blue-50">
                  <CalendarDays size={20} className="text-blue-600" />
                </div>
                <div>
                  <h3 className="font-bold text-text-primary">Set Deployment Date</h3>
                  <p className="text-xs text-text-tertiary">{deployDateModal.name}</p>
                </div>
              </div>
              <button onClick={() => setDeployDateModal(null)} className="text-text-tertiary hover:text-text-primary text-xl font-bold px-2">✕</button>
            </div>
            <div className="p-5 space-y-4">
              <div>
                <label className="block text-sm font-medium text-text-secondary mb-1.5">Deployment Date</label>
                <input
                  type="date"
                  value={deployDateValue}
                  onChange={e => setDeployDateValue(e.target.value)}
                  className="w-full px-4 py-2.5 rounded-xl border border-border bg-background text-text-primary focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 transition-all"
                />
              </div>
              <div className="flex gap-3 pt-2">
                <button
                  onClick={() => setDeployDateModal(null)}
                  className="flex-1 px-4 py-2.5 rounded-xl border border-border text-text-secondary hover:bg-gray-50 transition-colors font-medium text-sm"
                >
                  Cancel
                </button>
                {deployDateModal.currentDate && (
                  <button
                    onClick={() => { setDeployDateValue(''); saveDeployedDate(); }}
                    className="px-4 py-2.5 rounded-xl border border-red-200 text-red-600 hover:bg-red-50 transition-colors font-medium text-sm"
                  >
                    Remove
                  </button>
                )}
                <button
                  onClick={saveDeployedDate}
                  className="flex-1 px-4 py-2.5 rounded-xl bg-primary hover:bg-primary-dark text-white font-bold text-sm transition-all shadow-lg shadow-primary/20"
                >
                  Save Date
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Cancel Visa Modal */}
      {cancelVisaModalId && (() => {
        const candidate = allCandidates.find(c => c.id === cancelVisaModalId);
        return (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4 animate-fade-in" onClick={() => setCancelVisaModalId(null)}>
            <div className="bg-white rounded-[1.5rem] shadow-2xl max-w-md w-full overflow-hidden scale-in" onClick={e => e.stopPropagation()}>
              <div className="flex items-center justify-between p-5 border-b border-border bg-gray-50">
                <h3 className="font-bold text-text-primary text-lg flex items-center gap-2">
                  <Flag className="text-red-500" size={20} /> Cancel Visa Selection
                </h3>
                <button onClick={() => setCancelVisaModalId(null)} className="text-text-tertiary hover:text-text-primary p-1 rounded-lg hover:bg-gray-200 transition-colors">✕</button>
              </div>
              <div className="p-6 space-y-4">
                <p className="text-sm text-text-secondary">
                  Are you sure you want to cancel the visa selection for <strong className="text-text-primary">{candidate ? `${candidate.passportData?.givenNames} ${candidate.passportData?.surname}` : 'this candidate'}</strong>?
                </p>
                <div>
                  <label className="block text-sm font-semibold text-text-primary mb-2">
                    Please provide a reason for cancellation:
                  </label>
                  <Input 
                    autoFocus
                    placeholder="Enter reason for cancellation" 
                    value={cancelVisaReason} 
                    onChange={(e) => setCancelVisaReason(e.target.value)} 
                    className="w-full"
                  />
                </div>
              </div>
              <div className="p-5 border-t border-border flex justify-end gap-3 bg-gray-50">
                <button onClick={() => setCancelVisaModalId(null)} className="px-4 py-2 text-sm font-semibold text-text-secondary hover:text-text-primary transition-colors">
                  Cancel
                </button>
                <button 
                  disabled={!cancelVisaReason.trim()}
                  onClick={() => cancelVisa(cancelVisaModalId)}
                  className="px-6 py-2 text-sm font-bold text-white bg-red-600 hover:bg-red-700 disabled:opacity-50 disabled:cursor-not-allowed rounded-xl transition-all shadow-md hover:shadow-lg"
                >
                  Confirm Cancel
                </button>
              </div>
            </div>
          </div>
        );
      })()}
      {showDirectRegistrationModal && (
        createPortal(
          <DirectRegistrationModal 
            onClose={() => setShowDirectRegistrationModal(false)}
            onSuccess={() => {
              queryClient.invalidateQueries({ queryKey: ['candidates'] });
              queryClient.invalidateQueries({ queryKey: ['brokers'] });
              mutate();
              setShowDirectRegistrationModal(false);
            }}
            brokers={brokers || []}
          />,
          document.body
        )
      )}
    </div>
  );
}
