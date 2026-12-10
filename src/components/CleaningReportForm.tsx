import React from 'react';
import { ClipboardCheck, Camera } from 'lucide-react';
import type { CleaningReport } from '../types';
import { isOnduleurNonConcerne } from '../constants';
import {
  CLEANING_ZONES_GUIDE,
  CLEANING_ZONE_FIELDS,
  legacyDamagesDisplayNote,
  type CleaningZoneValue,
} from '../cleaningReportUtils';

type AgentOption = { email: string; label: string };

type Props = {
  cleaningReport: CleaningReport;
  isCleaningReadOnly: boolean;
  isSaving: boolean;
  cleaningSubmitHint: string | null;
  cleaningAgentOptions: AgentOption[];
  showControleFields: boolean;
  showPhotoField: boolean;
  photoPreview: string | null;
  onExpandControle: () => void;
  onChange: (
    e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>
  ) => void;
  onSubmit: (mode: 'planning' | 'validate') => void;
  onPickPhoto: (file: File | null) => void;
  onEdit: () => void;
  onClose: () => void;
  onDeletePlanning: () => void;
};

const fieldClass =
  'w-full bg-white border border-stone-200 rounded-2xl px-3.5 py-3 text-sm text-stone-900 outline-none focus:border-[#2B4B8C] focus:ring-2 focus:ring-[#2B4B8C]/15 disabled:bg-stone-50 disabled:text-stone-500 appearance-none transition-shadow';

const labelClass = 'text-[11px] font-semibold text-stone-500 mb-1.5 block';

function Section({
  step,
  title,
  hint,
  children,
}: {
  step?: string;
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-stone-200/90 bg-white p-4 space-y-3.5 shadow-[0_1px_0_rgba(20,20,20,0.03)]">
      <header className="flex items-baseline gap-2">
        {step && (
          <span className="text-[10px] font-black tracking-widest text-[#2B4B8C]/70 tabular-nums">
            {step}
          </span>
        )}
        <div className="min-w-0">
          <h2 className="text-sm font-black tracking-tight text-stone-900">{title}</h2>
          {hint && <p className="text-[11px] text-stone-500 mt-0.5 leading-snug">{hint}</p>}
        </div>
      </header>
      {children}
    </section>
  );
}

