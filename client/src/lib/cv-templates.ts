import React from 'react';
import { Candidate } from '@/types';
import RawasiTemplate from '@/components/cv/templates/RawasiTemplate';
import AzmTemplate from '@/components/cv/templates/AzmTemplate';
import MazayaTemplate from '@/components/cv/templates/MazayaTemplate';
import KU2Template from '@/components/cv/templates/KU2Template';
import AlwaseetTemplate from '@/components/cv/templates/AlwaseetTemplate';
import NorthGateTemplate from '@/components/cv/templates/NorthGateTemplate';
import DaeymanTemplate from '@/components/cv/templates/DaeymanTemplate';

export type CVTemplateId = 'rawasi' | 'azm' | 'mazaya' | 'khuzam' | 'alwaseet' | 'northgate' | 'daeyman';

export const DEFAULT_CV_TEMPLATE_ID: CVTemplateId = 'rawasi';

export interface CVTemplateDefinition {
  id: CVTemplateId;
  name: string;
  shortName: string;
  fullName: string;
  category: string;
  description: string;
  color: string;
  textColor: string;
  bgLight: string;
  agency: 'Sky' | 'Fenero';
  component: React.ComponentType<{
    candidate: Candidate;
    facePhoto: string | null;
    fullBodyPhoto: string | null;
  }>;
}

export const CV_TEMPLATES: CVTemplateDefinition[] = [
  // ── Sky Templates ──────────────────────────────────────────────────
  {
    id: 'rawasi',
    name: 'Rawasi',
    shortName: 'Rawasi',
    fullName: 'RAWASI ALINJAZ RECRUITMENT',
    category: 'Classic',
    description: 'Rawasi Alinjaz agency',
    color: 'bg-primary',
    textColor: 'text-primary',
    bgLight: 'bg-primary-50',
    agency: 'Sky',
    component: RawasiTemplate,
  },
  {
    id: 'azm',
    name: 'Azm',
    shortName: 'Azm',
    fullName: 'AZM ALINJAZ RECRUITMENT',
    category: 'Classic',
    description: 'Azm Alinjaz agency',
    color: 'bg-primary-dark',
    textColor: 'text-primary-dark',
    bgLight: 'bg-primary-50',
    agency: 'Sky',
    component: AzmTemplate,
  },
  {
    id: 'mazaya',
    name: 'Mazaya',
    shortName: 'Mazaya',
    fullName: 'MAZAYA RECRUITMENT AGENT',
    category: 'Professional',
    description: 'Mazaya recruitment agent',
    color: 'bg-primary-light',
    textColor: 'text-primary-light',
    bgLight: 'bg-primary-50',
    agency: 'Sky',
    component: MazayaTemplate,
  },
  {
    id: 'khuzam',
    name: 'Khuzam',
    shortName: 'Khuzam',
    fullName: 'KHUZAM ALHUWAIZI RECRUITMENT COMPANY',
    category: 'Professional',
    description: 'Khuzam Alhuwaizi recruitment',
    color: 'bg-emerald-600',
    textColor: 'text-emerald-700',
    bgLight: 'bg-emerald-50',
    agency: 'Sky',
    component: KU2Template,
  },
  {
    id: 'alwaseet',
    name: 'Al Waseet',
    shortName: 'Al Waseet',
    fullName: 'ALWASEET ALMUTAMED RECRUITMENT OFFICE',
    category: 'Classic',
    description: 'Alwaseet Almutamed recruitment',
    color: 'bg-blue-700',
    textColor: 'text-blue-700',
    bgLight: 'bg-blue-50',
    agency: 'Sky',
    component: AlwaseetTemplate,
  },
  // ── Fenero Templates ───────────────────────────────────────────────
  {
    id: 'northgate',
    name: 'North Gate',
    shortName: 'NorthGate',
    fullName: 'NORTH GATE RECRUITMENT OFFICE',
    category: 'Professional',
    description: 'North Gate recruitment office',
    color: 'bg-sky-600',
    textColor: 'text-sky-700',
    bgLight: 'bg-sky-50',
    agency: 'Fenero',
    component: NorthGateTemplate,
  },
  {
    id: 'daeyman',
    name: 'Daeyman Alawael',
    shortName: 'Daeyman',
    fullName: 'DAEYMAN ALAWAEL RECRUITMET AGENT',
    category: 'Professional',
    description: 'Daeyman Alawael recruitment agent',
    color: 'bg-cyan-600',
    textColor: 'text-cyan-700',
    bgLight: 'bg-cyan-50',
    agency: 'Fenero',
    component: DaeymanTemplate,
  },
];

export const CV_TEMPLATE_OPTIONS = CV_TEMPLATES.map(({ id, name }) => ({ id, name }));

/** Return template options filtered by majorAgency (Sky or Fenero) */
export function getTemplateOptionsForAgency(agency?: string | null | any): { id: string; name: string }[] {
  return getTemplatesForAgency(agency).map(({ id, name }) => ({ id, name }));
}

export const CV_TEMPLATE_NAMES: Record<CVTemplateId, string> = Object.fromEntries(
  CV_TEMPLATES.map((t) => [t.id, t.name])
) as Record<CVTemplateId, string>;

