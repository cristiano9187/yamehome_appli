/**
 * Preview hors auth : ouvrir /?preview=controle
 * Sert aux screenshots design (avant/après).
 */
import React, { useState } from 'react';
import CleaningReportForm from './components/CleaningReportForm';
import type { CleaningReport } from './types';
import { defaultCleaningChecklist } from './cleaningReportUtils';

const base: CleaningReport = {
  menageId: 'YH-DEMO',
  calendarSlug: 'MODENA',
  dateIntervention: '2026-12-11',
  agentEtape1: '',
  agentEtape2: '',
  status: 'PRÉVU',
  feedback: '',
  hasDamage: false,
  damages: '',
  createdAt: new Date().toISOString(),
  ...defaultCleaningChecklist,
};

export default function CleaningFormPreview() {
  const [report, setReport] = useState<CleaningReport>(base);
  const [expanded, setExpanded] = useState(true);
  const [hint, setHint] = useState<string | null>(null);

  const onChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>
  ) => {
    const { name, value, type } = e.target;
    const checked = (e.target as HTMLInputElement).checked;
    setReport((prev) => ({
      ...prev,
      [name]:
        type === 'checkbox'
          ? checked
          : name === 'nombreServiettes' ||
              name === 'kwhCompteurPrepaye' ||
              name === 'backupBatterieBarres'
            ? value === ''
              ? null
              : Number(value)
            : value,
    }));
  };

  return (
    <div className="yh-controle-scrim min-h-screen flex flex-col items-center justify-start p-4 sm:p-8 overflow-y-auto">
      <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-[#2B4B8C]/70 mb-4">
        Preview design · Contrôle logement
      </p>
      <div className="w-full max-w-md">
        <CleaningReportForm
          cleaningReport={report}
          isCleaningReadOnly={false}
          isSaving={false}
          cleaningSubmitHint={hint}
          cleaningAgentOptions={[
            { email: 'a@yamehome.com', label: 'Amina N.' },
            { email: 'b@yamehome.com', label: 'Boris K.' },
            { email: 'c@yamehome.com', label: 'Christiane M.' },
          ]}
          showControleFields={expanded}
          showPhotoField={
            report.hasDamage ||
            report.status === 'ANOMALIE' ||
            report.checkCuisine === 'PAS_OK' ||
            report.checkEntreeSalon === 'PAS_OK' ||
            report.checkChambres === 'PAS_OK' ||
            report.checkSdb === 'PAS_OK'
          }
          photoPreview={null}
          onExpandControle={() => setExpanded(true)}
          onChange={onChange}
          onSubmit={(mode) =>
            setHint(
              mode === 'validate'
                ? 'Aperçu : validation (non enregistrée)'
                : 'Aperçu : planification'
            )
          }
          onPickPhoto={() => {}}
          onEdit={() => {}}
          onClose={() => setHint('Fermer (aperçu)')}
          onDeletePlanning={() => setHint('Effacer (aperçu)')}
        />
      </div>
    </div>
  );
}
