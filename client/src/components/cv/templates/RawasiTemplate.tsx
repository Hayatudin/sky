import React from 'react';
import { Candidate } from '@/types';
import { getFileUrl } from '@/lib/utils';
import {
  calculateAge,
  formatPassportDate,
  getFullName,
  getCleanNationality,
  getExperienceSummary,
  isExperienced,
  hasLang,
  hasSkill,
} from '../cvHelpers';

interface CVTemplateProps {
  candidate: Candidate;
  facePhoto: string | null;
  fullBodyPhoto: string | null;
}

const BORDER = 'border border-[#7FB2C9]';
const LABEL_LEFT = `${BORDER} bg-[#DFF1F6] text-[#123A52] font-bold text-[12px] leading-tight px-2.5 py-[4px] text-left whitespace-nowrap`;
const LABEL_RIGHT = `${BORDER} bg-[#DFF1F6] text-[#0F293D] font-bold text-[12.5px] leading-tight px-2.5 py-[4px] text-right whitespace-nowrap`;
const VALUE_CELL = `${BORDER} bg-white text-[#0F172A] font-semibold text-[12px] leading-tight px-2 py-[4px] text-center`;
const SECTION_BANNER = `${BORDER} bg-[#0B88BC] text-white font-bold text-[13px] leading-tight px-3 py-[4.5px] text-center`;