export const CV_TEMPLATE_FULL_NAMES: Record<CVTemplateId, string> = Object.fromEntries(
  CV_TEMPLATES.map((t) => [t.id, t.fullName])
) as Record<CVTemplateId, string>;

/** Robustly extract major agency from user object (Fenero vs Sky) */
export function getUserMajorAgency(user: any): 'Fenero' | 'Sky' {
  if (!user) return 'Sky';
  const major = user.majorAgency || user.major_agency || user.agency || '';
  if (typeof major === 'string' && major.toLowerCase().includes('fenero')) {
    return 'Fenero';
  }
  const email = user.email || '';
  if (typeof email === 'string' && email.toLowerCase().includes('fenero')) {
    return 'Fenero';
  }
  const name = user.name || '';
  if (typeof name === 'string' && name.toLowerCase().includes('fenero')) {
    return 'Fenero';
  }
  return 'Sky';
}

/** Return templates filtered by the user's majorAgency */
export function getTemplatesForAgency(agency?: string | null | any): CVTemplateDefinition[] {
  const agencyName = typeof agency === 'object' ? getUserMajorAgency(agency) : (agency || 'Sky');
  const isFenero = typeof agencyName === 'string' && agencyName.toLowerCase().includes('fenero');
  const targetAgency = isFenero ? 'Fenero' : 'Sky';
  return CV_TEMPLATES.filter((t) => t.agency === targetAgency);
}

/** Return the default template ID for a given agency */
export function getDefaultTemplateForAgency(agency?: string | null | any): CVTemplateId {
  const agencyName = typeof agency === 'object' ? getUserMajorAgency(agency) : (agency || 'Sky');
  const isFenero = typeof agencyName === 'string' && agencyName.toLowerCase().includes('fenero');
  if (isFenero) return 'northgate';
  return 'rawasi';
}

const LEGACY_TEMPLATE_MAP: Record<string, CVTemplateId> = {
  rawasi: 'rawasi',
  ra: 'rawasi',
  almersah: 'rawasi',
  almala: 'rawasi',
  alm: 'rawasi',
  azm: 'azm',
  mazaya: 'mazaya',
  ma: 'mazaya',
  ka7: 'rawasi',
  ku2: 'khuzam',
  'ku-2': 'khuzam',
  khuzam: 'khuzam',
  'khuzam-alhuwaizi': 'khuzam',
  alwaseet: 'alwaseet',
  alwasit: 'alwaseet',
  'al-waseet': 'alwaseet',
  'al-wasit': 'alwaseet',
  ussus: 'rawasi',
  'al-shablan': 'rawasi',
  alshablan: 'rawasi',
  vision: 'rawasi',
  northgate: 'northgate',
  'north-gate': 'northgate',
  daeyman: 'daeyman',
  'daeyman-alawael': 'daeyman',
};

export function normalizeTemplateId(id?: string | null): CVTemplateId {
  if (!id) return DEFAULT_CV_TEMPLATE_ID;
  const clean = id.replace(/^tmpl-/, '').toLowerCase();
  if (CV_TEMPLATES.some((t) => t.id === clean)) return clean as CVTemplateId;
  return LEGACY_TEMPLATE_MAP[clean] || DEFAULT_CV_TEMPLATE_ID;
}

export function getTemplateById(id?: string | null): CVTemplateDefinition {
  return CV_TEMPLATES.find((t) => t.id === normalizeTemplateId(id)) || CV_TEMPLATES[0];
}

export function getTemplateComponent(id?: string | null) {
  return getTemplateById(id).component;
}

export function getTemplateName(id?: string | null): string {
  return getTemplateById(id).name;
}

export const VALID_TEMPLATE_IDS = CV_TEMPLATES.map((t) => t.id);

/**
 * Resolve the display office/template ID for a candidate, checking latestCVTemplate (or generatedCVs[0])
 * first and falling back to candidate.agency when it represents a valid office/template (not Sky/Fenero/daera).
 */
export function resolveCandidateOfficeId(candidate: {
  latestCVTemplate?: string | null;
  generatedCVs?: Array<string | { templateId?: string | null }> | null;
  agency?: string | null;
}): string | null {
  const firstCv = candidate.generatedCVs?.[0];
  const fromCv = candidate.latestCVTemplate || (typeof firstCv === 'string' ? firstCv : firstCv?.templateId);
  const cleanCv = fromCv ? fromCv.replace(/^tmpl-/i, '').trim().toLowerCase() : '';
  if (cleanCv && !['daera', 'daira', 'sky', 'fenero'].includes(cleanCv)) {
    return cleanCv;
  }
  const cleanAgency = candidate.agency ? candidate.agency.replace(/^tmpl-/i, '').trim().toLowerCase() : '';
  if (cleanAgency && !['daera', 'daira', 'sky', 'fenero'].includes(cleanAgency)) {
    return cleanAgency;
  }
  return null;
}

/** Resolve the human-readable office/template name for a candidate. */
export function resolveCandidateOfficeName(candidate: {
  latestCVTemplate?: string | null;
  generatedCVs?: Array<string | { templateId?: string | null }> | null;
  agency?: string | null;
}): string {
  const id = resolveCandidateOfficeId(candidate);
  if (!id) return '—';
  return (CV_TEMPLATE_NAMES as Record<string, string>)[id] || id.toUpperCase();
}
