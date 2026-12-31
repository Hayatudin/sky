import React from 'react';
import { Candidate } from '@/types';
import RawasiAzmLayout from './RawasiAzmLayout';

interface CVTemplateProps {
  candidate: Candidate;
  facePhoto: string | null;
  fullBodyPhoto: string | null;
}

export default function AlwaseetTemplate(props: CVTemplateProps) {
  return (
    <RawasiAzmLayout
      {...props}
      branding={{
        agencyName: 'ALWASEET ALMUTAMED RECRUITMENT OFFICE',
        email: '',
        tel: '',
        headerImage: '/Alwaseet.jpeg',
      }}
    />
  );
}