export default function RawasiTemplate({ candidate, fullBodyPhoto }: CVTemplateProps) {
  const fullName = getFullName(candidate);
  const age = calculateAge(candidate.passportData?.dateOfBirth);
  const { expPeriod, expCountry } = getExperienceSummary(candidate);
  const experienced = isExperienced(candidate);

  const resolvedFullBody =
    fullBodyPhoto || (candidate.fullBodyPhotoUrl ? getFileUrl(candidate.fullBodyPhotoUrl) : null);

  const phone = [
    candidate.personalInfo?.phone,
    candidate.personalInfo?.emergencyContactPhone,
  ]
    .filter(Boolean)
    .join(' / ');

  const salary = candidate.salary || candidate.personalInfo?.salary || '1000 SR';

  const storedLangs = Array.isArray(candidate.personalInfo?.languages)
    ? candidate.personalInfo.languages.map((l) => String(l).trim().toLowerCase())
    : [];
  const arabicLevel =
    storedLangs.some((l) => l.includes('arabic') || l.includes('عرب')) || hasLang(candidate, 'ARABIC') === 'YES'
      ? 'YES'
      : 'NO';
  const englishLevel =
    storedLangs.some((l) => l.includes('english') || l.includes('انجل')) || hasLang(candidate, 'ENGLISH') === 'YES'
      ? 'YES'
      : 'NO';

  const rawExps = Array.isArray(candidate.personalInfo?.workExperience)
    ? candidate.personalInfo.workExperience.filter(
        (e) => e && (e.experienceStatus === 'Have experience' || Number(e.yearsOfExperience) > 0 || (e.country && e.country.trim() !== ''))
      )
    : [];

  const experienceRows: Array<{ country: string; years: string }> =
    rawExps.length > 0
      ? rawExps.map((e) => ({
          country: (e.country || '').toUpperCase(),
          years:
            e.yearsOfExperience !== undefined && e.yearsOfExperience !== null && String(e.yearsOfExperience) !== ''
              ? `${e.yearsOfExperience} YEAR${Number(e.yearsOfExperience) !== 1 ? 'S' : ''}`
              : '',
        }))
      : expCountry || (expPeriod && expPeriod !== '0 YEAR')
        ? [{ country: expCountry.toUpperCase(), years: expPeriod }]
        : [];

  const paddedExperienceRows = Array.from({ length: Math.max(4, experienceRows.length) }, (_, idx) => {
    return experienceRows[idx] || { country: '', years: '' };
  });

  return (
    <div
      className="w-full max-w-[210mm] min-h-[297mm] mx-auto bg-white text-[#0F172A] shadow-lg print:shadow-none flex flex-col justify-between relative overflow-hidden"
      dir="ltr"
      style={{
        fontFamily: "'Roboto', 'Arial', sans-serif",
        WebkitPrintColorAdjust: 'exact',
        printColorAdjust: 'exact',
      }}
    >
      {/* ─── Header Image ─── */}
      <div className="w-full shrink-0">
        <img
          src="/Rawas-header.jpeg"
          alt="Rawasi Allmtiaz Recruitment Company Header"
          className="w-full h-auto block"
        />
      </div>

      {/* ─── Main Body ─── */}
      <div className="flex-1 px-[9mm] py-[3mm] flex flex-col justify-center">
        {candidate.broker?.name && (
          <div className="text-left text-[11px] font-bold italic text-[#0B5E82] px-0.5 mb-1 uppercase leading-none">
            {candidate.broker.name}
          </div>
        )}

        {/* ═══════ TOP SECTION: FULL BODY PHOTO + PERSONAL INFORMATION TABLE ═══════ */}
        <div className="grid grid-cols-[24.5%_1fr] gap-[6px] items-stretch">
          {/* Left: Full Body Photo Container */}
          <div
            className={
              resolvedFullBody
                ? 'relative border border-[#7FB2C9] bg-[#E7F3F7] overflow-hidden min-h-[380px]'
                : 'relative border border-dashed border-[#8BB8CC] bg-[#E7F3F7] flex flex-col items-center justify-center overflow-hidden min-h-[380px]'
            }
          >
            {resolvedFullBody ? (
              <img
                src={resolvedFullBody}
                alt="Candidate Full Body"
                className="absolute inset-0 w-full h-full object-cover object-top"
              />
            ) : (
              <div className="text-center font-bold text-[#0B88BC] text-[15px] leading-relaxed select-none">
                <div dir="rtl">الصورة</div>
                <div>Photo</div>
              </div>
            )}
          </div>

          {/* Right: Info Table */}
          <table className={`w-full border-collapse ${BORDER}`}>
            <tbody>
              <tr>
                <td className={`${LABEL_LEFT} w-[27%]`}>Name</td>
                <td className={`${VALUE_CELL} w-[45%] font-bold uppercase`}>{fullName}</td>
                <td className={`${LABEL_RIGHT} w-[28%]`} dir="rtl">اسم العاملة</td>
              </tr>
              <tr>
                <td className={LABEL_LEFT}>Monthly Salary</td>
                <td className={`${VALUE_CELL} uppercase`}>{salary}</td>
                <td className={LABEL_RIGHT} dir="rtl">الراتب الشهرى</td>
              </tr>
              <tr>
                <td className={LABEL_LEFT}>Passport No.</td>
                <td className={`${VALUE_CELL} font-bold uppercase tracking-wide`}>
                  {candidate.passportData?.passportNumber || ''}
                </td>
                <td className={LABEL_RIGHT} dir="rtl">رقم جواز السفر</td>
              </tr>

              {/* Section Header: Personal Information */}
              <tr>
                <td colSpan={3} className={SECTION_BANNER}>
                  <span>Personal Information</span>
                  <span className="mx-3 font-normal">/</span>
                  <span dir="rtl">المعلومات الشخصية</span>
                </td>
              </tr>

              <tr>
                <td className={LABEL_LEFT}>Nationality</td>
                <td className={`${VALUE_CELL} uppercase`}>{getCleanNationality(candidate)}</td>
                <td className={LABEL_RIGHT} dir="rtl">الجنسية</td>
              </tr>
              <tr>
                <td className={LABEL_LEFT}>Religion</td>
                <td className={`${VALUE_CELL} uppercase`}>{candidate.personalInfo?.religion || ''}</td>
                <td className={LABEL_RIGHT} dir="rtl">الديانة</td>
              </tr>
              <tr>
                <td className={LABEL_LEFT}>Date of Birth</td>
                <td className={VALUE_CELL}>{formatPassportDate(candidate.passportData?.dateOfBirth)}</td>
                <td className={LABEL_RIGHT} dir="rtl">تاريخ الميلاد</td>
              </tr>
              <tr>
                <td className={LABEL_LEFT}>Age</td>
                <td className={VALUE_CELL}>{age}</td>
                <td className={LABEL_RIGHT} dir="rtl">العمر</td>
              </tr>
              <tr>
                <td className={LABEL_LEFT}>Phone No.</td>
                <td className={VALUE_CELL}>{phone}</td>
                <td className={LABEL_RIGHT} dir="rtl">رقم الهاتف</td>
              </tr>
              <tr>
                <td className={LABEL_LEFT}>No. of Children</td>
                <td className={VALUE_CELL}>{candidate.personalInfo?.numberOfChildren ?? 0}</td>
                <td className={LABEL_RIGHT} dir="rtl">عدد الأطفال</td>
              </tr>
              <tr>
                <td className={LABEL_LEFT}>Marital Status</td>
                <td className={`${VALUE_CELL} uppercase`}>{candidate.personalInfo?.maritalStatus || ''}</td>
                <td className={LABEL_RIGHT} dir="rtl">الحالة الاجتماعية</td>
              </tr>
              <tr>
                <td className={LABEL_LEFT}>Education</td>
                <td className={`${VALUE_CELL} uppercase`}>{candidate.personalInfo?.educationLevel || 'PRIMARY'}</td>
                <td className={LABEL_RIGHT} dir="rtl">التعليم</td>
              </tr>
              <tr>
                <td className={LABEL_LEFT}>Place of Birth</td>
                <td className={`${VALUE_CELL} uppercase`}>{candidate.passportData?.placeOfBirth || ''}</td>
                <td className={LABEL_RIGHT} dir="rtl">مكان الميلاد</td>
              </tr>
              <tr>
                <td className={LABEL_LEFT}>Place of Residence</td>
                <td className={`${VALUE_CELL} uppercase`}>
                  {candidate.personalInfo?.city || candidate.personalInfo?.address || ''}
                </td>
                <td className={LABEL_RIGHT} dir="rtl">مكان السكن</td>
              </tr>
              <tr>
                <td className={LABEL_LEFT}>Weight</td>
                <td className={VALUE_CELL}>
                  {candidate.personalInfo?.weight ? `${candidate.personalInfo.weight} KG` : '—'}
                </td>
                <td className={LABEL_RIGHT} dir="rtl">الوزن</td>
              </tr>
              <tr>
                <td className={LABEL_LEFT}>Height</td>
                <td className={VALUE_CELL}>
                  {candidate.personalInfo?.height ? `${candidate.personalInfo.height} CM` : '—'}
                </td>
                <td className={LABEL_RIGHT} dir="rtl">الطول</td>
              </tr>
              <tr>
                <td className={LABEL_LEFT}>Previous Experience</td>
                <td className={`${VALUE_CELL} font-bold`}>{experienced ? 'YES' : 'NO'}</td>
                <td className={LABEL_RIGHT} dir="rtl">الخبرة السابقة</td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* ═══════ MIDDLE SECTION: LANGUAGES + SKILLS ═══════ */}
        <div className="grid grid-cols-[38%_1fr] gap-[8px] mt-[8px] items-stretch">
          {/* Left: Languages */}
          <table className={`w-full h-full border-collapse ${BORDER}`}>
            <thead>
              <tr>
                <th colSpan={3} className={`${SECTION_BANNER} h-[28px]`}>
                  <span>Languages</span>
                  <span className="mx-3 font-normal">/</span>
                  <span dir="rtl">اللغات</span>
                </th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className={`${LABEL_LEFT} w-[32%] py-3`}>Arabic</td>
                <td className={`${VALUE_CELL} w-[30%] font-bold py-3`}>{arabicLevel}</td>
                <td className={`${LABEL_RIGHT} w-[38%] py-3`} dir="rtl">اللغة العربية</td>
              </tr>
              <tr>
                <td className={`${LABEL_LEFT} py-3`}>English</td>
                <td className={`${VALUE_CELL} font-bold py-3`}>{englishLevel}</td>
                <td className={`${LABEL_RIGHT} py-3`} dir="rtl">اللغة الإنجليزية</td>
              </tr>
            </tbody>
          </table>

          {/* Right: Skills */}
          <table className={`w-full h-full border-collapse ${BORDER}`}>
            <thead>
              <tr>
                <th colSpan={3} className={`${SECTION_BANNER} h-[28px]`}>
                  <span>Skills</span>
                  <span className="mx-3 font-normal">/</span>
                  <span dir="rtl">المهارات</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {[
                ['Cleaning', 'CLEANING', 'التنظيف'],
                ['Laundry', 'WASHING', 'غسيل الملابس'],
                ['Ironing', 'IRONING', 'كى الملابس'],
                ['Cooking', 'COOKING', 'الطبخ'],
              ].map(([en, key, ar]) => (
                <tr key={key}>
                  <td className={`${LABEL_LEFT} w-[26%]`}>{en}</td>
                  <td className={`${VALUE_CELL} w-[37%] font-bold`}>{hasSkill(candidate, key)}</td>
                  <td className={`${LABEL_RIGHT} w-[37%]`} dir="rtl">{ar}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* ═══════ BOTTOM SECTION: WORK EXPERIENCE ═══════ */}
        <table className={`w-full border-collapse ${BORDER} mt-[8px]`}>
          <thead>
            <tr>
              <th colSpan={2} className={SECTION_BANNER}>
                <span>Work Experience</span>
                <span className="mx-3 font-normal">/</span>
                <span dir="rtl">سبق لها العمل</span>
              </th>
            </tr>
            <tr>
              <td className={`${BORDER} bg-[#DFF1F6] text-[#123A52] font-bold text-[12px] py-[4px] px-2 text-center w-1/2`}>
                <span>Country</span>
                <span className="mx-1.5">/</span>
                <span dir="rtl">البلد</span>
              </td>
              <td className={`${BORDER} bg-[#DFF1F6] text-[#123A52] font-bold text-[12px] py-[4px] px-2 text-center w-1/2`}>
                <span>Number of Years</span>
                <span className="mx-1.5">/</span>
                <span dir="rtl">عدد السنوات</span>
              </td>
            </tr>
          </thead>
          <tbody>
            {paddedExperienceRows.map((row, i) => (
              <tr key={i} className="h-[24px]">
                <td className={`${VALUE_CELL} uppercase h-[24px]`}>
                  {row.country || '\u00A0'}
                </td>
                <td className={`${VALUE_CELL} uppercase h-[24px]`}>
                  {row.years || '\u00A0'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* ─── Footer Image ─── */}
      <div className="w-full shrink-0">
        <img
          src="/Rawas-footer.jpeg"
          alt="Rawasi Allmtiaz Recruitment Company Footer"
          className="w-full h-auto block"
        />
      </div>
    </div>
  );
}