function FluidToggle({
  label,
  name,
  value,
  disabled,
  onChange,
}: {
  label: string;
  name: 'eau' | 'courant' | 'internet';
  value: '' | 'OUI' | 'NON';
  disabled: boolean;
  onChange: Props['onChange'];
}) {
  return (
    <div>
      <p className="text-[10px] font-bold uppercase tracking-wide text-stone-500 mb-1.5 text-center">
        {label}
      </p>
      <div className="grid grid-cols-2 gap-1">
        {(['OUI', 'NON'] as const).map((opt) => {
          const active = value === opt;
          return (
            <button
              key={opt}
              type="button"
              disabled={disabled}
              onClick={() =>
                onChange({
                  target: { name, value: opt },
                } as React.ChangeEvent<HTMLSelectElement>)
              }
              className={`min-h-10 rounded-xl text-[11px] font-bold border transition-colors disabled:opacity-50 ${
                active
                  ? opt === 'OUI'
                    ? 'bg-emerald-600 text-white border-emerald-600'
                    : 'bg-[#ec7f54] text-white border-[#ec7f54]'
                  : 'bg-stone-50 text-stone-600 border-stone-200 hover:bg-white'
              }`}
            >
              {opt === 'OUI' ? 'Oui' : 'Non'}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function ZoneToggle({
  name,
  label,
  value,
  disabled,
  onChange,
}: {
  name: (typeof CLEANING_ZONE_FIELDS)[number][0];
  label: string;
  value: CleaningZoneValue;
  disabled: boolean;
  onChange: Props['onChange'];
}) {
  const set = (next: CleaningZoneValue) =>
    onChange({
      target: { name, value: next },
    } as React.ChangeEvent<HTMLSelectElement>);

  return (
    <div className="rounded-2xl border border-stone-200 bg-stone-50/60 p-3 space-y-2">
      <p className="text-[11px] font-bold text-stone-800">{label}</p>
      <div className="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          disabled={disabled}
          onClick={() => set('OK')}
          className={`min-h-11 rounded-xl text-xs font-black uppercase tracking-wide border transition-colors disabled:opacity-50 ${
            value === 'OK'
              ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
              : 'bg-white text-stone-600 border-stone-200 hover:border-emerald-300'
          }`}
        >
          OK
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => set('PAS_OK')}
          className={`min-h-11 rounded-xl text-xs font-black uppercase tracking-wide border transition-colors disabled:opacity-50 ${
            value === 'PAS_OK'
              ? 'bg-[#ec7f54] text-white border-[#ec7f54] shadow-sm'
              : 'bg-white text-stone-600 border-stone-200 hover:border-[#ec7f54]/60'
          }`}
        >
          Pas OK
        </button>
      </div>
    </div>
  );
}

function statusChip(status: CleaningReport['status']) {
  if (status === 'ANOMALIE') {
    return 'bg-[#ec7f54]/15 text-[#a9432c] border-[#ec7f54]/50';
  }
  if (status === 'EFFECTUÉ') {
    return 'bg-emerald-50 text-emerald-800 border-emerald-200';
  }
  if (status === 'REPORTÉ') {
    return 'bg-indigo-50 text-indigo-900 border-indigo-200';
  }
  return 'bg-blue-50 text-[#2B4B8C] border-blue-200';
}

function statusLabel(status: CleaningReport['status']) {
  if (status === 'PRÉVU') return 'Prévu';
  if (status === 'EFFECTUÉ') return 'Terminé';
  if (status === 'ANOMALIE') return 'Anomalie';
  if (status === 'REPORTÉ') return 'Reporté';
  return status;
}

export default function CleaningReportForm({
  cleaningReport,
  isCleaningReadOnly,
  isSaving,
  cleaningSubmitHint,
  cleaningAgentOptions,
  showControleFields,
  showPhotoField,
  photoPreview,
  onExpandControle,
  onChange,
  onSubmit,
  onPickPhoto,
  onEdit,
  onClose,
  onDeletePlanning,
}: Props) {
  const legacyNote = legacyDamagesDisplayNote(cleaningReport);
  const displayPhoto = photoPreview || cleaningReport.photoUrl || null;
  const suggestAnomalie =
    cleaningReport.hasDamage &&
    cleaningReport.status !== 'ANOMALIE' &&
    cleaningReport.status !== 'REPORTÉ' &&
    cleaningReport.status !== 'ANNULÉ';
  const agentsReady =
    Boolean(cleaningReport.agentEtape1?.trim()) && Boolean(cleaningReport.agentEtape2?.trim());

  const agentsBlock = (
    <Section
      step="03"
      title="Signature"
      hint="Deux agents distincts pour valider le passage."
    >
      {cleaningAgentOptions.length === 0 && (
        <p className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200/80 rounded-xl px-3 py-2">
          Liste équipe indisponible — saisie libre temporaire.
        </p>
      )}
      <div className="space-y-3">
        <div>
          <label className={labelClass}>Agent terrain</label>
          {cleaningAgentOptions.length > 0 ? (
            <select
              disabled={isCleaningReadOnly}
              name="agentEtape1"
              className={fieldClass}
              value={cleaningReport.agentEtape1}
              onChange={onChange}
            >
              <option value="">— Choisir —</option>
              {cleaningReport.agentEtape1 &&
                !cleaningAgentOptions.some((o) => o.label === cleaningReport.agentEtape1) && (
                  <option value={cleaningReport.agentEtape1}>
                    {cleaningReport.agentEtape1} (historique)
                  </option>
                )}
              {cleaningAgentOptions.map((o) => (
                <option key={`t-${o.email}`} value={o.label}>
                  {o.label}
                </option>
              ))}
            </select>
          ) : (
            <input
              disabled={isCleaningReadOnly}
              type="text"
              name="agentEtape1"
              className={fieldClass}
              placeholder="Nom de l'agent terrain"
              value={cleaningReport.agentEtape1}
              onChange={onChange}
            />
          )}
        </div>
        <div>
          <label className={labelClass}>Contrôle qualité</label>
          {cleaningAgentOptions.length > 0 ? (
            <select
              disabled={isCleaningReadOnly}
              name="agentEtape2"
              className={fieldClass}
              value={cleaningReport.agentEtape2}
              onChange={onChange}
            >
              <option value="">— Choisir —</option>
              {cleaningReport.agentEtape2 &&
                !cleaningAgentOptions.some((o) => o.label === cleaningReport.agentEtape2) && (
                  <option value={cleaningReport.agentEtape2}>
                    {cleaningReport.agentEtape2} (historique)
                  </option>
                )}
              {cleaningAgentOptions.map((o) => (
                <option key={`q-${o.email}`} value={o.label}>
                  {o.label}
                </option>
              ))}
            </select>
          ) : (
            <input
              disabled={isCleaningReadOnly}
              type="text"
              name="agentEtape2"
              className={fieldClass}
              placeholder="Nom du contrôle qualité"
              value={cleaningReport.agentEtape2}
              onChange={onChange}
            />
          )}
        </div>
      </div>
    </Section>
  );

  return (
    <div className="w-full max-w-md bg-gradient-to-b from-stone-50 via-white to-white p-5 sm:p-7 rounded-[1.75rem] border border-stone-200/80 shadow-2xl shadow-stone-900/10 my-auto">
      <div className="flex items-start justify-between gap-3 mb-5">
        <div className="flex items-start gap-3 min-w-0">
          <div className="mt-0.5 h-10 w-10 rounded-2xl bg-[#2B4B8C] text-white flex items-center justify-center shadow-md shadow-[#2B4B8C]/25 shrink-0">
            <ClipboardCheck size={20} />
          </div>
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl font-black tracking-tight text-stone-900 leading-none">
              Contrôle logement
            </h1>
            <p className="text-[12px] text-stone-500 mt-1.5 truncate">
              {cleaningReport.calendarSlug || 'N/A'} · {cleaningReport.dateIntervention}
            </p>
            {cleaningReport.menageId && cleaningReport.menageId !== 'MANUAL' && (
              <p className="text-[11px] text-stone-400 mt-0.5 truncate">
                Reçu {cleaningReport.menageId}
              </p>
            )}
          </div>
        </div>
        <span
          className={`shrink-0 text-[10px] font-black uppercase tracking-widest px-2.5 py-1 rounded-full border ${statusChip(
            cleaningReport.status
          )}`}
        >
          {statusLabel(cleaningReport.status)}
        </span>
      </div>

      <div className="space-y-4">
        <Section title="Statut du passage">
          <select
            disabled={isCleaningReadOnly}
            name="status"
            className={fieldClass}
            value={cleaningReport.status}
            onChange={onChange}
          >
            <option value="PRÉVU">Prévu / programmé</option>
            {cleaningReport.status === 'EFFECTUÉ' && (
              <option value="EFFECTUÉ">Passage terminé (actuel)</option>
            )}
            <option value="ANOMALIE">Anomalie signalée</option>
            <option value="REPORTÉ">Reporté</option>
          </select>
          {cleaningReport.status === 'PRÉVU' && showControleFields && (
            <p className="text-[11px] text-stone-500 leading-snug">
              Valider → passage terminé automatiquement (sauf anomalie ou report).
            </p>
          )}
        </Section>

        {!showControleFields && cleaningReport.status === 'PRÉVU' && !isCleaningReadOnly && (
          <div className="rounded-2xl border border-[#2B4B8C]/15 bg-[#2B4B8C]/[0.04] p-4 space-y-3">
            <p className="text-sm text-stone-700 leading-relaxed">
              Planifiez le passage, ou ouvrez le contrôle terrain (mesures, zones, compte-rendu).
            </p>
            <button
              type="button"
              onClick={onExpandControle}
              className="w-full bg-[#2B4B8C] hover:bg-[#243f78] text-white font-black py-4 rounded-2xl uppercase text-xs tracking-widest shadow-lg shadow-[#2B4B8C]/25"
            >
              Remplir le contrôle
            </button>
            <button
              type="button"
              onClick={() => onSubmit('planning')}
              disabled={isSaving}
              className="w-full bg-white hover:bg-stone-50 text-stone-700 font-bold py-3.5 rounded-2xl uppercase text-[10px] tracking-widest border border-stone-200 disabled:opacity-50"
            >
              {isSaving ? '…' : 'Confirmer planification seulement'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="w-full text-stone-400 hover:text-stone-600 text-center text-[10px] uppercase font-bold tracking-widest py-2"
            >
              Annuler
            </button>
            {cleaningReport.id && (
              <button
                type="button"
                onClick={onDeletePlanning}
                className="w-full text-red-600/80 hover:text-red-700 text-center text-[10px] uppercase font-bold tracking-widest py-2"
              >
                Effacer le planning
              </button>
            )}
          </div>
        )}

        {showControleFields && (
          <>
            {(cleaningReport.status === 'PRÉVU' ||
              cleaningReport.status === 'EFFECTUÉ' ||
              cleaningReport.status === 'ANOMALIE') && (
              <>
                <Section
                  step="01"
                  title="Mesures"
                  hint="Compteur, fluides, onduleur, serviettes."
                >
                  <div>
                    <label className={labelClass}>kWh restants (compteur prépayé)</label>
                    <input
                      disabled={isCleaningReadOnly}
                      type="number"
                      name="kwhCompteurPrepaye"
                      min={0}
                      step="0.1"
                      inputMode="decimal"
                      className={fieldClass}
                      placeholder="ex. 42"
                      value={cleaningReport.kwhCompteurPrepaye ?? ''}
                      onChange={onChange}
                    />
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <FluidToggle
                      label="Eau"
                      name="eau"
                      value={cleaningReport.eau}
                      disabled={isCleaningReadOnly}
                      onChange={onChange}
                    />
                    <FluidToggle
                      label="Courant"
                      name="courant"
                      value={cleaningReport.courant}
                      disabled={isCleaningReadOnly}
                      onChange={onChange}
                    />
                    <FluidToggle
                      label="Internet"
                      name="internet"
                      value={cleaningReport.internet}
                      disabled={isCleaningReadOnly}
                      onChange={onChange}
                    />
                  </div>

                  <div
                    className={`pt-1 space-y-2.5 ${
                      isOnduleurNonConcerne(cleaningReport.calendarSlug)
                        ? 'opacity-70 pointer-events-none'
                        : ''
                    }`}
                  >
                    <p className="text-[10px] font-bold uppercase tracking-wide text-amber-800">
                      Onduleur / backup
                    </p>
                    {isOnduleurNonConcerne(cleaningReport.calendarSlug) ? (
                      <p className="text-xs text-stone-600">Non concerné sur cette unité.</p>
                    ) : (
                      <>
                        <select
                          disabled={isCleaningReadOnly}
                          name="backupOnduleurFonctionne"
                          className={fieldClass}
                          value={cleaningReport.backupOnduleurFonctionne}
                          onChange={onChange}
                        >
                          <option value="">Fonctionne ?</option>
                          <option value="OUI">Oui</option>
                          <option value="NON">Non / défaut</option>
                        </select>
                        {cleaningReport.backupOnduleurFonctionne === 'OUI' && (
                          <select
                            disabled={isCleaningReadOnly}
                            name="backupBatterieBarres"
                            className={fieldClass}
                            value={cleaningReport.backupBatterieBarres ?? ''}
                            onChange={onChange}
                          >
                            <option value="">Barres batterie</option>
                            <option value="1">1 — presque vide</option>
                            <option value="2">2 — moyen</option>
                            <option value="3">3 — bon / plein</option>
                          </select>
                        )}
                        {cleaningReport.backupOnduleurFonctionne === 'NON' && (
                          <p className="text-[11px] text-amber-950 bg-amber-50 border border-amber-200/80 p-2.5 rounded-xl leading-snug">
                            Détaillez dans le compte-rendu. Valider reste possible ; Anomalie seulement
                            si le passage n’a pas pu être fait.
                          </p>
                        )}
                      </>
                    )}
                  </div>

                  <div>
                    <label className={labelClass}>Serviettes propres en place</label>
                    <input
                      disabled={isCleaningReadOnly}
                      type="number"
                      name="nombreServiettes"
                      min={0}
                      step={1}
                      inputMode="numeric"
                      className={fieldClass}
                      placeholder="ex. 6"
                      value={cleaningReport.nombreServiettes ?? ''}
                      onChange={onChange}
                    />
                  </div>
                </Section>

                <Section
                  step="01b"
                  title="Zones"
                  hint="Un geste par pièce — OK ou Pas OK."
                >
                  <p className="text-[12px] text-stone-600 leading-relaxed bg-stone-50 border border-stone-100 rounded-xl px-3 py-2.5">
                    {CLEANING_ZONES_GUIDE}
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {CLEANING_ZONE_FIELDS.map(([name, label]) => (
                      <ZoneToggle
                        key={name}
                        name={name}
                        label={label}
                        value={cleaningReport[name]}
                        disabled={isCleaningReadOnly}
                        onChange={onChange}
                      />
                    ))}
                  </div>
                </Section>
              </>
            )}

            {cleaningReport.status === 'REPORTÉ' && (
              <p className="text-xs text-amber-950 bg-amber-50 border border-amber-200/80 p-3 rounded-2xl leading-snug">
                Motif du report (nouvelle date, accès…) — 20 caractères minimum.
              </p>
            )}

            <Section
              step="02"
              title={cleaningReport.status === 'REPORTÉ' ? 'Motif du report' : 'Compte-rendu'}
              hint={
                cleaningReport.status === 'REPORTÉ'
                  ? 'Expliquez pourquoi le passage est reporté.'
                  : 'Décrivez l’état réel du logement (30 car. min.).'
              }
            >
              <textarea
                disabled={isCleaningReadOnly}
                name="feedback"
                rows={4}
                className={`${fieldClass} resize-y min-h-[6.5rem]`}
                placeholder={
                  cleaningReport.status === 'REPORTÉ'
                    ? 'Motif du report (20 car. min.)…'
                    : 'État réel du logement…'
                }
                value={cleaningReport.feedback}
                onChange={onChange}
              />
              {(cleaningReport.status === 'PRÉVU' ||
                cleaningReport.status === 'EFFECTUÉ' ||
                cleaningReport.status === 'ANOMALIE') && (
                <p className="text-[11px] text-stone-400">Évitez « RAS » / « OK » seuls.</p>
              )}
              {cleaningReport.status !== 'ANNULÉ' && cleaningReport.status !== 'REPORTÉ' && (
                <label
                  className={`flex items-start gap-3 p-3.5 rounded-2xl border cursor-pointer transition-colors ${
                    cleaningReport.hasDamage
                      ? 'border-[#ec7f54]/50 bg-[#ec7f54]/10'
                      : 'border-stone-200 bg-stone-50/80'
                  }`}
                >
                  <input
                    type="checkbox"
                    name="hasDamage"
                    disabled={isCleaningReadOnly}
                    checked={Boolean(cleaningReport.hasDamage)}
                    onChange={onChange}
                    className="mt-0.5 h-4 w-4 rounded border-stone-300 accent-[#ec7f54]"
                  />
                  <span className="min-w-0">
                    <span className="block text-xs font-bold text-stone-900">
                      Il y a un dégât / casse
                    </span>
                    <span className="block text-[11px] text-stone-500 mt-0.5">
                      Détail dans le compte-rendu ci-dessus.
                    </span>
                  </span>
                </label>
              )}
              {suggestAnomalie && !isCleaningReadOnly && (
                <button
                  type="button"
                  onClick={() =>
                    onChange({
                      target: { name: 'status', value: 'ANOMALIE' },
                    } as React.ChangeEvent<HTMLSelectElement>)
                  }
                  className="w-full text-left text-xs text-[#a9432c] bg-[#ec7f54]/12 border border-[#ec7f54]/45 rounded-2xl px-3.5 py-3 hover:bg-[#ec7f54]/18"
                >
                  Dégât signalé — passer en <strong>Anomalie</strong> pour alerter l’équipe WhatsApp ?
                </button>
              )}
              {legacyNote && (
                <p className="text-xs text-amber-950 bg-amber-50 border border-amber-200/80 p-3 rounded-2xl">
                  <span className="block text-[10px] font-bold uppercase tracking-wide text-amber-700 mb-1">
                    Ancien signalement casse
                  </span>
                  {legacyNote}
                </p>
              )}
              {showPhotoField && (
                <div className="space-y-2 rounded-2xl border border-dashed border-stone-300 bg-stone-50/70 p-3.5">
                  <label className="flex items-center gap-2 text-[11px] font-semibold text-stone-600">
                    <Camera size={14} className="text-stone-500" />
                    Photo (optionnel)
                  </label>
                  {!isCleaningReadOnly && (
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      className="block w-full text-xs text-stone-600"
                      onChange={(e) => {
                        const f = e.target.files?.[0] || null;
                        onPickPhoto(f);
                      }}
                    />
                  )}
                  {displayPhoto && (
                    <img
                      src={displayPhoto}
                      alt="Preuve contrôle"
                      className="w-full max-h-48 object-cover rounded-xl border border-stone-200"
                    />
                  )}
                </div>
              )}
            </Section>

            {agentsBlock}

            {isCleaningReadOnly ? (
              <div className="flex flex-col gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={onEdit}
                  className="w-full bg-[#ec7f54] hover:bg-[#e06d3f] text-white font-black py-4 rounded-2xl uppercase text-xs tracking-widest shadow-md shadow-[#ec7f54]/25"
                >
                  Modifier le rapport
                </button>
                {cleaningReport.id && (
                  <button
                    type="button"
                    onClick={onDeletePlanning}
                    className="w-full text-red-600 text-[10px] font-bold uppercase tracking-widest py-2"
                  >
                    Effacer le planning
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  className="w-full text-stone-400 text-[10px] font-bold uppercase tracking-widest py-2"
                >
                  Retour au planning
                </button>
              </div>
            ) : (
              <div className="flex flex-col gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => onSubmit('validate')}
                  disabled={isSaving || !agentsReady}
                  className="w-full bg-[#2B4B8C] hover:bg-[#243f78] text-white font-black py-4 rounded-2xl shadow-lg shadow-[#2B4B8C]/25 uppercase text-xs tracking-widest disabled:opacity-50"
                >
                  {isSaving ? 'ENVOI…' : 'Valider le rapport'}
                </button>
                {cleaningReport.status === 'PRÉVU' && (
                  <button
                    type="button"
                    onClick={() => onSubmit('planning')}
                    disabled={isSaving}
                    className="w-full bg-white hover:bg-stone-50 text-stone-700 font-bold py-3 rounded-2xl uppercase text-[10px] tracking-widest border border-stone-200 disabled:opacity-50"
                  >
                    Confirmer planification seulement
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  className="w-full text-stone-400 hover:text-stone-600 text-[10px] font-bold uppercase tracking-widest py-2"
                >
                  Annuler
                </button>
                {!agentsReady && (
                  <p className="text-[10px] text-center text-amber-900 bg-amber-50 border border-amber-200/80 rounded-xl p-2.5 leading-snug">
                    Agents requis pour valider
                    {cleaningReport.status === 'PRÉVU' ? ' (pas pour planifier seulement)' : ''}.
                  </p>
                )}
                {cleaningSubmitHint && (
                  <p className="text-xs text-center text-red-600 font-semibold leading-snug">
                    {cleaningSubmitHint}
                  </p>
                )}
                {cleaningReport.id && (
                  <button
                    type="button"
                    onClick={onDeletePlanning}
                    className="w-full text-red-600/70 hover:text-red-700 text-[10px] font-bold uppercase tracking-widest py-2"
                  >
                    Effacer le planning
                  </button>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
